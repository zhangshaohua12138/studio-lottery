#!/usr/bin/env node
/**
 * 现场抽奖后端 —— Node 原生 http，零第三方依赖。
 * 活动按类型分：刮刮乐（scratch）/ 大转盘（wheel）/ 红包雨（hongbao）/
 * 滚动抽奖摇号（roll）/ 礼花炮（confetti），类型决定玩法页，五类型同属本系统。
 * 礼花炮：服务端先定中奖人与奖项并落记录，再播开炮动画；支持临时加奖、
 * 退回奖池（记录作废、名额恢复、人回池）、缺席弃权（记录弃权、名额恢复、人不再抽中）。
 * 红包雨：红包池预生成、服务端同步出池判定（防超发/同包防重/每人上限/
 * 200ms 限速），到时或抢完自动结束；重置保留活动/二维码/名单，只清记录恢复池。
 * 存量活动（无 type 字段）按已有中奖/刮卡记录推断类型并保留三种玩法，不丢数据。
 * 每场活动可开关「收集信息」：开=参与填姓名+手机号查重限次；
 * 关=手机免填直接参与，用设备标识（前端 localStorage 设备ID，服务端只存哈希）
 * 防重复/限次，名单与记录显示「匿名·设备编号」。
 * 全部随机判定在服务端（crypto 随机），前端只做动画展示，防作弊。
 *
 * 环境变量：
 *   PORT        监听端口，默认 8107
 *   HOST        监听地址，默认 127.0.0.1（只给本机反代；直连测试可设 0.0.0.0）
 *   ACCESS_KEY  管理密钥（服务端校验，前端包里没有）。未设置时随机生成并打印到日志，
 *               正式部署必须注入固定值，否则每次重启密钥都会变。切勿硬编码进代码。
 *   DATA_FILE   JSON 数据文件，默认 <项目根>/data/db.json
 *   BASE_PATH   部署子路径，如 /lottery。反代若已剥掉前缀可不设；设了则两种都兼容。
 *   SESSION_DAYS 登录会话有效天数，默认 7
 *
 * 部署形态：本进程同时托管前端 dist/ 静态文件与 /api 接口，
 * 反代把 https://<域名>/lottery/ 转到 http://127.0.0.1:8107/ 即可。
 * 大屏页 / 手机刮卡页免登录，靠活动 token 链接（不可猜，泄露可在概览页更换）。
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DIST = path.join(ROOT, 'dist')

const PORT = Number(process.env.PORT || 8107)
const HOST = process.env.HOST || '127.0.0.1'
const BASE_PATH = (process.env.BASE_PATH || '').replace(/\/+$/, '')
const DATA_FILE = process.env.DATA_FILE
  ? path.resolve(process.env.DATA_FILE)
  : path.join(ROOT, 'data', 'db.json')
const SESSION_MS = Math.max(1, Number(process.env.SESSION_DAYS || 7)) * 24 * 3600 * 1000

let ACCESS_KEY = process.env.ACCESS_KEY || ''
if (!ACCESS_KEY) {
  ACCESS_KEY = crypto.randomBytes(12).toString('base64url')
  console.warn('[lottery] 警告：未设置 ACCESS_KEY，已随机生成本次运行的密钥（重启即变）：')
  console.warn(`[lottery]   ACCESS_KEY=${ACCESS_KEY}`)
  console.warn('[lottery] 正式部署请通过环境变量注入固定密钥。')
}

/* ------------------------------------------------------------------ 数据层 */

function emptyDb() {
  return { version: 1, events: [] }
}

const EVENT_TYPES = ['scratch', 'wheel', 'hongbao', 'roll', 'confetti']

/** 存量活动归类：按已有玩法痕迹推断类型（刮卡票据/中奖记录的 mode）。
 *  只有一种玩法痕迹就归那类；混合或无痕迹默认滚动抽奖，且保留三玩法（legacy）。 */
function inferLegacyType(ev) {
  const modes = new Set((ev.winners || []).map((w) => w.mode).filter(Boolean))
  const hasScratch = (ev.scratchTickets || []).length > 0 || modes.has('scratch')
  if (hasScratch && !modes.has('roll') && !modes.has('wheel')) return 'scratch'
  if (modes.size === 1) return [...modes][0]
  return 'roll'
}

/** 红包雨默认设置（与原独立工具示例一致） */
function defaultHongbaoConfig() {
  return {
    durationSec: 60, total: 200, minCents: 100, maxCents: 2000,
    maxPer: 10, prizeCount: 3, prizeName: '神秘大奖', unit: '元',
  }
}
/** 预生成红包池：金额区间内 crypto 随机，大奖包金额取上限并带奖品名，洗牌后出池顺序即随机。 */
function makeHongbaoPool(cfg) {
  const pool = []
  const span = Math.max(0, cfg.maxCents - cfg.minCents)
  for (let i = 0; i < cfg.total; i++) {
    pool.push({ amountCents: cfg.minCents + (span ? crypto.randomInt(span + 1) : 0), prize: '' })
  }
  const idx = new Set()
  const prizeN = Math.min(cfg.prizeCount, cfg.total)
  while (idx.size < prizeN) idx.add(crypto.randomInt(cfg.total))
  for (const i of idx) pool[i] = { amountCents: cfg.maxCents, prize: cfg.prizeName || '大奖' }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1)
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return pool
}

function normalizeEvent(ev) {
  // 老数据/手改数据兜底：缺字段补默认，避免接口崩
  ev.participants = Array.isArray(ev.participants) ? ev.participants : []
  ev.prizes = Array.isArray(ev.prizes) ? ev.prizes : []
  ev.winners = Array.isArray(ev.winners) ? ev.winners : []
  ev.scratchTickets = Array.isArray(ev.scratchTickets) ? ev.scratchTickets : []
  ev.wheelSpins = Array.isArray(ev.wheelSpins) ? ev.wheelSpins : []
  ev.confettiLogs = Array.isArray(ev.confettiLogs) ? ev.confettiLogs : []
  if (typeof ev.allowRepeat !== 'boolean') ev.allowRepeat = false
  // 存量活动默认收集信息=开（与原行为一致：填姓名/手机号参与）
  if (typeof ev.collectInfo !== 'boolean') ev.collectInfo = true
  if (!EVENT_TYPES.includes(ev.type)) {
    ev.type = inferLegacyType(ev)
    ev.legacy = true // 存量活动保留三种玩法，编辑时改类型并保存后才收敛为单玩法
  }
  if (typeof ev.legacy !== 'boolean') ev.legacy = false
  if (ev.type === 'hongbao' || (ev.hongbao && typeof ev.hongbao === 'object')) {
    const hb = (ev.hongbao && typeof ev.hongbao === 'object') ? ev.hongbao : {}
    const dft = defaultHongbaoConfig()
    ev.hongbao = {
      durationSec: clampInt(hb.durationSec, 5, 3600, dft.durationSec),
      total: clampInt(hb.total, 1, 100000, dft.total),
      minCents: clampInt(hb.minCents, 0, 10000000, dft.minCents),
      maxCents: clampInt(hb.maxCents, 0, 10000000, dft.maxCents),
      maxPer: clampInt(hb.maxPer, 1, 1000, dft.maxPer),
      prizeCount: clampInt(hb.prizeCount, 0, 1000, 0),
      prizeName: cleanStr(hb.prizeName || '', 30),
      unit: hb.unit === '积分' ? '积分' : '元',
      state: ['waiting', 'running', 'ended'].includes(hb.state) ? hb.state : 'waiting',
      startedAt: Number.isFinite(hb.startedAt) ? hb.startedAt : null,
      endsAt: Number.isFinite(hb.endsAt) ? hb.endsAt : null,
      endedAt: hb.endedAt || null,
      pool: Array.isArray(hb.pool)
        ? hb.pool.filter((x) => x && Number.isFinite(x.amountCents))
          .map((x) => ({ amountCents: Math.round(x.amountCents), prize: typeof x.prize === 'string' ? x.prize : '' }))
        : null,
      records: Array.isArray(hb.records) ? hb.records : [],
    }
    if (ev.hongbao.maxCents < ev.hongbao.minCents) ev.hongbao.maxCents = ev.hongbao.minCents
    if (!ev.hongbao.pool) ev.hongbao.pool = makeHongbaoPool(ev.hongbao)
  }
  if (!Number.isFinite(ev.scratchLimit)) ev.scratchLimit = 1
  if (!Number.isFinite(ev.scratchWinRate)) ev.scratchWinRate = 30
  if (!ev.status) ev.status = 'open'
  for (const p of ev.participants) {
    if (!p.source) p.source = 'import'
    if (typeof p.deviceCode !== 'string') p.deviceCode = ''
    if (typeof p.deviceHash !== 'string') p.deviceHash = ''
    if (typeof p.code !== 'string') p.code = ''
  }
  for (const w of ev.winners) {
    if (typeof w.deviceCode !== 'string') w.deviceCode = ''
    if (typeof w.code !== 'string') w.code = ''
    if (w.mode === 'confetti' && !w.status) w.status = 'active'
  }
  return ev
}

function loadDb() {
  if (!fs.existsSync(DATA_FILE)) return emptyDb()
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
    if (!parsed || !Array.isArray(parsed.events)) throw new Error('数据结构不对')
    parsed.events.forEach(normalizeEvent)
    return parsed
  } catch (err) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const corrupt = `${DATA_FILE}.corrupt-${stamp}`
    try { fs.renameSync(DATA_FILE, corrupt) } catch { /* ignore */ }
    console.error(`[lottery] 数据文件损坏（${err.message}），已改名保留：${corrupt}`)
    for (let i = 1; i <= 5; i++) {
      const bak = `${DATA_FILE}.bak.${i}`
      if (!fs.existsSync(bak)) continue
      try {
        const parsed = JSON.parse(fs.readFileSync(bak, 'utf8'))
        if (parsed && Array.isArray(parsed.events)) {
          parsed.events.forEach(normalizeEvent)
          console.error(`[lottery] 已从备份恢复：${bak}`)
          return parsed
        }
      } catch { /* 继续试下一份 */ }
    }
    console.error('[lottery] 无可用备份，以空数据启动。')
    return emptyDb()
  }
}

const db = loadDb()

let lastBackupAt = 0
function rotateBackups() {
  const now = Date.now()
  if (now - lastBackupAt < 10_000) return
  if (!fs.existsSync(DATA_FILE)) return
  lastBackupAt = now
  try {
    for (let i = 5; i >= 2; i--) {
      const src = `${DATA_FILE}.bak.${i - 1}`
      if (fs.existsSync(src)) fs.renameSync(src, `${DATA_FILE}.bak.${i}`)
    }
    fs.copyFileSync(DATA_FILE, `${DATA_FILE}.bak.1`)
  } catch (err) {
    console.error('[lottery] 备份轮转失败：', err.message)
  }
}

let saveTimer = null
function saveDb() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
  rotateBackups()
  const tmp = `${DATA_FILE}.tmp-${process.pid}`
  const payload = JSON.stringify(db, null, 2)
  const fd = fs.openSync(tmp, 'w')
  try {
    fs.writeSync(fd, payload)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(tmp, DATA_FILE) // 同目录 rename 是原子替换
}

/** 高频写入（抢红包）合并落盘：内存为准，800ms 内刷盘；其余变更走 saveDb 立即落盘。 */
function saveDbSoon() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    try { saveDb() } catch (err) { console.error('[lottery] 落盘失败：', err.message) }
  }, 800)
}

if (!fs.existsSync(DATA_FILE) && db.events.length) {
  try { saveDb() } catch (err) { console.error('[lottery] 恢复落盘失败：', err.message) }
}

/* ------------------------------------------------------------------ 工具 */

const nowIso = () => new Date().toISOString()
const uid = () => crypto.randomBytes(9).toString('base64url')
const eventToken = () => crypto.randomBytes(18).toString('base64url') // 144bit，不可猜

/** 预置可删示例红包雨活动：只种一次（db.seededHongbaoExample 标记），
 *  用户删掉后重启不复活；已有红包雨活动时不重复种。 */
function seedHongbaoExample() {
  if (db.seededHongbaoExample) return
  db.seededHongbaoExample = true
  if (!db.events.some((e) => e.type === 'hongbao')) {
    const cfg = defaultHongbaoConfig()
    db.events.push(normalizeEvent({
      id: uid(),
      token: eventToken(),
      name: '（示例）年会红包雨',
      description: '示例活动，可删除：大屏投屏后参会者扫码加入，主持人在「开始红包雨」控制台点开始，手机点落下的红包抢金额与大奖。',
      type: 'hongbao',
      legacy: false,
      collectInfo: true,
      status: 'open',
      allowRepeat: false,
      scratchLimit: 1,
      scratchWinRate: 30,
      participants: [],
      prizes: [],
      winners: [],
      scratchTickets: [],
      wheelSpins: [],
      hongbao: {
        ...cfg, state: 'waiting', startedAt: null, endsAt: null, endedAt: null,
        pool: makeHongbaoPool(cfg), records: [],
      },
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }))
  }
  try { saveDb() } catch (err) { console.error('[lottery] 示例活动落盘失败：', err.message) }
}
seedHongbaoExample()

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest()
}
function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256(a), sha256(b))
}
function cleanStr(v, max) {
  if (typeof v !== 'string') return ''
  return v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
}
function normalizePhone(v) {
  return String(v || '').replace(/[\s\-()]/g, '').replace(/^\+86/, '')
}
function validPhone(phone) {
  return /^1[3-9]\d{9}$/.test(phone) || /^\+?\d{6,15}$/.test(phone)
}
function fmtTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
function clampInt(v, min, max, fallback) {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** 服务端真随机：crypto 均匀整数 [0, n) */
function randInt(n) {
  return crypto.randomInt(n)
}
/** Fisher-Yates 洗牌（crypto 随机），返回新数组 */
function shuffled(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(i + 1)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
/** 按权重抽一项：items 带 weight（>0），返回抽中项或 null */
function weightedPick(items) {
  const pool = items.filter((it) => it.weight > 0)
  if (!pool.length) return null
  const total = pool.reduce((s, it) => s + it.weight, 0)
  let r = crypto.randomInt(0, 1_000_000) / 1_000_000 * total
  for (const it of pool) {
    r -= it.weight
    if (r < 0) return it
  }
  return pool[pool.length - 1]
}

/* ------------------------------------------------------------------ 会话 */

const sessions = new Map() // sha256(token) hex -> expiresAt
function createSession() {
  const token = crypto.randomBytes(32).toString('base64url')
  sessions.set(sha256(token).toString('hex'), Date.now() + SESSION_MS)
  return token
}
function checkSession(req) {
  const m = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)
  if (!m) return false
  const key = sha256(m[1].trim()).toString('hex')
  const exp = sessions.get(key)
  if (!exp) return false
  if (exp < Date.now()) {
    sessions.delete(key)
    return false
  }
  return true
}
function dropSession(req) {
  const m = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)
  if (m) sessions.delete(sha256(m[1].trim()).toString('hex'))
}

/* ------------------------------------------------------------------ 限流 */

const buckets = new Map()
function rateLimit(key, limit, windowMs) {
  const now = Date.now()
  let b = buckets.get(key)
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs }
    buckets.set(key, b)
  }
  b.count += 1
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k)
  }
  return b.count <= limit
}
function clientIp(req) {
  const xff = req.headers['x-forwarded-for']
  if (typeof xff === 'string' && xff) return xff.split(',')[0].trim()
  return req.socket.remoteAddress || 'unknown'
}

/* ------------------------------------------------------------------ HTTP 基础 */

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}
function sendError(res, status, code, message, extra = {}) {
  sendJson(res, status, { ok: false, code, message, ...extra })
}

const MAX_BODY = 2 * 1024 * 1024
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text) return resolve({})
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(Object.assign(new Error('JSON 格式不正确'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Referrer-Policy', 'same-origin')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; base-uri 'self'; form-action 'self'",
  )
}

/* ------------------------------------------------------------------ 领域逻辑 */

const MODE_LABEL = { roll: '滚动抽奖', wheel: '大转盘', scratch: '刮刮乐', hongbao: '红包雨', confetti: '礼花炮' }
const TYPE_LABEL = { scratch: '刮刮乐', wheel: '大转盘', hongbao: '红包雨', roll: '滚动抽奖', confetti: '礼花炮' }
const CONFETTI_STATUS_LABEL = { active: '有效', returned: '已退回（作废）', absent: '缺席弃权' }

/* ---- 设备标识（收集信息关时免填参与）----
 * 前端 localStorage 生成随机设备ID随请求上送；服务端只存 sha256 哈希做防重/限次，
 * 对外只展示 6 位设备编号短码，名单/记录显示「匿名·XXXXXX」。 */
function validDeviceId(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(v)
}
function deviceHashOf(deviceId) {
  return sha256(`device:${deviceId}`).toString('hex')
}
function deviceCodeOf(deviceId) {
  return deviceHashOf(deviceId).slice(0, 6).toUpperCase()
}
function anonymousName(deviceCode) {
  return `匿名·${deviceCode}`
}
/** 名单对外视图：不下发设备哈希 */
function participantView(p) {
  const { deviceHash, ...rest } = p
  return rest
}

/** 有效中奖记录：礼花炮的退回/弃权记录不计名额；其他玩法记录没有 status 视为有效。 */
function isActiveWinner(w) {
  return !w.status || w.status === 'active'
}
function prizeWonCount(ev, prizeId) {
  return ev.winners.filter((w) => w.prizeId === prizeId && isActiveWinner(w)).length
}
function prizeView(ev, p) {
  const won = prizeWonCount(ev, p.id)
  return {
    id: p.id,
    name: p.name,
    level: p.level,
    quantity: p.quantity,
    weight: p.weight,
    kind: p.kind, // prize=真奖品 / thanks=谢谢参与（转盘扇区，不计中奖、不扣数量）
    won,
    remaining: p.kind === 'thanks' ? null : Math.max(0, p.quantity - won),
    createdAt: p.createdAt,
  }
}
function eventStats(ev) {
  const joinedCount = ev.participants.filter((p) => p.source === 'join' || p.source === 'device').length
  const anonymousCount = ev.participants.filter((p) => p.source === 'device').length
  if (ev.type === 'hongbao' && ev.hongbao) {
    refreshHongbao(ev)
    const hb = ev.hongbao
    return {
      participantCount: ev.participants.length,
      prizeCount: hb.prizeCount,
      prizeTotal: hb.total,
      winnerCount: hb.records.length,
      remainingPrize: hb.pool.length,
      scratchCount: 0,
      joinedCount,
      anonymousCount,
      hbState: hb.state,
      grabbedCount: hb.records.length,
      grabbedTotal: Math.round(hb.records.reduce((a, r) => a + r.amountCents, 0)) / 100,
      playerCount: hongbaoPlayerCount(ev),
    }
  }
  const realPrizes = ev.prizes.filter((p) => p.kind !== 'thanks')
  return {
    participantCount: ev.participants.length,
    prizeCount: realPrizes.length,
    prizeTotal: realPrizes.reduce((s, p) => s + p.quantity, 0),
    winnerCount: ev.winners.filter(isActiveWinner).length,
    remainingPrize: realPrizes.reduce(
      (s, p) => s + Math.max(0, p.quantity - prizeWonCount(ev, p.id)), 0),
    scratchCount: ev.scratchTickets.length,
    joinedCount,
    anonymousCount,
  }
}
function prizeStats(ev) {
  return ev.prizes.map((p) => prizeView(ev, p))
}
function publicEvent(ev) {
  return {
    id: ev.id,
    token: ev.token,
    name: ev.name,
    description: ev.description,
    type: ev.type,
    typeLabel: TYPE_LABEL[ev.type] || ev.type,
    legacy: Boolean(ev.legacy),
    collectInfo: ev.collectInfo,
    status: ev.status,
    allowRepeat: ev.allowRepeat,
    scratchLimit: ev.scratchLimit,
    scratchWinRate: ev.scratchWinRate,
    hongbao: ev.type === 'hongbao' && ev.hongbao ? hongbaoConfigView(ev) : undefined,
    createdAt: ev.createdAt,
    updatedAt: ev.updatedAt,
    stats: eventStats(ev),
  }
}
/** 大屏/手机公开视图：不含手机号等敏感字段；匿名参与者姓名即「匿名·设备编号」 */
function screenEvent(ev) {
  return {
    name: ev.name,
    description: ev.description,
    type: ev.type,
    typeLabel: TYPE_LABEL[ev.type] || ev.type,
    legacy: Boolean(ev.legacy),
    collectInfo: ev.collectInfo,
    status: ev.status,
    allowRepeat: ev.allowRepeat,
    scratchLimit: ev.scratchLimit,
    prizes: prizeStats(ev),
    participants: ev.participants.map((p) => ({
      id: p.id, name: p.name, org: p.org, code: p.code || '', deviceCode: p.deviceCode || '',
    })),
    winners: [...ev.winners]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((w) => ({
        id: w.id, participantId: w.participantId || null, name: w.name, org: w.org,
        code: w.code || '', deviceCode: w.deviceCode || '',
        prizeId: w.prizeId, prizeName: w.prizeName, level: w.level, mode: w.mode,
        status: w.status || 'active', createdAt: w.createdAt,
      })),
    hongbao: ev.type === 'hongbao' && ev.hongbao ? hongbaoStateView(ev) : undefined,
    stats: eventStats(ev),
  }
}
function findEvent(id) {
  return db.events.find((e) => e.id === id)
}
function findEventByToken(token) {
  return db.events.find((e) => e.token === token)
}

function parseEventInput(body, base = {}) {
  const name = cleanStr(body.name ?? base.name, 80)
  if (!name) return { error: '活动标题不能为空' }
  const status = body.status ?? base.status ?? 'open'
  if (!['open', 'closed'].includes(status)) return { error: '活动状态不正确' }
  // 类型：刮刮乐/大转盘/红包雨/滚动抽奖/礼花炮。新建未指定默认滚动抽奖。
  const type = body.type ?? base.type ?? 'roll'
  if (!EVENT_TYPES.includes(type)) return { error: '活动类型不正确（刮刮乐/大转盘/红包雨/滚动抽奖/礼花炮）' }
  let hongbaoConfig = null
  if (type === 'hongbao') {
    const baseCfg = base.hongbao || {}
    const minYuan = Number(body.minYuan ?? (baseCfg.minCents != null ? baseCfg.minCents / 100 : 1))
    const maxYuan = Number(body.maxYuan ?? (baseCfg.maxCents != null ? baseCfg.maxCents / 100 : 20))
    if (!Number.isFinite(minYuan) || !Number.isFinite(maxYuan)
      || minYuan < 0 || maxYuan < minYuan || maxYuan > 100000) {
      return { error: '红包金额区间不对：上限要大于等于下限' }
    }
    hongbaoConfig = {
      durationSec: clampInt(body.durationSec ?? baseCfg.durationSec, 5, 3600, 60),
      total: clampInt(body.total ?? baseCfg.total, 1, 100000, 200),
      minCents: Math.round(minYuan * 100),
      maxCents: Math.round(maxYuan * 100),
      maxPer: clampInt(body.maxPer ?? baseCfg.maxPer, 1, 1000, 10),
      prizeCount: clampInt(body.prizeCount ?? baseCfg.prizeCount, 0, 1000, 0),
      prizeName: cleanStr(body.prizeName ?? baseCfg.prizeName ?? '', 30),
      unit: (body.unit ?? baseCfg.unit) === '积分' ? '积分' : '元',
    }
  }
  return {
    value: {
      hongbaoConfig,
      name,
      description: cleanStr(body.description ?? base.description ?? '', 500),
      type,
      // 是否收集信息：默认开（姓名+手机号）；关=免填，设备标识防重复
      collectInfo: Boolean(body.collectInfo ?? base.collectInfo ?? true),
      status,
      allowRepeat: Boolean(body.allowRepeat ?? base.allowRepeat ?? false),
      scratchLimit: clampInt(body.scratchLimit ?? base.scratchLimit ?? 1, 1, 99, 1),
      scratchWinRate: clampInt(body.scratchWinRate ?? base.scratchWinRate ?? 30, 0, 100, 30),
    },
  }
}

function parsePrizeInput(body, base = {}) {
  const name = cleanStr(body.name ?? base.name, 60)
  if (!name) return { error: '奖品名称不能为空' }
  const kind = body.kind ?? base.kind ?? 'prize'
  if (!['prize', 'thanks'].includes(kind)) return { error: '奖品类型不正确' }
  const quantity = clampInt(body.quantity ?? base.quantity ?? 1, 1, 100000, 1)
  // 权重默认等于数量（数量越多概率越大），也可单独调
  const weightRaw = body.weight ?? base.weight
  const weight = weightRaw === undefined || weightRaw === null || weightRaw === ''
    ? quantity
    : clampInt(weightRaw, 1, 100000, quantity)
  return {
    value: {
      name,
      level: cleanStr(body.level ?? base.level ?? '', 30),
      quantity,
      weight,
      kind,
    },
  }
}

/** 解析粘贴导入名单：一行一人，列分隔 Tab/逗号/中文逗号/分号/空格。
 *  列：姓名, 单位, 手机号（单位、手机号可空，只有姓名也可）。 */
function parseRosterText(text) {
  const items = []
  const errors = []
  String(text || '').split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.trim()
    if (!line) return
    if (/^(姓名|名字|name)/i.test(line) && /手机|电话|单位|phone/i.test(line)) return // 表头
    let parts
    if (line.includes('\t')) parts = line.split('\t')
    else if (/[,，;；]/.test(line)) parts = line.split(/[,，;；]/)
    else parts = line.split(/\s{2,}|\s+/)
    parts = parts.map((p) => p.trim()).filter((p, i, arr) => p !== '' || (i > 0 && i < arr.length - 1))
    let phone = ''
    const rest = []
    for (const p of parts) {
      const np = normalizePhone(p)
      if (!phone && validPhone(np) && /\d{6,}/.test(np)) phone = np
      else rest.push(p)
    }
    const name = cleanStr(rest[0] || '', 40)
    let org = cleanStr(rest[1] || '', 80)
    let code = ''
    if (rest.length > 2) {
      const tail = rest.slice(2).join(' ').trim()
      if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/.test(tail)) code = tail
      else org = cleanStr([rest[1], ...rest.slice(2)].filter(Boolean).join(' '), 80)
    }
    if (!name) {
      errors.push({ line: idx + 1, text: raw.slice(0, 80), reason: '缺少姓名' })
      return
    }
    items.push({ name, org, phone, code })
  })
  return { items, errors }
}

function csvEscape(v) {
  const s = String(v ?? '')
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function addWinner(ev, { participant, name, org, phone, prize, mode, batchId, deviceCode }) {
  const w = {
    id: uid(),
    participantId: participant?.id || null,
    name: name || participant?.name || '',
    org: org ?? participant?.org ?? '',
    code: participant?.code || '',
    phone: phone ?? participant?.phone ?? '',
    deviceCode: deviceCode ?? participant?.deviceCode ?? '',
    prizeId: prize.id,
    prizeName: prize.name,
    level: prize.level || '',
    mode,
    batchId: batchId || uid(),
    createdAt: nowIso(),
  }
  ev.winners.push(w)
  return w
}

/* ---- 三种玩法（服务端判定，admin 与大屏 token 共用） ---- */

function drawRoll(ev, body) {
  const prize = ev.prizes.find((p) => p.id === body.prizeId)
  if (!prize) return { status: 400, code: 'PRIZE_REQUIRED', message: '请先选择要抽的奖品。' }
  if (prize.kind === 'thanks') return { status: 400, code: 'INVALID_PRIZE', message: '「谢谢参与」不能用于摇号抽奖。' }
  const remaining = prize.quantity - prizeWonCount(ev, prize.id)
  if (remaining <= 0) return { status: 409, code: 'PRIZE_EXHAUSTED', message: `「${prize.name}」已经抽完了。` }
  const count = clampInt(body.count ?? 1, 1, 200, 1)
  if (count > remaining) {
    return { status: 400, code: 'COUNT_TOO_MANY', message: `「${prize.name}」只剩 ${remaining} 个名额，不能一次抽 ${count} 人。` }
  }
  const allowRepeat = body.allowRepeat === undefined ? ev.allowRepeat : Boolean(body.allowRepeat)
  let pool = ev.participants
  if (!allowRepeat) {
    const activeWinners = ev.winners.filter(isActiveWinner)
    const wonIds = new Set(activeWinners.map((w) => w.participantId).filter(Boolean))
    const wonPhones = new Set(activeWinners.map((w) => w.phone).filter(Boolean))
    const wonDevices = new Set(activeWinners.map((w) => w.deviceCode).filter(Boolean))
    pool = pool.filter((p) =>
      !wonIds.has(p.id) &&
      !(p.phone && wonPhones.has(p.phone)) &&
      !(p.deviceCode && wonDevices.has(p.deviceCode)))
  }
  if (!pool.length) return { status: 409, code: 'POOL_EMPTY', message: '奖池已空：没有可抽的参与者（已中奖者默认移出奖池）。' }
  if (count > pool.length) {
    return { status: 400, code: 'COUNT_TOO_MANY', message: `奖池只剩 ${pool.length} 人，不能一次抽 ${count} 人。` }
  }
  const batchId = uid()
  const picked = shuffled(pool).slice(0, count)
  const winners = picked.map((p) => addWinner(ev, { participant: p, prize, mode: 'roll', batchId }))
  ev.updatedAt = nowIso()
  saveDb()
  return { winners, prize: prizeView(ev, prize), poolRemaining: pool.length - count }
}

function drawWheel(ev, body) {
  // 转盘：扇区=各奖品（按权重），停到哪个中哪个。参与方式随收集开关适配：
  // 收集开：填姓名（手机号用于核对/查重，可从名单选人）；收集关：免填，
  // 现场操作留空即以匿名编号转，手机自助转（self）带设备ID按设备限次。
  // 手机自助转（self=true）按手机号（收集开）/设备（收集关）计每人限次，
  // 现场操作员代转不计次（台上轮流上人）。
  let participant = null
  if (body.participantId) participant = ev.participants.find((p) => p.id === body.participantId) || null
  const deviceId = validDeviceId(body.deviceId) ? body.deviceId : ''
  let phone = normalizePhone(body.phone) || participant?.phone || ''
  if (phone && !validPhone(phone)) return { status: 400, code: 'INVALID_PHONE', message: '手机号格式不正确。' }
  if (!participant && phone) participant = ev.participants.find((p) => p.phone === phone) || null
  if (!participant && deviceId) {
    const hash = deviceHashOf(deviceId)
    participant = ev.participants.find((p) => p.deviceHash === hash) || null
  }
  let name = cleanStr(body.name, 40) || participant?.name || ''
  let deviceCode = participant?.deviceCode || ''
  if (!name) {
    if (ev.collectInfo) {
      return { status: 400, code: 'NAME_REQUIRED', message: '本场收集参与信息，请先填写或选择转盘的参与者姓名。' }
    }
    // 免填：有设备ID用其编号（同一人编号稳定），现场代转无设备ID则随机匿名编号
    deviceCode = deviceId ? deviceCodeOf(deviceId) : crypto.randomBytes(3).toString('hex').toUpperCase()
    name = anonymousName(deviceCode)
    phone = ''
  }
  let identity = ''
  if (body.self) {
    identity = ev.collectInfo
      ? (phone ? `phone:${phone}` : `name:${name}`)
      : (deviceId ? `device:${deviceHashOf(deviceId)}` : '')
    if (!ev.collectInfo && !identity) {
      return { status: 400, code: 'DEVICE_REQUIRED', message: '免填参与需要设备标识，请刷新页面重试。' }
    }
    const used = ev.wheelSpins.filter((s) => s.identity === identity).length
    if (used >= ev.scratchLimit) {
      return {
        status: 409, code: 'WHEEL_LIMIT',
        message: `每人限转 ${ev.scratchLimit} 次，您已经转过了。`,
        used, limit: ev.scratchLimit,
      }
    }
  }
  const sectors = ev.prizes
    .filter((p) => p.kind === 'thanks' || p.quantity - prizeWonCount(ev, p.id) > 0)
    .map((p) => ({ ...p, weight: p.weight }))
  if (!sectors.length) return { status: 409, code: 'NO_PRIZE', message: '没有可抽的奖品了，请先添加奖品或清空重抽。' }
  const prize = weightedPick(sectors)
  let winner = null
  if (prize.kind !== 'thanks') {
    winner = addWinner(ev, {
      participant, name, org: participant?.org || cleanStr(body.org, 80), phone,
      prize, mode: 'wheel', deviceCode,
    })
  }
  if (body.self) {
    ev.wheelSpins.push({
      id: uid(), identity, name, phone, deviceCode,
      participantId: participant?.id || null,
      prizeId: prize.id, winnerId: winner?.id || null, createdAt: nowIso(),
    })
  }
  if (winner || body.self) {
    ev.updatedAt = nowIso()
    saveDb()
  }
  const used = identity ? ev.wheelSpins.filter((s) => s.identity === identity).length : null
  return { prize: prizeView(ev, prize), winner, name, deviceCode, used, limit: body.self ? ev.scratchLimit : null }
}

/** 刮刮乐开卡：服务端预先判定结果并封存，只返回票号，刮开时才揭晓。
 *  收集开：填姓名+手机号，按手机号查重/限次；收集关：免填，
 *  带设备ID参与，按设备哈希防重复/限次，记录显示「匿名·设备编号」。
 *  开卡即计数，防刷票。 */
function scratchStart(ev, body, { screenFlip = false } = {}) {
  let name = screenFlip ? '大屏翻卡' : cleanStr(body.name, 40)
  let phone = screenFlip ? '' : normalizePhone(body.phone)
  let deviceCode = ''
  let identity
  if (screenFlip) {
    identity = 'screen:flip'
  } else if (ev.collectInfo) {
    if (!name) return { status: 400, code: 'NAME_REQUIRED', message: '请填写姓名。' }
    if (!phone) return { status: 400, code: 'PHONE_REQUIRED', message: '请填写手机号，用于核对中奖与限刮次数。' }
    if (!validPhone(phone)) return { status: 400, code: 'INVALID_PHONE', message: '手机号格式不正确。' }
    identity = `phone:${phone}`
  } else {
    if (!validDeviceId(body.deviceId)) {
      return { status: 400, code: 'DEVICE_REQUIRED', message: '免填参与需要设备标识，请刷新页面重试。' }
    }
    deviceCode = deviceCodeOf(body.deviceId)
    name = anonymousName(deviceCode)
    phone = ''
    identity = `device:${deviceHashOf(body.deviceId)}`
  }
  if (!screenFlip) {
    const used = ev.scratchTickets.filter((t) => t.identity === identity).length
    if (used >= ev.scratchLimit) {
      return {
        status: 409, code: 'SCRATCH_LIMIT',
        message: `每人限刮 ${ev.scratchLimit} 次，您已经刮过了。`,
        used, limit: ev.scratchLimit,
      }
    }
  }
  // 预判定：先按中奖率决定中不中，再按剩余数量权重选奖品
  const available = ev.prizes.filter(
    (p) => p.kind !== 'thanks' && p.quantity - prizeWonCount(ev, p.id) > 0)
  let prize = null
  if (available.length && crypto.randomInt(0, 100) < ev.scratchWinRate) {
    prize = weightedPick(available.map((p) => ({
      ...p,
      weight: Math.max(1, p.quantity - prizeWonCount(ev, p.id)),
    })))
    // 注意：预判定不预留名额，揭晓时若已被抽完则降级为谢谢参与（见 reveal）
  }
  const participant = phone
    ? ev.participants.find((p) => p.phone === phone) || null
    : deviceCode
      ? ev.participants.find((p) => p.deviceCode === deviceCode) || null
      : null
  const ticket = {
    id: uid(),
    identity,
    name,
    org: participant?.org || cleanStr(body.org, 80),
    phone,
    deviceCode,
    participantId: participant?.id || null,
    prizeId: prize?.id || null, // 封存结果，不下发给前端
    revealed: false,
    winnerId: null,
    screenFlip,
    createdAt: nowIso(),
    revealedAt: null,
  }
  ev.scratchTickets.push(ticket)
  ev.updatedAt = nowIso()
  saveDb()
  const used = ev.scratchTickets.filter((t) => t.identity === identity).length
  return {
    ticketId: ticket.id, name, deviceCode,
    used, limit: screenFlip ? null : ev.scratchLimit,
  }
}

function scratchReveal(ev, ticketId) {
  const ticket = ev.scratchTickets.find((t) => t.id === ticketId)
  if (!ticket) return { status: 404, code: 'TICKET_NOT_FOUND', message: '刮卡票据不存在或已失效。' }
  if (ticket.revealed) {
    // 幂等：重复揭晓返回同一结果，不重复记中奖
    const winner = ticket.winnerId ? ev.winners.find((w) => w.id === ticket.winnerId) : null
    return {
      alreadyRevealed: true,
      result: winner
        ? { win: true, prizeName: winner.prizeName, level: winner.level, name: ticket.name, deviceCode: ticket.deviceCode || '' }
        : { win: false, prizeName: '谢谢参与', level: '', name: ticket.name, deviceCode: ticket.deviceCode || '' },
      winner,
    }
  }
  ticket.revealed = true
  ticket.revealedAt = nowIso()
  let winner = null
  if (ticket.prizeId) {
    const prize = ev.prizes.find((p) => p.id === ticket.prizeId)
    if (prize && prize.quantity - prizeWonCount(ev, prize.id) > 0) {
      const participant = ticket.participantId
        ? ev.participants.find((p) => p.id === ticket.participantId) || null
        : null
      winner = addWinner(ev, {
        participant, name: ticket.name, org: ticket.org, phone: ticket.phone,
        prize, mode: 'scratch', deviceCode: ticket.deviceCode || '',
      })
      ticket.winnerId = winner.id
    }
    // 奖品在揭晓前已被抽完：降级谢谢参与（票面结果以服务端为准）
  }
  ev.updatedAt = nowIso()
  saveDb()
  return {
    result: winner
      ? { win: true, prizeName: winner.prizeName, level: winner.level, name: ticket.name, deviceCode: ticket.deviceCode || '' }
      : { win: false, prizeName: '谢谢参与', level: '', name: ticket.name, deviceCode: ticket.deviceCode || '' },
    winner,
  }
}

/* ---- 礼花炮（服务端先定人中奖并落记录，前端只播开炮动画） ---- */

/** 可抽奖池：未中奖（或允许重复中奖）且未弃权的参与者；退回奖池的人自动回池。 */
function confettiPool(ev) {
  const absentIds = new Set(ev.winners
    .filter((w) => w.status === 'absent')
    .map((w) => w.participantId).filter(Boolean))
  const activeIds = new Set(ev.winners
    .filter((w) => w.mode === 'confetti' && isActiveWinner(w))
    .map((w) => w.participantId).filter(Boolean))
  return ev.participants.filter((p) => !absentIds.has(p.id) && (ev.allowRepeat || !activeIds.has(p.id)))
}
function confettiWinnerView(ev, w) {
  const prize = ev.prizes.find((p) => p.id === w.prizeId)
  const pv = prize ? prizeView(ev, prize) : null
  return {
    id: w.id, participantId: w.participantId || null, name: w.name, org: w.org || '',
    code: w.code || '', deviceCode: w.deviceCode || '',
    prizeId: w.prizeId, prizeName: w.prizeName, level: w.level || '',
    status: w.status || 'active', createdAt: w.createdAt,
    remaining: pv ? pv.remaining : null, quantity: pv ? pv.quantity : null,
  }
}
function drawConfetti(ev, body) {
  if (ev.type !== 'confetti') return { status: 400, code: 'NOT_CONFETTI', message: '本场不是礼花炮活动。' }
  if (ev.status !== 'open') return { status: 403, code: 'EVENT_CLOSED', message: '本场抽奖尚未开启或已经结束。' }
  const prize = ev.prizes.find((p) => p.id === body.prizeId)
  if (!prize) return { status: 400, code: 'PRIZE_REQUIRED', message: '请先选择要开的奖项档位。' }
  if (prize.kind === 'thanks') return { status: 400, code: 'INVALID_PRIZE', message: '「谢谢参与」不能用于礼花炮。' }
  const remaining = prize.quantity - prizeWonCount(ev, prize.id)
  if (remaining <= 0) return { status: 409, code: 'PRIZE_EXHAUSTED', message: `「${prize.name}」名额已抽完，可现场加奖或换档。` }
  const pool = confettiPool(ev)
  if (!pool.length) return { status: 409, code: 'POOL_EMPTY', message: '奖池已空：没有可抽的参与者（已中奖/弃权者不再进池）。' }
  const participant = pool[randInt(pool.length)]
  const winner = addWinner(ev, { participant, prize, mode: 'confetti' })
  winner.status = 'active'
  winner.code = participant.code || ''
  ev.updatedAt = nowIso()
  saveDb()
  return {
    winner: confettiWinnerView(ev, winner),
    prize: prizeView(ev, prize),
    prizes: prizeStats(ev),
    poolRemaining: confettiPool(ev).length,
  }
}
function addConfettiPrize(ev, body) {
  if (ev.type !== 'confetti') return { status: 400, code: 'NOT_CONFETTI', message: '本场不是礼花炮活动。' }
  const prize = ev.prizes.find((p) => p.id === body.prizeId)
  if (!prize || prize.kind === 'thanks') return { status: 404, code: 'NOT_FOUND', message: '奖项档位不存在。' }
  prize.quantity += 1
  const log = {
    id: uid(), type: 'add', prizeId: prize.id, prizeName: prize.name, level: prize.level || '',
    delta: 1, quantityAfter: prize.quantity, at: nowIso(),
  }
  ev.confettiLogs.push(log)
  ev.updatedAt = nowIso()
  saveDb()
  return { log, prize: prizeView(ev, prize), prizes: prizeStats(ev) }
}
/** 退回奖池（returned：记录作废、名额恢复、人回池）/ 缺席弃权（absent：名额恢复、人本活动不再抽中）。 */
function settleConfettiWinner(ev, winnerId, status) {
  if (ev.type !== 'confetti') return { status: 400, code: 'NOT_CONFETTI', message: '本场不是礼花炮活动。' }
  const w = ev.winners.find((x) => x.id === winnerId && x.mode === 'confetti')
  if (!w) return { status: 404, code: 'NOT_FOUND', message: '中奖记录不存在。' }
  if (!isActiveWinner(w)) return { status: 409, code: 'ALREADY_SETTLED', message: '这条记录已经处理过了。' }
  w.status = status
  w.statusAt = nowIso()
  ev.updatedAt = nowIso()
  saveDb()
  return { winner: confettiWinnerView(ev, w), prizes: prizeStats(ev) }
}

/** 手机扫码加入名单（滚动抽奖入池 / 大转盘参与）：收集开填姓名+手机号查重，
 *  收集关免填，设备标识防重复，名单显示「匿名·设备编号」。重复加入幂等返回已在名单。 */
function joinEvent(ev, body) {
  if (ev.collectInfo) {
    const name = cleanStr(body.name, 40)
    const phone = normalizePhone(body.phone)
    if (!name) return { status: 400, code: 'NAME_REQUIRED', message: '请填写姓名。' }
    if (!phone) return { status: 400, code: 'PHONE_REQUIRED', message: '请填写手机号，用于核对中奖与查重。' }
    if (!validPhone(phone)) return { status: 400, code: 'INVALID_PHONE', message: '手机号格式不正确。' }
    const existing = ev.participants.find((p) => p.phone === phone)
    if (existing) {
      return { already: true, participant: participantView(existing), stats: eventStats(ev) }
    }
    const participant = {
      id: uid(), name, org: cleanStr(body.org, 80), phone,
      source: 'join', deviceCode: '', deviceHash: '', createdAt: nowIso(),
    }
    ev.participants.push(participant)
    ev.updatedAt = nowIso()
    saveDb()
    return { already: false, participant: participantView(participant), stats: eventStats(ev) }
  }
  if (!validDeviceId(body.deviceId)) {
    return { status: 400, code: 'DEVICE_REQUIRED', message: '免填参与需要设备标识，请刷新页面重试。' }
  }
  const hash = deviceHashOf(body.deviceId)
  const existing = ev.participants.find((p) => p.deviceHash === hash)
  if (existing) {
    return { already: true, participant: participantView(existing), stats: eventStats(ev) }
  }
  const deviceCode = deviceCodeOf(body.deviceId)
  const participant = {
    id: uid(), name: anonymousName(deviceCode), org: '', phone: '',
    source: 'device', deviceCode, deviceHash: hash, createdAt: nowIso(),
  }
  ev.participants.push(participant)
  ev.updatedAt = nowIso()
  saveDb()
  return { already: false, participant: participantView(participant), stats: eventStats(ev) }
}

/* ---- 红包雨（服务端判定：预生成池同步出池，先到先得绝不超发） ---- */

const yuanOf = (cents) => Math.round(cents) / 100

/** 状态推进：到时/抢完自动结束（惰性推进，任何读取/抢包前调用）。 */
function refreshHongbao(ev) {
  const hb = ev.hongbao
  if (!hb || hb.state !== 'running') return
  if (Date.now() >= (hb.endsAt || 0) || hb.pool.length === 0) {
    hb.state = 'ended'
    hb.endedAt = nowIso()
    ev.updatedAt = nowIso()
    saveDb()
  }
}
function hongbaoPlayerCount(ev) {
  const withRecords = new Set(ev.hongbao.records.map((r) => r.participantId).filter(Boolean))
  return ev.participants.filter((p) => p.source !== 'import' || withRecords.has(p.id)).length
}
function hongbaoConfigView(ev) {
  refreshHongbao(ev)
  const hb = ev.hongbao
  return {
    durationSec: hb.durationSec,
    total: hb.total,
    remaining: hb.pool.length,
    minYuan: yuanOf(hb.minCents),
    maxYuan: yuanOf(hb.maxCents),
    maxPer: hb.maxPer,
    prizeCount: hb.prizeCount,
    prizeName: hb.prizeName,
    unit: hb.unit,
    state: hb.state,
    startedAt: hb.startedAt,
    endsAt: hb.endsAt,
    serverNow: Date.now(),
  }
}
/** 排行榜：按累计金额降序（同额比个数、再比先抢到）。含手机号，公开下发前须剥掉。 */
function hongbaoRanking(ev) {
  const byKey = new Map()
  for (const r of ev.hongbao.records) {
    const key = r.participantId || `${r.name}|${r.phone || ''}|${r.deviceCode || ''}`
    let row = byKey.get(key)
    if (!row) {
      row = {
        participantId: r.participantId || null, name: r.name, phone: r.phone || '',
        deviceCode: r.deviceCode || '', count: 0, totalCents: 0, prizes: [], firstAtMs: r.atMs || 0,
      }
      byKey.set(key, row)
    }
    row.count += 1
    row.totalCents += r.amountCents
    if (r.prize) row.prizes.push(r.prize)
  }
  return [...byKey.values()]
    .sort((a, b) => b.totalCents - a.totalCents || b.count - a.count || a.firstAtMs - b.firstAtMs)
    .map((r) => ({ ...r, total: yuanOf(r.totalCents) }))
}
function hongbaoPlayerView(ev, participant) {
  const ranking = hongbaoRanking(ev)
  const idx = ranking.findIndex((r) => r.participantId === participant.id)
  const row = idx >= 0 ? ranking[idx] : null
  return {
    name: participant.name,
    deviceCode: participant.deviceCode || '',
    count: row?.count || 0,
    total: row?.total || 0,
    prizes: row?.prizes || [],
    rank: idx >= 0 ? idx + 1 : null,
  }
}
/** 大屏/手机公开状态：排行榜与播报不含手机号。 */
function hongbaoStateView(ev) {
  refreshHongbao(ev)
  const hb = ev.hongbao
  return {
    name: ev.name,
    description: ev.description,
    collectInfo: ev.collectInfo,
    status: ev.status,
    ...hongbaoConfigView(ev),
    playerCount: hongbaoPlayerCount(ev),
    ranking: hongbaoRanking(ev).slice(0, 20).map((r) => ({
      name: r.name, deviceCode: r.deviceCode, count: r.count, total: r.total, prizes: r.prizes,
    })),
    recent: hb.records.slice(-8).reverse().map((r) => ({
      name: r.name, deviceCode: r.deviceCode || '', amount: yuanOf(r.amountCents), prize: r.prize,
    })),
  }
}
/** 抢包/查我的身份解析：收集开按手机号找已加入者，收集关按设备哈希。未加入先扫码加入。 */
function hongbaoIdentity(ev, body) {
  if (ev.collectInfo) {
    const phone = normalizePhone(body.phone)
    if (!phone) return { status: 400, code: 'PHONE_REQUIRED', message: '请填写手机号。' }
    if (!validPhone(phone)) return { status: 400, code: 'INVALID_PHONE', message: '手机号格式不正确。' }
    const participant = ev.participants.find((p) => p.phone === phone)
    if (!participant) return { status: 404, code: 'NOT_JOINED', message: '还没加入本场，请先扫码加入。' }
    return { participant }
  }
  if (!validDeviceId(body.deviceId)) {
    return { status: 400, code: 'DEVICE_REQUIRED', message: '免填参与需要设备标识，请刷新页面重试。' }
  }
  const hash = deviceHashOf(body.deviceId)
  const participant = ev.participants.find((p) => p.deviceHash === hash)
  if (!participant) return { status: 404, code: 'NOT_JOINED', message: '还没加入本场，请先扫码加入。' }
  return { participant }
}
/** 抢红包：同包防重（packetUid）、每人上限、200ms 限速，同步出池防超发。 */
function grabHongbao(ev, body) {
  refreshHongbao(ev)
  const hb = ev.hongbao
  if (ev.status !== 'open') return { status: 403, code: 'EVENT_CLOSED', message: '本场抽奖尚未开启或已经结束。' }
  if (hb.state === 'waiting') return { status: 409, code: 'not_started', message: '还没开始，等主持人喊开始。' }
  if (hb.state === 'ended') return { status: 409, code: 'ended', message: '本场已结束。' }
  const idn = hongbaoIdentity(ev, body)
  if (idn.status) return idn
  const participant = idn.participant
  const packetUid = cleanStr(body.packetUid, 64)
  if (packetUid && hb.records.some((r) => r.packetUid === packetUid)) {
    return { status: 409, code: 'duplicate', message: '这个红包已经抢过了。' }
  }
  const mine = hb.records.filter((r) => r.participantId === participant.id)
  if (mine.length >= hb.maxPer) {
    return { status: 409, code: 'limit', message: `每人最多抢 ${hb.maxPer} 个，你已经抢满啦。` }
  }
  const now = Date.now()
  const lastAtMs = mine.length ? Math.max(...mine.map((r) => r.atMs || 0)) : 0
  if (now - lastAtMs < 200) return { status: 429, code: 'too_fast', message: '手速太快啦，慢一点。' }
  const packet = hb.pool.pop()
  if (!packet) {
    refreshHongbao(ev)
    return { status: 409, code: 'empty', message: '红包被抢完啦。' }
  }
  hb.records.push({
    id: uid(), packetUid, participantId: participant.id,
    name: participant.name, phone: participant.phone || '',
    deviceCode: participant.deviceCode || '',
    amountCents: packet.amountCents, prize: packet.prize,
    at: nowIso(), atMs: now,
  })
  if (hb.pool.length === 0) refreshHongbao(ev)
  ev.updatedAt = nowIso()
  saveDbSoon()
  return {
    amount: yuanOf(packet.amountCents),
    prize: packet.prize,
    unit: hb.unit,
    player: hongbaoPlayerView(ev, participant),
    remaining: hb.pool.length,
    state: hb.state,
  }
}
function startHongbao(ev) {
  refreshHongbao(ev)
  const hb = ev.hongbao
  if (hb.state === 'running') return { status: 409, code: 'already_running', message: '已经在进行中了。' }
  if (hb.state === 'ended' || hb.pool.length === 0) {
    return { status: 409, code: 'ended', message: '本场已结束，先重置再开始。' }
  }
  hb.state = 'running'
  hb.startedAt = Date.now()
  hb.endsAt = hb.startedAt + hb.durationSec * 1000
  hb.endedAt = null
  ev.updatedAt = nowIso()
  saveDb()
  return {}
}
function endHongbao(ev) {
  const hb = ev.hongbao
  hb.state = 'ended'
  hb.endedAt = nowIso()
  ev.updatedAt = nowIso()
  saveDb()
  return {}
}
/** 重置：保留同一活动/二维码（token 不变）/参与名单，只清抢包记录并按当前设置恢复红包池。 */
function resetHongbao(ev) {
  const hb = ev.hongbao
  hb.state = 'waiting'
  hb.startedAt = null
  hb.endsAt = null
  hb.endedAt = null
  hb.records = []
  hb.pool = makeHongbaoPool(hb)
  ev.updatedAt = nowIso()
  saveDb()
  return {}
}
function hongbaoAdminView(ev) {
  refreshHongbao(ev)
  const hb = ev.hongbao
  return {
    event: publicEvent(ev),
    hongbao: {
      ...hongbaoConfigView(ev),
      grabbedCount: hb.records.length,
      grabbedTotal: yuanOf(hb.records.reduce((a, r) => a + r.amountCents, 0)),
      playerCount: hongbaoPlayerCount(ev),
    },
    ranking: hongbaoRanking(ev),
    records: [...hb.records].reverse().slice(0, 1000).map((r) => ({
      id: r.id, name: r.name, phone: r.phone || '', deviceCode: r.deviceCode || '',
      amount: yuanOf(r.amountCents), prize: r.prize, at: r.at,
    })),
    stats: eventStats(ev),
  }
}

/* ------------------------------------------------------------------ 路由 */

async function handleDrawRoutes(req, res, ev, sub, ip, { isPublic }) {
  const method = req.method
  const limitDraw = () => rateLimit(`draw:${ip}:${ev.id}`, 120, 60_000)
  const limitScratch = () => rateLimit(`scratch:${ip}:${ev.id}`, 60, 60_000)

  if (sub === 'join' && method === 'POST' && isPublic) {
    // 现场多人同出口 IP 扫码加入，限流放宽（加入本身按手机号/设备查重幂等）
    if (!rateLimit(`join:${ip}:${ev.id}`, 600, 60_000)) {
      return sendError(res, 429, 'RATE_LIMITED', '操作太频繁，请稍后再试。')
    }
    if (ev.status !== 'open') return sendError(res, 403, 'EVENT_CLOSED', '本场抽奖尚未开启或已经结束。')
    const body = await readBody(req)
    const r = joinEvent(ev, body)
    if (r.status) return sendError(res, r.status, r.code, r.message)
    return sendJson(res, r.already ? 200 : 201, { ok: true, ...r })
  }
  /* 红包雨公开：大屏/手机状态轮询、我的战绩、抢红包 */
  if (sub === 'hongbao/state' && method === 'GET' && isPublic) {
    if (ev.type !== 'hongbao') return sendError(res, 400, 'NOT_HONGBAO', '本场不是红包雨活动。')
    return sendJson(res, 200, { ok: true, state: hongbaoStateView(ev) })
  }
  if (sub === 'hongbao/me' && method === 'POST' && isPublic) {
    if (ev.type !== 'hongbao') return sendError(res, 400, 'NOT_HONGBAO', '本场不是红包雨活动。')
    const body = await readBody(req)
    const idn = hongbaoIdentity(ev, body)
    if (idn.status) return sendError(res, idn.status, idn.code, idn.message)
    return sendJson(res, 200, {
      ok: true, player: hongbaoPlayerView(ev, idn.participant), state: hongbaoStateView(ev),
    })
  }
  if (sub === 'hongbao/grab' && method === 'POST' && isPublic) {
    if (ev.type !== 'hongbao') return sendError(res, 400, 'NOT_HONGBAO', '本场不是红包雨活动。')
    // 抢包高频且现场同出口 IP：IP 限流只防脚本洪泛，真实限速是每人 200ms
    if (!rateLimit(`grab:${ip}:${ev.id}`, 6000, 60_000)) {
      return sendError(res, 429, 'RATE_LIMITED', '操作太频繁，请稍后再试。')
    }
    const body = await readBody(req)
    const r = grabHongbao(ev, body)
    if (r.status) return sendError(res, r.status, r.code, r.message)
    return sendJson(res, 200, { ok: true, ...r })
  }
  if (sub === 'draw/roll' && method === 'POST') {
    if (!limitDraw()) return sendError(res, 429, 'RATE_LIMITED', '操作太频繁，请稍后再试。')
    if (ev.status !== 'open') return sendError(res, 403, 'EVENT_CLOSED', '本场抽奖尚未开启或已经结束。')
    const body = await readBody(req)
    const r = drawRoll(ev, body)
    if (r.status) return sendError(res, r.status, r.code, r.message)
    return sendJson(res, 200, { ok: true, ...r, stats: eventStats(ev) })
  }
  if (sub === 'draw/wheel' && method === 'POST') {
    if (!limitDraw()) return sendError(res, 429, 'RATE_LIMITED', '操作太频繁，请稍后再试。')
    if (ev.status !== 'open') return sendError(res, 403, 'EVENT_CLOSED', '本场抽奖尚未开启或已经结束。')
    const body = await readBody(req)
    const r = drawWheel(ev, body)
    if (r.status) return sendError(res, r.status, r.code, r.message, { used: r.used, limit: r.limit })
    return sendJson(res, 200, { ok: true, ...r, prizes: prizeStats(ev), stats: eventStats(ev) })
  }
  if (sub === 'scratch/start' && method === 'POST') {
    if (!limitScratch()) return sendError(res, 429, 'RATE_LIMITED', '操作太频繁，请稍后再试。')
    if (ev.status !== 'open') return sendError(res, 403, 'EVENT_CLOSED', '本场抽奖尚未开启或已经结束。')
    const body = await readBody(req)
    const r = scratchStart(ev, body)
    if (r.status) return sendError(res, r.status, r.code, r.message, { used: r.used, limit: r.limit })
    return sendJson(res, 201, { ok: true, ...r })
  }
  const revealMatch = sub.match(/^scratch\/([^/]+)\/reveal$/)
  if (revealMatch && method === 'POST') {
    if (!limitScratch()) return sendError(res, 429, 'RATE_LIMITED', '操作太频繁，请稍后再试。')
    await readBody(req).catch(() => ({}))
    const r = scratchReveal(ev, decodeURIComponent(revealMatch[1]))
    if (r.status) return sendError(res, r.status, r.code, r.message)
    return sendJson(res, 200, { ok: true, ...r, stats: eventStats(ev) })
  }
  if (sub === 'scratch/flip' && method === 'POST') {
    // 大屏/管理端点击翻卡：开卡+揭晓一步完成，结果仍服务端预判定
    if (!limitDraw()) return sendError(res, 429, 'RATE_LIMITED', '操作太频繁，请稍后再试。')
    if (ev.status !== 'open') return sendError(res, 403, 'EVENT_CLOSED', '本场抽奖尚未开启或已经结束。')
    await readBody(req).catch(() => ({}))
    const start = scratchStart(ev, {}, { screenFlip: true })
    if (start.status) return sendError(res, start.status, start.code, start.message)
    const r = scratchReveal(ev, start.ticketId)
    return sendJson(res, 200, { ok: true, ...r, stats: eventStats(ev) })
  }
  /* 礼花炮：开炮（服务端先定结果落记录）、临时加奖、退回奖池、缺席弃权 */
  if (sub === 'draw/confetti' && method === 'POST') {
    if (!limitDraw()) return sendError(res, 429, 'RATE_LIMITED', '操作太频繁，请稍后再试。')
    const body = await readBody(req)
    const r = drawConfetti(ev, body)
    if (r.status) return sendError(res, r.status, r.code, r.message)
    return sendJson(res, 200, { ok: true, ...r, stats: eventStats(ev) })
  }
  if (sub === 'confetti/prize-add' && method === 'POST') {
    if (!limitDraw()) return sendError(res, 429, 'RATE_LIMITED', '操作太频繁，请稍后再试。')
    const body = await readBody(req)
    const r = addConfettiPrize(ev, body)
    if (r.status) return sendError(res, r.status, r.code, r.message)
    return sendJson(res, 200, { ok: true, ...r, stats: eventStats(ev) })
  }
  const confettiSettle = sub.match(/^confetti\/winners\/([^/]+)\/(return|absent)$/)
  if (confettiSettle && method === 'POST') {
    if (!limitDraw()) return sendError(res, 429, 'RATE_LIMITED', '操作太频繁，请稍后再试。')
    await readBody(req).catch(() => ({}))
    const r = settleConfettiWinner(
      ev, decodeURIComponent(confettiSettle[1]),
      confettiSettle[2] === 'return' ? 'returned' : 'absent',
    )
    if (r.status) return sendError(res, r.status, r.code, r.message)
    return sendJson(res, 200, { ok: true, ...r, stats: eventStats(ev) })
  }
  return null // 不是抽奖路由，交给调用方继续匹配
}

async function handleApi(req, res, pathname, query) {
  const method = req.method
  const ip = clientIp(req)

  if (pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, service: 'studio-lottery', time: nowIso() })
  }

  /* ---- 公开：大屏 / 手机刮卡（token 链接免登录） ---- */
  const pubMatch = pathname.match(/^\/api\/public\/events\/([^/]+)(?:\/(.+))?$/)
  if (pubMatch) {
    const ev = findEventByToken(decodeURIComponent(pubMatch[1]))
    if (!ev) return sendError(res, 404, 'EVENT_NOT_FOUND', '链接不存在或已失效，请确认二维码/链接是否正确。')
    const sub = pubMatch[2] || ''
    if (!sub && method === 'GET') {
      return sendJson(res, 200, { ok: true, event: screenEvent(ev) })
    }
    const handled = await handleDrawRoutes(req, res, ev, sub, ip, { isPublic: true })
    if (handled !== null) return handled
    return sendError(res, 404, 'NOT_FOUND', '接口不存在。')
  }

  /* ---- 管理端 ---- */
  if (pathname === '/api/admin/login' && method === 'POST') {
    if (!rateLimit(`login:${ip}`, 10, 5 * 60_000)) {
      return sendError(res, 429, 'RATE_LIMITED', '登录尝试太频繁，请 5 分钟后再试。')
    }
    const body = await readBody(req)
    const key = typeof body.key === 'string' ? body.key : ''
    if (!key || !safeEqual(key, ACCESS_KEY)) {
      return sendError(res, 401, 'INVALID_KEY', '密钥不正确，请重新输入。')
    }
    return sendJson(res, 200, { ok: true, token: createSession(), expiresInDays: SESSION_MS / 86400000 })
  }

  if (pathname.startsWith('/api/admin/')) {
    if (!rateLimit(`admin:${ip}`, 900, 60_000)) {
      return sendError(res, 429, 'RATE_LIMITED', '请求太频繁，请稍后再试。')
    }
    if (!checkSession(req)) {
      return sendError(res, 401, 'UNAUTHORIZED', '登录已过期，请重新输入密钥。')
    }
    if (pathname === '/api/admin/logout' && method === 'POST') {
      dropSession(req)
      return sendJson(res, 200, { ok: true })
    }
    if (pathname === '/api/admin/me' && method === 'GET') {
      return sendJson(res, 200, { ok: true })
    }
    if (pathname === '/api/admin/events' && method === 'GET') {
      const list = [...db.events]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(publicEvent)
      return sendJson(res, 200, { ok: true, events: list })
    }
    if (pathname === '/api/admin/events' && method === 'POST') {
      const body = await readBody(req)
      const { value, error } = parseEventInput(body)
      if (error) return sendError(res, 400, 'INVALID_INPUT', error)
      const { hongbaoConfig, ...eventValue } = value
      const ev = normalizeEvent({
        id: uid(),
        token: eventToken(),
        ...eventValue,
        legacy: false, // 新建活动按类型单玩法
        participants: [],
        prizes: [],
        winners: [],
        scratchTickets: [],
        wheelSpins: [],
        hongbao: hongbaoConfig
          ? {
            ...hongbaoConfig, state: 'waiting', startedAt: null, endsAt: null, endedAt: null,
            pool: makeHongbaoPool(hongbaoConfig), records: [],
          }
          : undefined,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      })
      db.events.push(ev)
      saveDb()
      return sendJson(res, 201, { ok: true, event: publicEvent(ev) })
    }

    const evMatch = pathname.match(/^\/api\/admin\/events\/([^/]+)(?:\/(.+))?$/)
    if (evMatch) {
      const ev = findEvent(decodeURIComponent(evMatch[1]))
      if (!ev) return sendError(res, 404, 'EVENT_NOT_FOUND', '活动不存在。')
      const sub = evMatch[2] || ''

      if (!sub && method === 'GET') {
        return sendJson(res, 200, {
          ok: true, event: publicEvent(ev),
          prizes: prizeStats(ev),
          participants: ev.participants.map(participantView),
        })
      }
      if (!sub && (method === 'PUT' || method === 'PATCH')) {
        const body = await readBody(req)
        const { value, error } = parseEventInput(body, ev)
        if (error) return sendError(res, 400, 'INVALID_INPUT', error)
        const { hongbaoConfig, ...eventValue } = value
        if (hongbaoConfig) {
          if (!ev.hongbao) {
            ev.hongbao = {
              ...hongbaoConfig, state: 'waiting', startedAt: null, endsAt: null, endedAt: null,
              pool: makeHongbaoPool(hongbaoConfig), records: [],
            }
          } else {
            refreshHongbao(ev)
            const cfgKeys = ['durationSec', 'total', 'minCents', 'maxCents', 'maxPer', 'prizeCount', 'prizeName', 'unit']
            const changed = cfgKeys.some((k) => hongbaoConfig[k] !== ev.hongbao[k])
            if (changed && ev.hongbao.state === 'running') {
              return sendError(res, 409, 'HONGBAO_RUNNING', '红包雨进行中不能修改红包设置，先结束本场。')
            }
            if (changed) {
              Object.assign(ev.hongbao, hongbaoConfig)
              // 待开始改设置立即按新设置重新生成红包池；已结束改设置在重置后生效（记录保留可查）
              if (ev.hongbao.state === 'waiting') ev.hongbao.pool = makeHongbaoPool(ev.hongbao)
            }
          }
        }
        Object.assign(ev, eventValue, { updatedAt: nowIso() })
        // 存量活动编辑时明确改了类型（confirmType）才收敛为单玩法，普通编辑保留三玩法
        if (body.confirmType === true) ev.legacy = false
        saveDb()
        return sendJson(res, 200, { ok: true, event: publicEvent(ev) })
      }
      if (!sub && method === 'DELETE') {
        db.events = db.events.filter((e) => e.id !== ev.id)
        saveDb()
        return sendJson(res, 200, { ok: true })
      }
      if (sub === 'regenerate-token' && method === 'POST') {
        ev.token = eventToken()
        ev.updatedAt = nowIso()
        saveDb()
        return sendJson(res, 200, { ok: true, event: publicEvent(ev) })
      }

      /* 参与名单 */
      if (sub === 'participants' && method === 'GET') {
        const wonIds = new Set(ev.winners.filter(isActiveWinner).map((w) => w.participantId).filter(Boolean))
        const absentIds = new Set(ev.winners.filter((w) => w.status === 'absent').map((w) => w.participantId).filter(Boolean))
        const hbByParticipant = new Map()
        if (ev.type === 'hongbao' && ev.hongbao) {
          for (const r of hongbaoRanking(ev)) {
            if (r.participantId) hbByParticipant.set(r.participantId, r)
          }
        }
        const list = ev.participants.map((p) => {
          const hb = hbByParticipant.get(p.id)
          return {
            ...participantView(p),
            won: wonIds.has(p.id) || Boolean(hb),
            absent: absentIds.has(p.id),
            hbCount: hb?.count || 0,
            hbTotal: hb?.total || 0,
            hbPrizes: hb?.prizes || [],
          }
        })
        return sendJson(res, 200, {
          ok: true, event: publicEvent(ev), participants: list, stats: eventStats(ev),
        })
      }
      if (sub === 'participants/import' && method === 'POST') {
        const body = await readBody(req)
        let items = []
        let errors = []
        if (Array.isArray(body.items)) {
          items = body.items.map((it) => ({
            name: cleanStr(it?.name, 40),
            org: cleanStr(it?.org, 80),
            code: cleanStr(it?.code, 30),
            phone: normalizePhone(it?.phone),
          })).filter((it) => it.name)
        } else {
          ;({ items, errors } = parseRosterText(body.text || ''))
        }
        if (!items.length && !errors.length) {
          return sendError(res, 400, 'INVALID_INPUT', '没有可导入的名单，请按「姓名,单位,手机号」一行一人粘贴。')
        }
        let added = 0
        let skipped = 0
        for (const it of items) {
          const dup = ev.participants.some(
            (r) =>
              (it.phone && r.phone === it.phone) ||
              (!it.phone && r.name === it.name && r.org === it.org),
          )
          if (dup) { skipped += 1; continue }
          ev.participants.push({
            id: uid(), ...it, source: 'import', deviceCode: '', deviceHash: '',
            createdAt: nowIso(),
          })
          added += 1
        }
        ev.updatedAt = nowIso()
        saveDb()
        return sendJson(res, 200, { ok: true, added, skipped, errors, stats: eventStats(ev) })
      }
      if (sub === 'participants' && method === 'DELETE') {
        ev.participants = []
        ev.updatedAt = nowIso()
        saveDb()
        return sendJson(res, 200, { ok: true, stats: eventStats(ev) })
      }
      const delPart = sub.match(/^participants\/([^/]+)$/)
      if (delPart && method === 'DELETE') {
        const before = ev.participants.length
        ev.participants = ev.participants.filter((p) => p.id !== decodeURIComponent(delPart[1]))
        if (ev.participants.length === before) return sendError(res, 404, 'NOT_FOUND', '名单记录不存在。')
        ev.updatedAt = nowIso()
        saveDb()
        return sendJson(res, 200, { ok: true, stats: eventStats(ev) })
      }

      /* 奖品 */
      if (sub === 'prizes' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true, event: publicEvent(ev), prizes: prizeStats(ev), stats: eventStats(ev),
        })
      }
      if (sub === 'prizes' && method === 'POST') {
        const body = await readBody(req)
        const { value, error } = parsePrizeInput(body)
        if (error) return sendError(res, 400, 'INVALID_INPUT', error)
        const prize = { id: uid(), ...value, createdAt: nowIso() }
        ev.prizes.push(prize)
        ev.updatedAt = nowIso()
        saveDb()
        return sendJson(res, 201, { ok: true, prize: prizeView(ev, prize), prizes: prizeStats(ev) })
      }
      const prizeMatch = sub.match(/^prizes\/([^/]+)$/)
      if (prizeMatch && (method === 'PUT' || method === 'PATCH')) {
        const prize = ev.prizes.find((p) => p.id === decodeURIComponent(prizeMatch[1]))
        if (!prize) return sendError(res, 404, 'NOT_FOUND', '奖品不存在。')
        const body = await readBody(req)
        const { value, error } = parsePrizeInput(body, prize)
        if (error) return sendError(res, 400, 'INVALID_INPUT', error)
        Object.assign(prize, value)
        ev.updatedAt = nowIso()
        saveDb()
        return sendJson(res, 200, { ok: true, prize: prizeView(ev, prize), prizes: prizeStats(ev) })
      }
      if (prizeMatch && method === 'DELETE') {
        const before = ev.prizes.length
        ev.prizes = ev.prizes.filter((p) => p.id !== decodeURIComponent(prizeMatch[1]))
        if (ev.prizes.length === before) return sendError(res, 404, 'NOT_FOUND', '奖品不存在。')
        ev.updatedAt = nowIso()
        saveDb()
        return sendJson(res, 200, { ok: true, prizes: prizeStats(ev), stats: eventStats(ev) })
      }

      /* 中奖记录 */
      if (sub === 'winners' && method === 'GET') {
        const q = (query.get('q') || '').trim().toLowerCase()
        const prizeId = query.get('prizeId') || ''
        const mode = query.get('mode') || ''
        let list = [...ev.winners].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        if (prizeId) list = list.filter((w) => w.prizeId === prizeId)
        if (mode) list = list.filter((w) => w.mode === mode)
        if (q) {
          list = list.filter((w) =>
            w.name.toLowerCase().includes(q) ||
            (w.org || '').toLowerCase().includes(q) ||
            (w.code || '').toLowerCase().includes(q) ||
            (w.phone || '').includes(q) ||
            (w.deviceCode || '').toLowerCase().includes(q) ||
            w.prizeName.toLowerCase().includes(q))
        }
        return sendJson(res, 200, {
          ok: true, winners: list, prizes: prizeStats(ev), stats: eventStats(ev),
          confettiLogs: ev.type === 'confetti' ? [...ev.confettiLogs].reverse() : undefined,
        })
      }
      if (sub === 'winners' && method === 'DELETE') {
        // 清空重抽：中奖记录 + 刮卡票据 + 转盘自助次数一起清，奖池/名额/限次全部重置；
        // 红包雨一并重置（保留活动/二维码/名单，清记录恢复红包池）
        const cleared = ev.winners.length + (ev.hongbao?.records.length || 0)
        ev.winners = []
        ev.scratchTickets = []
        ev.wheelSpins = []
        ev.confettiLogs = []
        if (ev.type === 'hongbao' && ev.hongbao) resetHongbao(ev)
        ev.updatedAt = nowIso()
        saveDb()
        return sendJson(res, 200, { ok: true, cleared, prizes: prizeStats(ev), stats: eventStats(ev) })
      }
      const delWinner = sub.match(/^winners\/([^/]+)$/)
      if (delWinner && method === 'DELETE') {
        const before = ev.winners.length
        ev.winners = ev.winners.filter((w) => w.id !== decodeURIComponent(delWinner[1]))
        if (ev.winners.length === before) return sendError(res, 404, 'NOT_FOUND', '中奖记录不存在。')
        ev.updatedAt = nowIso()
        saveDb()
        return sendJson(res, 200, { ok: true, prizes: prizeStats(ev), stats: eventStats(ev) })
      }
      if (sub === 'export.csv' && method === 'GET' && ev.type === 'hongbao' && ev.hongbao) {
        const hb = ev.hongbao
        const rows = [
          ['排名', '姓名', '手机号', '设备编号', '抢到个数', `累计金额（${hb.unit}）`, '奖品'],
          ...hongbaoRanking(ev).map((r, i) => [
            i + 1, r.name, r.phone, r.deviceCode, r.count, r.total.toFixed(2), r.prizes.join('、'),
          ]),
          [],
          ['抢红包明细'],
          ['时间', '姓名', '手机号', '设备编号', `金额（${hb.unit}）`, '奖品'],
          ...hb.records.map((r) => [
            fmtTime(r.at), r.name, r.phone || '', r.deviceCode || '',
            yuanOf(r.amountCents).toFixed(2), r.prize,
          ]),
        ]
        const csv = '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n') + '\r\n'
        const filename = `${ev.name.replace(/[\\/:*?"<>|]/g, '_')}-红包雨结果.csv`
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'Cache-Control': 'no-store',
        })
        return res.end(csv)
      }
      if (sub === 'export.csv' && method === 'GET') {
        const list = [...ev.winners].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        const rows = ev.type === 'confetti'
          ? [
            ['序号', '姓名', '部门', '编号', '手机号', '奖项档位', '奖品', '玩法', '状态', '中奖时间'],
            ...list.map((w, i) => [
              i + 1, w.name, w.org, w.code || '', w.phone, w.level, w.prizeName,
              MODE_LABEL[w.mode] || w.mode, CONFETTI_STATUS_LABEL[w.status || 'active'] || w.status,
              fmtTime(w.createdAt),
            ]),
          ]
          : [
            ['序号', '姓名', '单位', '手机号', '设备编号', '奖项等级', '奖品', '玩法', '中奖时间'],
            ...list.map((w, i) => [
              i + 1, w.name, w.org, w.phone, w.deviceCode || '', w.level, w.prizeName,
              MODE_LABEL[w.mode] || w.mode, fmtTime(w.createdAt),
            ]),
          ]
        const csv = '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n') + '\r\n'
        const filename = `${ev.name.replace(/[\\/:*?"<>|]/g, '_')}-中奖记录.csv`
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'Cache-Control': 'no-store',
        })
        return res.end(csv)
      }

      /* 红包雨控制台（管理端）：状态/排行榜/明细 + 开始/结束/重置 */
      if (sub === 'hongbao' && method === 'GET') {
        if (ev.type !== 'hongbao') return sendError(res, 400, 'NOT_HONGBAO', '本场不是红包雨活动。')
        return sendJson(res, 200, { ok: true, ...hongbaoAdminView(ev) })
      }
      const hbAction = sub.match(/^hongbao\/(start|end|reset)$/)
      if (hbAction && method === 'POST') {
        if (ev.type !== 'hongbao') return sendError(res, 400, 'NOT_HONGBAO', '本场不是红包雨活动。')
        await readBody(req).catch(() => ({}))
        const fn = { start: startHongbao, end: endHongbao, reset: resetHongbao }[hbAction[1]]
        const r = fn(ev)
        if (r.status) return sendError(res, r.status, r.code, r.message)
        return sendJson(res, 200, { ok: true, ...hongbaoAdminView(ev) })
      }

      /* 抽奖玩法（管理端） */
      const handled = await handleDrawRoutes(req, res, ev, sub, ip, { isPublic: false })
      if (handled !== null) return handled
    }
    return sendError(res, 404, 'NOT_FOUND', '接口不存在。')
  }

  return sendError(res, 404, 'NOT_FOUND', '接口不存在。')
}

/* ------------------------------------------------------------------ 静态文件 */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

function serveStatic(req, res, pathname) {
  // 短链 /screen/:token、/scratch/:token、/join/:token、/hongbao/:token → 转 hash 路由（相对跳转，兼容任意子路径）
  const shortMatch = pathname.match(/^\/(screen|scratch|join|hongbao)\/([^/]+)\/?$/)
  if (shortMatch) {
    res.writeHead(302, { Location: `../#/${shortMatch[1]}/${shortMatch[2]}` })
    return res.end()
  }
  let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  try { rel = decodeURIComponent(rel) } catch { /* keep raw */ }
  const filePath = path.normalize(path.join(DIST, rel))
  if (!filePath.startsWith(DIST)) {
    res.writeHead(403); return res.end('Forbidden')
  }
  fs.stat(filePath, (err, stat) => {
    if (!err && stat.isFile()) {
      const ext = path.extname(filePath).toLowerCase()
      const isAsset = rel.startsWith('assets/')
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
      })
      if (req.method === 'HEAD') return res.end()
      return fs.createReadStream(filePath).pipe(res)
    }
    const indexPath = path.join(DIST, 'index.html')
    if (fs.existsSync(indexPath)) {
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' })
      if (req.method === 'HEAD') return res.end()
      return fs.createReadStream(indexPath).pipe(res)
    }
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('前端尚未构建：请先在项目目录执行 npm install && npm run build')
  })
}

/* ------------------------------------------------------------------ 启动 */

const server = http.createServer(async (req, res) => {
  securityHeaders(res)
  try {
    const url = new URL(req.url || '/', 'http://localhost')
    let pathname = url.pathname
    if (BASE_PATH && (pathname === BASE_PATH || pathname.startsWith(BASE_PATH + '/'))) {
      pathname = pathname.slice(BASE_PATH.length) || '/'
    }
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname, url.searchParams)
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(req, res, pathname)
    } else {
      sendError(res, 405, 'METHOD_NOT_ALLOWED', '方法不允许')
    }
  } catch (err) {
    console.error('[lottery] 请求处理出错：', err)
    if (!res.headersSent) {
      sendError(res, err.status || 500, 'SERVER_ERROR', err.status ? err.message : '服务器内部错误，请稍后再试。')
    } else {
      res.end()
    }
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[lottery] 现场抽奖服务已启动 http://${HOST}:${PORT}/`)
  console.log(`[lottery] 数据文件：${DATA_FILE}（活动 ${db.events.length} 个）`)
  if (BASE_PATH) console.log(`[lottery] BASE_PATH=${BASE_PATH}`)
})
