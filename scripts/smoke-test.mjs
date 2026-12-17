#!/usr/bin/env node
/* 本地自测：起临时服务（临时数据文件+测试端口），跑通核心流程后退出。
   覆盖：按类型建活动（刮刮乐/大转盘/红包雨/滚动抽奖）、收集信息开（姓名+手机号查重限次）、
   收集信息关（免填设备防重复/限次、匿名编号）、扫码加入、存量活动归类兼容、
   红包雨全流程（加入/开始/抢包/防超发并发/同包防重/限速/上限/到时与抢完自动结束/
   重置保留二维码名单/排行榜明细导出/示例预置可删不复活）、大屏/记录匿名显示、导出、静态资源。
   用法：npm run build && npm run test:smoke */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 18107
const BASE = `http://127.0.0.1:${PORT}`
const KEY = 'smoke-test-key'
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottery-smoke-'))
const dataFile = path.join(tmpDir, 'db.json')

/* 存量数据种子：旧版活动无 type/collectInfo 字段，靠中奖/刮卡痕迹归类 */
const legacyPrize = (id, name) => ({
  id, name, level: '一等奖', quantity: 5, weight: 5, kind: 'prize',
  createdAt: '2026-12-16T10:00:00.000Z',
})
const legacyWinner = (id, mode, prizeId) => ({
  id, participantId: 'lp1', name: '存量中奖者', org: '市场部', phone: '13800000001',
  prizeId, prizeName: '存量奖品', level: '一等奖', mode, batchId: 'b1',
  createdAt: '2026-12-16T11:00:00.000Z',
})
const legacyBase = (id, token, name) => ({
  id, token, name, description: '存量活动', status: 'open', allowRepeat: false,
  scratchLimit: 1, scratchWinRate: 30,
  participants: [{ id: 'lp1', name: '存量中奖者', org: '市场部', phone: '13800000001', createdAt: '2026-12-16T09:00:00.000Z' }],
  prizes: [legacyPrize(`${id}-prize`, '存量奖品')],
  winners: [], scratchTickets: [],
  createdAt: '2026-12-16T09:00:00.000Z', updatedAt: '2026-12-16T09:00:00.000Z',
})
const legacyMixed = legacyBase('legacy-mixed', 'legacy-mixed-token-00000001', '存量混合活动')
legacyMixed.winners = [
  legacyWinner('lw1', 'roll', 'legacy-mixed-prize'),
  legacyWinner('lw2', 'scratch', 'legacy-mixed-prize'),
]
legacyMixed.scratchTickets = [{
  id: 'lt1', identity: 'phone:13800000001', name: '存量中奖者', org: '', phone: '13800000001',
  participantId: 'lp1', prizeId: 'legacy-mixed-prize', revealed: true, winnerId: 'lw2',
  screenFlip: false, createdAt: '2026-12-16T11:00:00.000Z', revealedAt: '2026-12-16T11:01:00.000Z',
}]
const legacyScratch = legacyBase('legacy-scratch', 'legacy-scratch-token-000001', '存量刮卡活动')
legacyScratch.winners = [legacyWinner('lw3', 'scratch', 'legacy-scratch-prize')]
legacyScratch.scratchTickets = [{
  id: 'lt2', identity: 'phone:13800000001', name: '存量中奖者', org: '', phone: '13800000001',
  participantId: 'lp1', prizeId: 'legacy-scratch-prize', revealed: true, winnerId: 'lw3',
  screenFlip: false, createdAt: '2026-12-16T11:00:00.000Z', revealedAt: '2026-12-16T11:01:00.000Z',
}]
const legacyWheel = legacyBase('legacy-wheel', 'legacy-wheel-token-00000001', '存量转盘活动')
legacyWheel.winners = [legacyWinner('lw4', 'wheel', 'legacy-wheel-prize')]
fs.writeFileSync(dataFile, JSON.stringify(
  { version: 1, events: [legacyMixed, legacyScratch, legacyWheel] }, null, 2))

let passed = 0
function assert(cond, label, extra = '') {
  if (!cond) throw new Error(`断言失败：${label} ${extra}`)
  passed += 1
  console.log(`  ✓ ${label}`)
}

async function req(method, p, { body, token } = {}) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* 非 JSON */ }
  return { status: res.status, json, text, headers: res.headers }
}

const server = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', ACCESS_KEY: KEY, DATA_FILE: dataFile },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverLog = ''
server.stdout.on('data', (d) => { serverLog += d })
server.stderr.on('data', (d) => { serverLog += d })

async function waitHealth() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await req('GET', '/api/health')
      if (r.status === 200) return r
    } catch { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`服务未启动，日志：\n${serverLog}`)
}

async function createEvent(token, body) {
  const r = await req('POST', '/api/admin/events', { token, body })
  assert(r.status === 201, `快捷创建「${body.name}」`, JSON.stringify(r.json))
  return r.json.event
}
async function addPrize(token, eventId, body) {
  const r = await req('POST', `/api/admin/events/${eventId}/prizes`, { token, body })
  assert(r.status === 201, `添加奖品「${body.name}」`)
  return r.json.prize
}

try {
  console.log('[smoke] 现场抽奖自测（类型化 + 收集信息开关）')
  const health = await waitHealth()
  assert(health.json.service === 'studio-lottery', 'health 接口')

  const unauth = await req('GET', '/api/admin/events')
  assert(unauth.status === 401, '未登录访问管理接口返回 401')
  const badLogin = await req('POST', '/api/admin/login', { body: { key: 'wrong' } })
  assert(badLogin.status === 401, '错误密钥登录被拒')
  const login = await req('POST', '/api/admin/login', { body: { key: KEY } })
  assert(login.status === 200 && login.json.token, '正确密钥登录成功')
  const token = login.json.token

  /* ---- 存量兼容：归类显示、不丢数据、默认收集信息开 ---- */
  const list0 = await req('GET', '/api/admin/events', { token })
  const byId = Object.fromEntries(list0.json.events.map((e) => [e.id, e]))
  assert(byId['legacy-mixed'].type === 'roll' && byId['legacy-mixed'].legacy === true,
    '存量混合活动归滚动抽奖并保留三玩法（legacy）')
  assert(byId['legacy-scratch'].type === 'scratch' && byId['legacy-scratch'].legacy === true,
    '存量刮卡活动归刮刮乐')
  assert(byId['legacy-wheel'].type === 'wheel' && byId['legacy-wheel'].legacy === true,
    '存量转盘活动归大转盘')
  assert(list0.json.events.every((e) => e.collectInfo === true), '存量活动默认收集信息=开')
  assert(byId['legacy-mixed'].stats.winnerCount === 2
    && byId['legacy-mixed'].stats.participantCount === 1,
  '存量名单/中奖记录不丢')
  const legacyEdit = await req('PUT', '/api/admin/events/legacy-mixed', {
    token, body: { name: '存量混合活动（改名）' },
  })
  assert(legacyEdit.json.event.legacy === true && legacyEdit.json.event.type === 'roll',
    '存量活动普通编辑保留三玩法')
  const legacyConfirm = await req('PUT', '/api/admin/events/legacy-wheel', {
    token, body: { type: 'wheel', confirmType: true },
  })
  assert(legacyConfirm.json.event.legacy === false && legacyConfirm.json.event.type === 'wheel',
    '存量活动改类型确认后收敛为单玩法')
  const exampleHb = list0.json.events.find((e) => e.type === 'hongbao')
  assert(exampleHb && exampleHb.name.includes('示例') && exampleHb.hongbao.state === 'waiting'
    && exampleHb.hongbao.total === 200 && exampleHb.stats.remainingPrize === 200,
  '预置可删示例红包雨活动（待开始、200 个红包）')

  /* ---- 快捷创建三类型 ---- */
  const scratchOn = await createEvent(token, {
    name: '自测刮刮乐-收集', type: 'scratch', collectInfo: true, scratchLimit: 1, scratchWinRate: 100,
  })
  assert(scratchOn.type === 'scratch' && scratchOn.collectInfo === true && scratchOn.legacy === false,
    '刮刮乐类型+收集开')
  const scratchOff = await createEvent(token, {
    name: '自测刮刮乐-免填', type: 'scratch', collectInfo: false, scratchLimit: 1, scratchWinRate: 100,
  })
  assert(scratchOff.type === 'scratch' && scratchOff.collectInfo === false, '刮刮乐类型+收集关')
  const wheelOff = await createEvent(token, {
    name: '自测大转盘-免填', type: 'wheel', collectInfo: false, scratchLimit: 1,
  })
  const wheelOn = await createEvent(token, {
    name: '自测大转盘-收集', type: 'wheel', collectInfo: true, scratchLimit: 1,
  })
  const rollOff = await createEvent(token, {
    name: '自测滚动-免填', type: 'roll', collectInfo: false, allowRepeat: false,
  })
  const rollOn = await createEvent(token, {
    name: '自测滚动-收集', type: 'roll', collectInfo: true, allowRepeat: false,
  })
  assert([wheelOff, wheelOn].every((e) => e.type === 'wheel')
    && [rollOff, rollOn].every((e) => e.type === 'roll'), '大转盘/滚动抽奖类型创建')
  const list1 = await req('GET', '/api/admin/events', { token })
  const countByType = (t) => list1.json.events.filter((e) => e.type === t).length
  assert(countByType('scratch') === 3 && countByType('wheel') === 3 && countByType('roll') === 3
    && countByType('hongbao') === 1,
  `类型筛选数据（刮刮乐${countByType('scratch')}/大转盘${countByType('wheel')}/红包雨${countByType('hongbao')}/滚动${countByType('roll')}，含存量归类与示例）`)

  await addPrize(token, scratchOn.id, { name: '平板电脑', level: '一等奖', quantity: 5 })
  await addPrize(token, scratchOff.id, { name: '平板电脑', level: '一等奖', quantity: 5 })
  await addPrize(token, wheelOff.id, { name: '200元红包', level: '幸运奖', quantity: 5 })
  await addPrize(token, wheelOn.id, { name: '200元红包', level: '幸运奖', quantity: 5 })
  const rollPrize = await addPrize(token, rollOff.id, { name: '纪念品', level: '幸运奖', quantity: 5 })
  await addPrize(token, rollOn.id, { name: '纪念品', level: '幸运奖', quantity: 5 })

  /* ---- 收集开：刮刮乐姓名+手机号、查重限次 ---- */
  const noPhone = await req('POST', `/api/public/events/${scratchOn.token}/scratch/start`, {
    body: { name: '刮卡嘉宾' },
  })
  assert(noPhone.status === 400 && noPhone.json.code === 'PHONE_REQUIRED',
    '收集开刮卡缺手机号被拒')
  const s1 = await req('POST', `/api/public/events/${scratchOn.token}/scratch/start`, {
    body: { name: '刮卡嘉宾', phone: '13900000009' },
  })
  assert(s1.status === 201 && s1.json.ticketId && !('result' in s1.json),
    '收集开刮卡开卡（结果封存不下发）')
  const s1Reveal = await req('POST',
    `/api/public/events/${scratchOn.token}/scratch/${s1.json.ticketId}/reveal`, { body: {} })
  assert(s1Reveal.json.result.win === true && s1Reveal.json.result.name === '刮卡嘉宾',
    '收集开刮卡揭晓中奖带姓名')
  const s1Again = await req('POST', `/api/public/events/${scratchOn.token}/scratch/start`, {
    body: { name: '刮卡嘉宾', phone: '13900000009' },
  })
  assert(s1Again.status === 409 && s1Again.json.code === 'SCRATCH_LIMIT',
    '收集开同手机号第2次刮被拒（查重限次）')
  const s1DupName = await req('POST', `/api/public/events/${scratchOn.token}/scratch/start`, {
    body: { name: '另一人', phone: '13900000009' },
  })
  assert(s1DupName.status === 409, '收集开换姓名同手机号仍被拒（按手机号查重）')

  /* ---- 收集关：刮刮乐免填、设备防重复、匿名编号 ---- */
  const noDevice = await req('POST', `/api/public/events/${scratchOff.token}/scratch/start`, { body: {} })
  assert(noDevice.status === 400 && noDevice.json.code === 'DEVICE_REQUIRED',
    '收集关刮卡缺设备标识被拒')
  const devA = 'device-aaaa-0001'
  const devB = 'device-bbbb-0002'
  const s2 = await req('POST', `/api/public/events/${scratchOff.token}/scratch/start`, {
    body: { deviceId: devA },
  })
  assert(s2.status === 201 && /^匿名·[0-9A-F]{6}$/.test(s2.json.name) && s2.json.deviceCode,
    `收集关免填开卡，匿名编号 ${s2.json.name}`)
  const s2Reveal = await req('POST',
    `/api/public/events/${scratchOff.token}/scratch/${s2.json.ticketId}/reveal`, { body: {} })
  assert(s2Reveal.json.result.win === true
    && s2Reveal.json.winner.deviceCode === s2.json.deviceCode
    && s2Reveal.json.winner.phone === '',
  '收集关中奖记录为匿名+设备编号、无手机号')
  const s2Again = await req('POST', `/api/public/events/${scratchOff.token}/scratch/start`, {
    body: { deviceId: devA },
  })
  assert(s2Again.status === 409 && s2Again.json.code === 'SCRATCH_LIMIT',
    '收集关同设备第2次刮被拒（设备防重复）')
  const s3 = await req('POST', `/api/public/events/${scratchOff.token}/scratch/start`, {
    body: { deviceId: devB },
  })
  assert(s3.status === 201 && s3.json.deviceCode !== s2.json.deviceCode,
    '收集关另一设备可刮且编号不同')

  /* ---- 扫码加入：收集开查重 / 收集关设备防重 ---- */
  const j1 = await req('POST', `/api/public/events/${rollOn.token}/join`, {
    body: { name: '加入嘉宾', phone: '13900000011' },
  })
  assert(j1.status === 201 && j1.json.already === false
    && j1.json.participant.source === 'join', '收集开扫码加入名单')
  const j1Again = await req('POST', `/api/public/events/${rollOn.token}/join`, {
    body: { name: '加入嘉宾', phone: '13900000011' },
  })
  assert(j1Again.status === 200 && j1Again.json.already === true
    && j1Again.json.stats.participantCount === 1, '收集开同手机号重复加入幂等查重')
  const jNoPhone = await req('POST', `/api/public/events/${rollOn.token}/join`, {
    body: { name: '无手机' },
  })
  assert(jNoPhone.status === 400, '收集开加入缺手机号被拒')

  const joinDev = async (deviceId) => req('POST', `/api/public/events/${rollOff.token}/join`, {
    body: { deviceId },
  })
  const jd1 = await joinDev('roll-device-0001')
  assert(jd1.status === 201 && /^匿名·[0-9A-F]{6}$/.test(jd1.json.participant.name)
    && jd1.json.participant.source === 'device', `收集关免填加入：${jd1.json.participant.name}`)
  const jd1Again = await joinDev('roll-device-0001')
  assert(jd1Again.json.already === true && jd1Again.json.stats.participantCount === 1,
    '收集关同设备重复加入防重')
  await joinDev('roll-device-0002')
  await joinDev('roll-device-0003')
  const rollParts = await req('GET', `/api/admin/events/${rollOff.id}/participants`, { token })
  assert(rollParts.json.participants.length === 3
    && rollParts.json.participants.every((p) => !('deviceHash' in p) && p.deviceCode),
  '名单显示匿名设备且不下发设备哈希')

  /* ---- 滚动抽奖：匿名池开抽、中奖者移出奖池 ---- */
  const roll1 = await req('POST', `/api/admin/events/${rollOff.id}/draw/roll`, {
    token, body: { prizeId: rollPrize.id, count: 1 },
  })
  assert(roll1.status === 200 && roll1.json.winners[0].deviceCode
    && /^匿名·/.test(roll1.json.winners[0].name), '滚动抽中匿名编号参与者')
  const roll2 = await req('POST', `/api/public/events/${rollOff.token}/draw/roll`, {
    body: { prizeId: rollPrize.id, count: 1 },
  })
  assert(roll2.json.winners[0].deviceCode !== roll1.json.winners[0].deviceCode,
    '大屏滚动再抽不重复（匿名中奖者移出奖池）')

  /* ---- 大转盘：收集关免填/设备限次，收集开姓名/手机号限次 ---- */
  const wJoin = await req('POST', `/api/public/events/${wheelOff.token}/join`, {
    body: { deviceId: 'wheel-device-001' },
  })
  assert(wJoin.status === 201, '大转盘收集关免填加入')
  const wSelf = await req('POST', `/api/public/events/${wheelOff.token}/draw/wheel`, {
    body: { self: true, deviceId: 'wheel-device-001', participantId: wJoin.json.participant.id },
  })
  assert(wSelf.status === 200 && wSelf.json.winner?.deviceCode === wJoin.json.participant.deviceCode,
    '大转盘手机自助转中奖记匿名编号')
  const wSelfAgain = await req('POST', `/api/public/events/${wheelOff.token}/draw/wheel`, {
    body: { self: true, deviceId: 'wheel-device-001', participantId: wJoin.json.participant.id },
  })
  assert(wSelfAgain.status === 409 && wSelfAgain.json.code === 'WHEEL_LIMIT',
    '大转盘同设备第2次自助转被拒（设备限次）')
  const wOperator = await req('POST', `/api/admin/events/${wheelOff.id}/draw/wheel`, {
    token, body: {},
  })
  assert(wOperator.status === 200 && /^匿名·[0-9A-F]{6}$/.test(wOperator.json.name),
    '大转盘收集关现场留空匿名转')
  const wNoName = await req('POST', `/api/admin/events/${wheelOn.id}/draw/wheel`, {
    token, body: {},
  })
  assert(wNoName.status === 400 && wNoName.json.code === 'NAME_REQUIRED',
    '大转盘收集开现场无姓名被拒')
  const wJoinOn = await req('POST', `/api/public/events/${wheelOn.token}/join`, {
    body: { name: '转盘嘉宾', phone: '13900000012' },
  })
  const wSelfOn = await req('POST', `/api/public/events/${wheelOn.token}/draw/wheel`, {
    body: {
      self: true, participantId: wJoinOn.json.participant.id,
      name: '转盘嘉宾', phone: '13900000012',
    },
  })
  assert(wSelfOn.status === 200 && wSelfOn.json.winner?.phone === '13900000012',
    '大转盘收集开手机自助转记姓名手机号')
  const wSelfOnAgain = await req('POST', `/api/public/events/${wheelOn.token}/draw/wheel`, {
    body: {
      self: true, participantId: wJoinOn.json.participant.id,
      name: '转盘嘉宾', phone: '13900000012',
    },
  })
  assert(wSelfOnAgain.status === 409, '大转盘同手机号第2次自助转被拒')

  /* ---- 大屏/记录兼容两种模式 ---- */
  const screenOff = await req('GET', `/api/public/events/${scratchOff.token}`)
  assert(screenOff.json.event.type === 'scratch' && screenOff.json.event.collectInfo === false
    && screenOff.json.event.winners.every((w) => !('phone' in w))
    && screenOff.json.event.winners.some((w) => /^匿名·/.test(w.name)),
  '大屏数据：类型/收集开关/匿名中奖名/无手机号')
  const winnersOff = await req('GET',
    `/api/admin/events/${scratchOff.id}/winners?q=${s2.json.deviceCode}`, { token })
  assert(winnersOff.json.winners.length === 1
    && winnersOff.json.winners[0].deviceCode === s2.json.deviceCode,
  '中奖记录可按设备编号搜索')
  const csv = await req('GET', `/api/admin/events/${scratchOff.id}/export.csv`, { token })
  assert(csv.status === 200 && csv.text.includes('设备编号') && csv.text.includes(s2.json.deviceCode)
    && csv.text.includes('刮刮乐'), '导出 CSV 含设备编号与玩法名')

  /* ---- 导入名单与存量玩法仍可用 ---- */
  const imported = await req('POST', `/api/admin/events/${rollOn.id}/participants/import`, {
    token,
    body: { text: '姓名,单位,手机号\n张三,市场部,13800000021\n李四,技术部,13800000022\n张三,市场部,13800000021' },
  })
  assert(imported.json.added === 2 && imported.json.skipped === 1, '导入名单去重仍可用')
  const legacyFlip = await req('POST', `/api/public/events/${legacyMixed.token}/scratch/flip`, { body: {} })
  assert(legacyFlip.status === 200 && typeof legacyFlip.json.result.win === 'boolean',
    '存量活动大屏翻卡仍可用')

  /* ---- 红包雨：收集开全流程 ---- */
  const hbOn = await createEvent(token, {
    name: '自测红包雨-收集', type: 'hongbao', collectInfo: true,
    durationSec: 60, total: 10, minYuan: 1, maxYuan: 2, maxPer: 3,
    prizeCount: 1, prizeName: '神秘大奖',
  })
  assert(hbOn.type === 'hongbao' && hbOn.hongbao.state === 'waiting' && hbOn.hongbao.remaining === 10
    && hbOn.stats.prizeTotal === 10, '红包雨快捷创建（时长/总数/金额/上限/大奖）')
  const hbBadCfg = await req('POST', '/api/admin/events', {
    token, body: { name: '金额区间错', type: 'hongbao', minYuan: 5, maxYuan: 1 },
  })
  assert(hbBadCfg.status === 400, '红包雨金额上限小于下限被拒')
  const hbJoin = await req('POST', `/api/public/events/${hbOn.token}/join`, {
    body: { name: '红包嘉宾', phone: '13900000031' },
  })
  assert(hbJoin.status === 201 && hbJoin.json.already === false, '红包雨收集开填姓名手机号加入')
  const hbJoinAgain = await req('POST', `/api/public/events/${hbOn.token}/join`, {
    body: { name: '红包嘉宾', phone: '13900000031' },
  })
  assert(hbJoinAgain.json.already === true && hbJoinAgain.json.stats.participantCount === 1,
    '红包雨收集开同手机号重复加入查重')
  const hbGrabEarly = await req('POST', `/api/public/events/${hbOn.token}/hongbao/grab`, {
    body: { phone: '13900000031', packetUid: 'hb-early' },
  })
  assert(hbGrabEarly.status === 409 && hbGrabEarly.json.code === 'not_started',
    '红包雨未开始抢包被拒')
  const hbStart = await req('POST', `/api/admin/events/${hbOn.id}/hongbao/start`, { token, body: {} })
  assert(hbStart.status === 200 && hbStart.json.hongbao.state === 'running'
    && hbStart.json.hongbao.endsAt > Date.now(), '红包雨控制台开始（倒计时）')
  const hbEditRunning = await req('PUT', `/api/admin/events/${hbOn.id}`, {
    token, body: { total: 99 },
  })
  assert(hbEditRunning.status === 409, '红包雨进行中改红包设置被拒')
  const hbGrab1 = await req('POST', `/api/public/events/${hbOn.token}/hongbao/grab`, {
    body: { phone: '13900000031', packetUid: 'hb-p1' },
  })
  assert(hbGrab1.status === 200 && hbGrab1.json.amount >= 1 && hbGrab1.json.amount <= 2
    && hbGrab1.json.player.count === 1 && hbGrab1.json.remaining === 9,
  `红包雨抢包成功（金额 ${hbGrab1.json.amount}，剩余 ${hbGrab1.json.remaining}）`)
  const hbGrabDup = await req('POST', `/api/public/events/${hbOn.token}/hongbao/grab`, {
    body: { phone: '13900000031', packetUid: 'hb-p1' },
  })
  assert(hbGrabDup.status === 409 && hbGrabDup.json.code === 'duplicate', '同一红包重复抢被拒（同包防重）')
  const hbGrabFast = await req('POST', `/api/public/events/${hbOn.token}/hongbao/grab`, {
    body: { phone: '13900000031', packetUid: 'hb-p2' },
  })
  assert(hbGrabFast.status === 429 && hbGrabFast.json.code === 'too_fast', '200ms 内连抢被限速')
  await new Promise((r) => setTimeout(r, 230))
  const hbGrab2 = await req('POST', `/api/public/events/${hbOn.token}/hongbao/grab`, {
    body: { phone: '13900000031', packetUid: 'hb-p2' },
  })
  assert(hbGrab2.status === 200 && hbGrab2.json.player.count === 2
    && hbGrab2.json.player.rank === 1, '限速后可再抢，累计个数/排名更新')
  const hbMe = await req('POST', `/api/public/events/${hbOn.token}/hongbao/me`, {
    body: { phone: '13900000031' },
  })
  assert(hbMe.json.player.name === '红包嘉宾' && hbMe.json.player.count === 2
    && hbMe.json.state.ranking[0].name === '红包嘉宾'
    && !('phone' in hbMe.json.state.ranking[0]),
  '手机我的战绩+大屏排行榜（不含手机号）')
  const hbState = await req('GET', `/api/public/events/${hbOn.token}/hongbao/state`)
  assert(hbState.json.state.state === 'running' && hbState.json.state.playerCount === 1
    && hbState.json.state.recent.length === 2, '大屏状态：进行中/已加入人数/最近抢到播报')
  const hbAdmin = await req('GET', `/api/admin/events/${hbOn.id}/hongbao`, { token })
  assert(hbAdmin.json.ranking[0].phone === '13900000031' && hbAdmin.json.records.length === 2,
    '管理端排行榜带手机号+抢包明细')
  const hbCsv = await req('GET', `/api/admin/events/${hbOn.id}/export.csv`, { token })
  assert(hbCsv.status === 200 && hbCsv.text.includes('排名') && hbCsv.text.includes('抢红包明细')
    && hbCsv.text.includes('红包嘉宾') && hbCsv.text.includes('13900000031'),
  '红包雨导出 CSV 含排行榜+明细')
  const hbEnd = await req('POST', `/api/admin/events/${hbOn.id}/hongbao/end`, { token, body: {} })
  assert(hbEnd.json.hongbao.state === 'ended', '红包雨控制台提前结束')
  const hbGrabEnded = await req('POST', `/api/public/events/${hbOn.token}/hongbao/grab`, {
    body: { phone: '13900000031', packetUid: 'hb-p3' },
  })
  assert(hbGrabEnded.status === 409 && hbGrabEnded.json.code === 'ended', '结束后抢包被拒')
  const hbReset = await req('POST', `/api/admin/events/${hbOn.id}/hongbao/reset`, { token, body: {} })
  assert(hbReset.json.hongbao.state === 'waiting' && hbReset.json.hongbao.remaining === 10
    && hbReset.json.records.length === 0 && hbReset.json.event.token === hbOn.token,
  '重置保留同一活动/二维码，只清记录恢复红包池')
  const hbParts = await req('GET', `/api/admin/events/${hbOn.id}/participants`, { token })
  assert(hbParts.json.participants.length === 1 && hbParts.json.participants[0].hbCount === 0,
    '重置保留参与名单（不用重新扫码）')

  /* ---- 红包雨：收集关免填 + 每人上限 ---- */
  const hbOff = await createEvent(token, {
    name: '自测红包雨-免填', type: 'hongbao', collectInfo: false,
    durationSec: 60, total: 10, minYuan: 0.5, maxYuan: 1, maxPer: 2, prizeCount: 0,
  })
  const hbOffJoin = await req('POST', `/api/public/events/${hbOff.token}/join`, {
    body: { deviceId: 'hb-device-0001' },
  })
  assert(hbOffJoin.status === 201 && /^匿名·[0-9A-F]{6}$/.test(hbOffJoin.json.participant.name),
    `红包雨收集关免填加入：${hbOffJoin.json.participant.name}`)
  const hbOffJoinAgain = await req('POST', `/api/public/events/${hbOff.token}/join`, {
    body: { deviceId: 'hb-device-0001' },
  })
  assert(hbOffJoinAgain.json.already === true, '红包雨收集关同设备重复加入防重')
  await req('POST', `/api/admin/events/${hbOff.id}/hongbao/start`, { token, body: {} })
  const hbOffGrab = await req('POST', `/api/public/events/${hbOff.token}/hongbao/grab`, {
    body: { deviceId: 'hb-device-0001', packetUid: 'hb-off-1' },
  })
  assert(hbOffGrab.status === 200
    && hbOffGrab.json.player.deviceCode === hbOffJoin.json.participant.deviceCode,
  '红包雨免填抢包记匿名编号')
  await new Promise((r) => setTimeout(r, 230))
  await req('POST', `/api/public/events/${hbOff.token}/hongbao/grab`, {
    body: { deviceId: 'hb-device-0001', packetUid: 'hb-off-2' },
  })
  await new Promise((r) => setTimeout(r, 230))
  const hbOffLimit = await req('POST', `/api/public/events/${hbOff.token}/hongbao/grab`, {
    body: { deviceId: 'hb-device-0001', packetUid: 'hb-off-3' },
  })
  assert(hbOffLimit.status === 409 && hbOffLimit.json.code === 'limit', '红包雨每人上限（抢满被拒）')
  const hbOffNoJoin = await req('POST', `/api/public/events/${hbOff.token}/hongbao/grab`, {
    body: { deviceId: 'hb-device-9999', packetUid: 'hb-off-x' },
  })
  assert(hbOffNoJoin.status === 404 && hbOffNoJoin.json.code === 'NOT_JOINED', '未加入抢包被拒')

  /* ---- 红包雨：并发防超发 + 同包并发只成一个 + 抢完自动结束 ---- */
  const hbRace = await createEvent(token, {
    name: '自测红包雨-并发', type: 'hongbao', collectInfo: false,
    durationSec: 60, total: 30, minYuan: 1, maxYuan: 1, maxPer: 5, prizeCount: 0,
  })
  const raceDevices = Array.from({ length: 50 }, (_, i) => `race-device-${String(i).padStart(3, '0')}`)
  await Promise.all(raceDevices.map((deviceId) =>
    req('POST', `/api/public/events/${hbRace.token}/join`, { body: { deviceId } })))
  await req('POST', `/api/admin/events/${hbRace.id}/hongbao/start`, { token, body: {} })
  const raceResults = await Promise.all(raceDevices.map((deviceId, i) =>
    req('POST', `/api/public/events/${hbRace.token}/hongbao/grab`, {
      body: { deviceId, packetUid: `race-p${i}` },
    })))
  const raceOk = raceResults.filter((r) => r.status === 200)
  assert(raceOk.length === 30, `并发抢包防超发：50 人抢 30 个，成功 ${raceOk.length} 个`)
  const raceAdmin = await req('GET', `/api/admin/events/${hbRace.id}/hongbao`, { token })
  assert(raceAdmin.json.records.length === 30 && raceAdmin.json.hongbao.remaining === 0
    && raceAdmin.json.hongbao.state === 'ended',
  '抢完自动结束，记录数=红包总数不超发')
  const hbSame = await createEvent(token, {
    name: '自测红包雨-同包', type: 'hongbao', collectInfo: false,
    durationSec: 60, total: 10, minYuan: 1, maxYuan: 1, maxPer: 5, prizeCount: 0,
  })
  const sameDevices = Array.from({ length: 10 }, (_, i) => `same-device-${i}`)
  await Promise.all(sameDevices.map((deviceId) =>
    req('POST', `/api/public/events/${hbSame.token}/join`, { body: { deviceId } })))
  await req('POST', `/api/admin/events/${hbSame.id}/hongbao/start`, { token, body: {} })
  const sameResults = await Promise.all(sameDevices.map((deviceId) =>
    req('POST', `/api/public/events/${hbSame.token}/hongbao/grab`, {
      body: { deviceId, packetUid: 'same-packet' },
    })))
  assert(sameResults.filter((r) => r.status === 200).length === 1,
    '同包并发只抢成一个（同包防重）')

  /* ---- 红包雨：到时自动结束 ---- */
  const hbTimer = await createEvent(token, {
    name: '自测红包雨-到时', type: 'hongbao', collectInfo: false,
    durationSec: 5, total: 10, minYuan: 1, maxYuan: 1, maxPer: 5, prizeCount: 0,
  })
  await req('POST', `/api/admin/events/${hbTimer.id}/hongbao/start`, { token, body: {} })
  await new Promise((r) => setTimeout(r, 5300))
  const hbTimerState = await req('GET', `/api/public/events/${hbTimer.token}/hongbao/state`)
  assert(hbTimerState.json.state.state === 'ended' && hbTimerState.json.state.remaining === 10,
    '红包雨到时自动结束')

  /* ---- 静态资源 + 红包雨入口 + 短链 ---- */
  const index = await req('GET', '/')
  assert(index.status === 200 && index.text.includes('<div id="app">'), '首页 index.html 200')
  const jsPath = index.text.match(/assets\/[^"']+\.js/)?.[0]
  const cssPath = index.text.match(/assets\/[^"']+\.css/)?.[0]
  assert(jsPath && cssPath, '首页引用 JS/CSS 资源')
  const js = await req('GET', `/${jsPath}`)
  const css = await req('GET', `/${cssPath}`)
  assert(js.status === 200 && js.text.length > 10000, `JS 资源 200（${jsPath}）`)
  assert(css.status === 200 && css.text.length > 10000, `CSS 资源 200（${cssPath}）`)
  assert(!js.text.includes(KEY), '前端包不含密钥')
  assert(js.text.includes('红包雨') && js.text.includes('开始红包雨') && js.text.includes('红包设置')
    && js.text.includes('#/hongbao/') && !js.text.includes('../hongbao/'),
  '前端红包雨原生并入（类型页/控制台/红包设置/手机抢包路由，无外跳）')
  assert(js.text.includes('快捷创建') && js.text.includes('是否收集信息'),
    '前端含快捷创建与收集信息开关')
  const shortJoin = await req('GET', `/join/${rollOff.token}`)
  assert(shortJoin.status === 302 && shortJoin.headers.get('location')?.includes('#/join/'),
    '加入页短链 302 到 hash 路由')
  const shortScreen = await req('GET', `/screen/${rollOff.token}`)
  assert(shortScreen.status === 302, '大屏短链 302')
  const shortHongbao = await req('GET', `/hongbao/${hbOn.token}`)
  assert(shortHongbao.status === 302
    && shortHongbao.headers.get('location')?.includes('#/hongbao/'),
  '红包雨手机页短链 302 到 hash 路由')

  /* ---- 清空重抽重置限次 ---- */
  const cleared = await req('DELETE', `/api/admin/events/${scratchOff.id}/winners`, { token })
  assert(cleared.status === 200 && cleared.json.stats.winnerCount === 0, '清空重抽')
  const sAfterClear = await req('POST', `/api/public/events/${scratchOff.token}/scratch/start`, {
    body: { deviceId: devA },
  })
  assert(sAfterClear.status === 201, '清空后同设备可再刮（限次重置）')

  /* ---- 示例可删、重启不复活，数据持久 ---- */
  const delExample = await req('DELETE', `/api/admin/events/${exampleHb.id}`, { token })
  assert(delExample.status === 200, '示例红包雨活动可删除')
  server.kill('SIGTERM')
  await new Promise((r) => setTimeout(r, 600))
  const server2 = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', ACCESS_KEY: KEY, DATA_FILE: dataFile },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  try {
    await waitHealth()
    const login2 = await req('POST', '/api/admin/login', { body: { key: KEY } })
    const list2 = await req('GET', '/api/admin/events', { token: login2.json.token })
    assert(!list2.json.events.some((e) => e.id === exampleHb.id),
      '删除示例后重启不复活')
    assert(list2.json.events.some((e) => e.id === hbOn.id && e.type === 'hongbao')
      && list2.json.events.some((e) => e.id === 'legacy-mixed'),
    '重启后红包雨与存量活动数据持久')
  } finally {
    server2.kill('SIGTERM')
  }

  console.log(`[smoke] 全部通过：${passed} 项断言`)
} catch (err) {
  console.error(`[smoke] 失败：${err.message}`)
  console.error(serverLog)
  process.exitCode = 1
} finally {
  server.kill('SIGTERM')
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
