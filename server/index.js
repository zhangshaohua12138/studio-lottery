#!/usr/bin/env node
/**
 * 现场抽奖后端 —— Node 原生 http，零第三方依赖。
 * 摇号滚动 + 幸运大转盘 + 刮刮卡三合一，同一活动可选玩法；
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

function normalizeEvent(ev) {
  // 老数据/手改数据兜底：缺字段补默认，避免接口崩
  ev.participants = Array.isArray(ev.participants) ? ev.participants : []
  ev.prizes = Array.isArray(ev.prizes) ? ev.prizes : []
  ev.winners = Array.isArray(ev.winners) ? ev.winners : []
  ev.scratchTickets = Array.isArray(ev.scratchTickets) ? ev.scratchTickets : []
  if (typeof ev.allowRepeat !== 'boolean') ev.allowRepeat = false
  if (!Number.isFinite(ev.scratchLimit)) ev.scratchLimit = 1
  if (!Number.isFinite(ev.scratchWinRate)) ev.scratchWinRate = 30
  if (!ev.status) ev.status = 'open'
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

function saveDb() {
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

if (!fs.existsSync(DATA_FILE) && db.events.length) {
  try { saveDb() } catch (err) { console.error('[lottery] 恢复落盘失败：', err.message) }
}

/* ------------------------------------------------------------------ 工具 */

const nowIso = () => new Date().toISOString()
const uid = () => crypto.randomBytes(9).toString('base64url')
const eventToken = () => crypto.randomBytes(18).toString('base64url') // 144bit，不可猜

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

const MODE_LABEL = { roll: '摇号滚动', wheel: '幸运大转盘', scratch: '刮刮卡' }

function prizeWonCount(ev, prizeId) {
  return ev.winners.filter((w) => w.prizeId === prizeId).length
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
  const realPrizes = ev.prizes.filter((p) => p.kind !== 'thanks')
  return {
    participantCount: ev.participants.length,
    prizeCount: realPrizes.length,
    prizeTotal: realPrizes.reduce((s, p) => s + p.quantity, 0),
    winnerCount: ev.winners.length,
    remainingPrize: realPrizes.reduce(
      (s, p) => s + Math.max(0, p.quantity - prizeWonCount(ev, p.id)), 0),
    scratchCount: ev.scratchTickets.length,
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
    status: ev.status,
    allowRepeat: ev.allowRepeat,
    scratchLimit: ev.scratchLimit,
    scratchWinRate: ev.scratchWinRate,
    createdAt: ev.createdAt,
    updatedAt: ev.updatedAt,
    stats: eventStats(ev),
  }
}
/** 大屏/刮卡公开视图：不含手机号等敏感字段 */
function screenEvent(ev) {
  return {
    name: ev.name,
    description: ev.description,
    status: ev.status,
    allowRepeat: ev.allowRepeat,
    scratchLimit: ev.scratchLimit,
    prizes: prizeStats(ev),
    participants: ev.participants.map((p) => ({ id: p.id, name: p.name, org: p.org })),
    winners: [...ev.winners]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((w) => ({
        id: w.id, name: w.name, org: w.org, prizeName: w.prizeName,
        level: w.level, mode: w.mode, createdAt: w.createdAt,
      })),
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
  return {
    value: {
      name,
      description: cleanStr(body.description ?? base.description ?? '', 500),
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
    const org = cleanStr(rest.slice(1).join(' ') || '', 80)
    if (!name) {
      errors.push({ line: idx + 1, text: raw.slice(0, 80), reason: '缺少姓名' })
      return
    }
    items.push({ name, org, phone })
  })
  return { items, errors }
}

function csvEscape(v) {
  const s = String(v ?? '')
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function addWinner(ev, { participant, name, org, phone, prize, mode, batchId }) {
  const w = {
    id: uid(),
    participantId: participant?.id || null,
    name: name || participant?.name || '',
    org: org ?? participant?.org ?? '',
    phone: phone ?? participant?.phone ?? '',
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
    const wonIds = new Set(ev.winners.map((w) => w.participantId).filter(Boolean))
    const wonPhones = new Set(ev.winners.map((w) => w.phone).filter(Boolean))
    pool = pool.filter((p) => !wonIds.has(p.id) && !(p.phone && wonPhones.has(p.phone)))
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
  // 转盘：为某位参与者转，扇区=各奖品（按权重），停到哪个中哪个
  let participant = null
  if (body.participantId) participant = ev.participants.find((p) => p.id === body.participantId) || null
  const name = cleanStr(body.name, 40) || participant?.name || ''
  if (!name) return { status: 400, code: 'NAME_REQUIRED', message: '请先填写或选择转盘的参与者姓名。' }
  const phone = normalizePhone(body.phone) || participant?.phone || ''
  if (!participant && phone) participant = ev.participants.find((p) => p.phone === phone) || null
  const sectors = ev.prizes
    .filter((p) => p.kind === 'thanks' || p.quantity - prizeWonCount(ev, p.id) > 0)
    .map((p) => ({ ...p, weight: p.weight }))
  if (!sectors.length) return { status: 409, code: 'NO_PRIZE', message: '没有可抽的奖品了，请先添加奖品或清空重抽。' }
  const prize = weightedPick(sectors)
  let winner = null
  if (prize.kind !== 'thanks') {
    winner = addWinner(ev, {
      participant, name, org: participant?.org || cleanStr(body.org, 80), phone,
      prize, mode: 'wheel',
    })
    ev.updatedAt = nowIso()
    saveDb()
  }
  return { prize: prizeView(ev, prize), winner, name }
}

function scratchIdentity(name, phone) {
  return phone ? `phone:${phone}` : `name:${name}`
}

/** 刮刮卡开卡：服务端预先判定结果并封存，只返回票号，刮开时才揭晓。
 *  每人限刮次数按手机号（无手机号按姓名）计数，开卡即计数，防刷票。 */
function scratchStart(ev, body, { screenFlip = false } = {}) {
  const name = screenFlip ? '大屏翻卡' : cleanStr(body.name, 40)
  const phone = screenFlip ? '' : normalizePhone(body.phone)
  if (!name) return { status: 400, code: 'NAME_REQUIRED', message: '请填写姓名。' }
  if (phone && !validPhone(phone)) return { status: 400, code: 'INVALID_PHONE', message: '手机号格式不正确。' }
  const identity = scratchIdentity(name, phone)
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
    : ev.participants.find((p) => p.name === name) || null
  const ticket = {
    id: uid(),
    identity,
    name,
    org: participant?.org || cleanStr(body.org, 80),
    phone,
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
  return { ticketId: ticket.id, used, limit: screenFlip ? null : ev.scratchLimit }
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
        ? { win: true, prizeName: winner.prizeName, level: winner.level, name: ticket.name }
        : { win: false, prizeName: '谢谢参与', level: '', name: ticket.name },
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
        prize, mode: 'scratch',
      })
      ticket.winnerId = winner.id
    }
    // 奖品在揭晓前已被抽完：降级谢谢参与（票面结果以服务端为准）
  }
  ev.updatedAt = nowIso()
  saveDb()
  return {
    result: winner
      ? { win: true, prizeName: winner.prizeName, level: winner.level, name: ticket.name }
      : { win: false, prizeName: '谢谢参与', level: '', name: ticket.name },
    winner,
  }
}

/* ------------------------------------------------------------------ 路由 */

async function handleDrawRoutes(req, res, ev, sub, ip, { isPublic }) {
  const method = req.method
  const limitDraw = () => rateLimit(`draw:${ip}:${ev.id}`, 120, 60_000)
  const limitScratch = () => rateLimit(`scratch:${ip}:${ev.id}`, 60, 60_000)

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
    if (r.status) return sendError(res, r.status, r.code, r.message)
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
      const ev = normalizeEvent({
        id: uid(),
        token: eventToken(),
        ...value,
        participants: [],
        prizes: [],
        winners: [],
        scratchTickets: [],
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
          participants: ev.participants,
        })
      }
      if (!sub && (method === 'PUT' || method === 'PATCH')) {
        const body = await readBody(req)
        const { value, error } = parseEventInput(body, ev)
        if (error) return sendError(res, 400, 'INVALID_INPUT', error)
        Object.assign(ev, value, { updatedAt: nowIso() })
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
        const wonIds = new Set(ev.winners.map((w) => w.participantId).filter(Boolean))
        const list = ev.participants.map((p) => ({ ...p, won: wonIds.has(p.id) }))
        return sendJson(res, 200, { ok: true, participants: list, stats: eventStats(ev) })
      }
      if (sub === 'participants/import' && method === 'POST') {
        const body = await readBody(req)
        let items = []
        let errors = []
        if (Array.isArray(body.items)) {
          items = body.items.map((it) => ({
            name: cleanStr(it?.name, 40),
            org: cleanStr(it?.org, 80),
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
          ev.participants.push({ id: uid(), ...it, createdAt: nowIso() })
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
        return sendJson(res, 200, { ok: true, prizes: prizeStats(ev), stats: eventStats(ev) })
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
            (w.phone || '').includes(q) ||
            w.prizeName.toLowerCase().includes(q))
        }
        return sendJson(res, 200, {
          ok: true, winners: list, prizes: prizeStats(ev), stats: eventStats(ev),
        })
      }
      if (sub === 'winners' && method === 'DELETE') {
        // 清空重抽：中奖记录 + 刮卡票据一起清，奖池/名额/刮卡次数全部重置
        const cleared = ev.winners.length
        ev.winners = []
        ev.scratchTickets = []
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
      if (sub === 'export.csv' && method === 'GET') {
        const list = [...ev.winners].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        const rows = [
          ['序号', '姓名', '单位', '手机号', '奖项等级', '奖品', '玩法', '中奖时间'],
          ...list.map((w, i) => [
            i + 1, w.name, w.org, w.phone, w.level, w.prizeName,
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
  // 短链 /screen/:token、/scratch/:token → 转 hash 路由（相对跳转，兼容任意子路径）
  const shortMatch = pathname.match(/^\/(screen|scratch)\/([^/]+)\/?$/)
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
