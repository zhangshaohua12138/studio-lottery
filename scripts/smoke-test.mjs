#!/usr/bin/env node
/* 本地自测：起临时服务（临时数据文件+测试端口），跑通核心流程后退出。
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
const dataFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lottery-smoke-')), 'db.json')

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

try {
  console.log('[smoke] 现场抽奖自测')
  const health = await waitHealth()
  assert(health.json.service === 'studio-lottery', 'health 接口')

  const unauth = await req('GET', '/api/admin/events')
  assert(unauth.status === 401, '未登录访问管理接口返回 401')

  const badLogin = await req('POST', '/api/admin/login', { body: { key: 'wrong' } })
  assert(badLogin.status === 401, '错误密钥登录被拒')
  const login = await req('POST', '/api/admin/login', { body: { key: KEY } })
  assert(login.status === 200 && login.json.token, '正确密钥登录成功')
  const token = login.json.token

  const created = await req('POST', '/api/admin/events', {
    token,
    body: { name: '自测年会抽奖', scratchLimit: 1, scratchWinRate: 100, allowRepeat: false },
  })
  assert(created.status === 201, '建抽奖活动')
  const ev = created.json.event
  assert(ev.token && ev.token.length >= 20, '活动带不可猜 token（大屏/刮卡链接）')

  const roster = [
    '姓名,单位,手机号',
    '张三,市场部,13800000001',
    '李四,技术部,13800000002',
    '王五,运营部,13800000003',
    '赵六,财务部,13800000004',
    '钱七,行政部,13800000005',
    '孙八,产品部,13800000006',
    '张三,市场部,13800000001', // 重复行应跳过
  ].join('\n')
  const imported = await req('POST', `/api/admin/events/${ev.id}/participants/import`, {
    token, body: { text: roster },
  })
  assert(imported.json.added === 6 && imported.json.skipped === 1,
    `导入名单去重（新增 ${imported.json.added}，跳过 ${imported.json.skipped}）`)

  const prize1 = await req('POST', `/api/admin/events/${ev.id}/prizes`, {
    token, body: { name: '平板电脑', level: '一等奖', quantity: 1 },
  })
  const prize2 = await req('POST', `/api/admin/events/${ev.id}/prizes`, {
    token, body: { name: '200元红包', level: '二等奖', quantity: 5 },
  })
  const thanks = await req('POST', `/api/admin/events/${ev.id}/prizes`, {
    token, body: { name: '谢谢参与', kind: 'thanks', quantity: 1, weight: 5 },
  })
  assert(prize1.status === 201 && prize2.status === 201 && thanks.status === 201, '奖品设置（一/二等奖+谢谢参与）')
  assert(prize2.json.prize.weight === 5, '转盘权重默认等于数量')

  // 玩法一：摇号滚动，一次抽 2 人
  const roll = await req('POST', `/api/admin/events/${ev.id}/draw/roll`, {
    token, body: { prizeId: prize2.json.prize.id, count: 2 },
  })
  assert(roll.status === 200 && roll.json.winners.length === 2, '摇号一次抽 2 人')
  assert(roll.json.winners[0].participantId !== roll.json.winners[1].participantId, '同批中奖者不重复')
  assert(roll.json.poolRemaining === 4, '中奖者自动移出奖池（剩 4 人）')

  // 玩法二：幸运大转盘（服务端按权重判定）
  const wheel = await req('POST', `/api/admin/events/${ev.id}/draw/wheel`, {
    token, body: { name: '转盘嘉宾' },
  })
  assert(wheel.status === 200 && wheel.json.prize?.id, `转盘判定结果：${wheel.json.prize.level || ''} ${wheel.json.prize.name}`)

  // 玩法三：刮刮卡（预判定封存 → 揭晓；中奖率 100% 应中奖）
  const scratchStart = await req('POST', `/api/public/events/${ev.token}/scratch/start`, {
    body: { name: '刮卡嘉宾', phone: '13900000009' },
  })
  assert(scratchStart.status === 201 && scratchStart.json.ticketId, '刮卡开卡（结果封存不下发）')
  assert(!('prizeId' in scratchStart.json) && !('result' in scratchStart.json), '开卡响应不泄露预判定结果')
  const reveal = await req('POST',
    `/api/public/events/${ev.token}/scratch/${scratchStart.json.ticketId}/reveal`, { body: {} })
  assert(reveal.status === 200 && reveal.json.result.win === true,
    `刮卡揭晓中奖：${reveal.json.result.level} ${reveal.json.result.prizeName}`)
  const revealAgain = await req('POST',
    `/api/public/events/${ev.token}/scratch/${scratchStart.json.ticketId}/reveal`, { body: {} })
  assert(revealAgain.json.alreadyRevealed === true, '重复揭晓幂等，不重复记奖')
  const overLimit = await req('POST', `/api/public/events/${ev.token}/scratch/start`, {
    body: { name: '刮卡嘉宾', phone: '13900000009' },
  })
  assert(overLimit.status === 409 && overLimit.json.code === 'SCRATCH_LIMIT', '每人限刮次数生效（第 2 次被拒）')

  // 大屏翻卡
  const flip = await req('POST', `/api/public/events/${ev.token}/scratch/flip`, { body: {} })
  assert(flip.status === 200 && typeof flip.json.result.win === 'boolean', '大屏点击翻卡')

  // 大屏公开数据（无手机号）
  const screen = await req('GET', `/api/public/events/${ev.token}`)
  assert(screen.status === 200 && screen.json.event.participants.length === 6, '大屏页数据（名单供滚动）')
  assert(screen.json.event.winners.every((w) => !('phone' in w)), '大屏中奖名单不含手机号')
  assert(screen.json.event.winners.length >= 4, `大屏中奖名单 ${screen.json.event.winners.length} 人`)

  // 大屏摇号（token 免登录）
  const screenRoll = await req('POST', `/api/public/events/${ev.token}/draw/roll`, {
    body: { prizeId: prize2.json.prize.id, count: 1 },
  })
  assert(screenRoll.status === 200 && screenRoll.json.winners.length === 1, '大屏页摇号抽奖')

  // 中奖记录 + 按奖项统计
  const winners = await req('GET', `/api/admin/events/${ev.id}/winners`, { token })
  assert(winners.json.winners.length >= 5, `中奖记录列表 ${winners.json.winners.length} 条`)
  const p2stat = winners.json.prizes.find((p) => p.id === prize2.json.prize.id)
  assert(p2stat.won >= 3 && p2stat.remaining === p2stat.quantity - p2stat.won,
    `按奖项统计（二等奖已抽 ${p2stat.won}，剩 ${p2stat.remaining}）`)

  // 导出 CSV
  const csv = await req('GET', `/api/admin/events/${ev.id}/export.csv`, { token })
  assert(csv.status === 200 && csv.text.includes('姓名') && csv.text.includes('刮卡嘉宾'),
    '导出中奖记录 CSV')

  // 静态资源：首页 + JS/CSS 200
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

  // 短链跳转
  const short = await req('GET', `/screen/${ev.token}`)
  assert(short.status === 302 && short.headers.get('location')?.includes('#/screen/'),
    '大屏短链 302 到 hash 路由')

  // 清空重抽
  const cleared = await req('DELETE', `/api/admin/events/${ev.id}/winners`, { token })
  assert(cleared.status === 200 && cleared.json.stats.winnerCount === 0, '清空重抽（记录与名额重置）')
  const scratchAfterClear = await req('POST', `/api/public/events/${ev.token}/scratch/start`, {
    body: { name: '刮卡嘉宾', phone: '13900000009' },
  })
  assert(scratchAfterClear.status === 201, '清空后刮卡次数重置，可再刮')

  console.log(`[smoke] 全部通过：${passed} 项断言`)
} catch (err) {
  console.error(`[smoke] 失败：${err.message}`)
  console.error(serverLog)
  process.exitCode = 1
} finally {
  server.kill('SIGTERM')
  fs.rmSync(path.dirname(dataFile), { recursive: true, force: true })
}
