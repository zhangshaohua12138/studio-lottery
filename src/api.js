/* 接口封装：全部走相对路径，部署在任意子路径（如 /lottery/）下都能用。
   密钥只在登录时发给服务端校验，前端不保存密钥、包里也没有密钥；
   本地只存服务端签发的会话令牌。抽奖结果全部由服务端判定。 */

const TOKEN_KEY = 'studio-lottery-session'

export function getToken() {
  try { return localStorage.getItem(TOKEN_KEY) || '' } catch { return '' }
}
export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch { /* 隐私模式等场景下忽略 */ }
}

function apiUrl(path) {
  return new URL(`api/${path.replace(/^\/+/, '')}`, window.location.href).toString()
}

export function appBaseUrl() {
  const url = new URL(window.location.href)
  url.hash = ''
  url.search = ''
  url.pathname = url.pathname.replace(/index\.html$/, '')
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.toString()
}
export function screenUrl(token) {
  return `${appBaseUrl()}#/screen/${token}`
}
export function scratchUrl(token) {
  return `${appBaseUrl()}#/scratch/${token}`
}
export function joinUrl(token) {
  return `${appBaseUrl()}#/join/${token}`
}
/** 红包雨手机抢包页（与刮卡/加入同级，token 免登录） */
export function hongbaoUrl(token) {
  return `${appBaseUrl()}#/hongbao/${token}`
}

/* 设备标识：收集信息关时免填参与，localStorage 存随机设备ID，
   服务端只存哈希防重复/限次，记录显示「匿名·设备编号」。 */
const DEVICE_KEY = 'studio-lottery-device-id'
export function getDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY) || ''
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(id)) {
      id = window.crypto?.randomUUID
        ? window.crypto.randomUUID()
        : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`
      localStorage.setItem(DEVICE_KEY, id)
    }
    return id
  } catch {
    return ''
  }
}

export class ApiError extends Error {
  constructor(status, data) {
    super(data?.message || `请求失败（${status}）`)
    this.status = status
    this.code = data?.code || ''
    this.data = data || {}
  }
}

async function request(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth && getToken()) headers.Authorization = `Bearer ${getToken()}`
  let res
  try {
    res = await fetch(apiUrl(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, { message: '网络连接失败，请检查网络后重试。' })
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    if (res.status === 401 && auth) setToken('')
    throw new ApiError(res.status, data)
  }
  return data
}

const ev = (id) => `admin/events/${encodeURIComponent(id)}`
const pub = (token) => `public/events/${encodeURIComponent(token)}`

export const api = {
  login: (key) => request('admin/login', { method: 'POST', body: { key }, auth: false }),
  logout: () => request('admin/logout', { method: 'POST', body: {} }),
  me: () => request('admin/me'),
  listEvents: () => request('admin/events'),
  createEvent: (payload) => request('admin/events', { method: 'POST', body: payload }),
  getEvent: (id) => request(ev(id)),
  updateEvent: (id, payload) => request(ev(id), { method: 'PUT', body: payload }),
  deleteEvent: (id) => request(ev(id), { method: 'DELETE' }),
  regenerateToken: (id) => request(`${ev(id)}/regenerate-token`, { method: 'POST', body: {} }),

  listParticipants: (id) => request(`${ev(id)}/participants`),
  importParticipants: (id, text) =>
    request(`${ev(id)}/participants/import`, { method: 'POST', body: { text } }),
  deleteParticipant: (id, pid) =>
    request(`${ev(id)}/participants/${encodeURIComponent(pid)}`, { method: 'DELETE' }),
  clearParticipants: (id) => request(`${ev(id)}/participants`, { method: 'DELETE' }),

  listPrizes: (id) => request(`${ev(id)}/prizes`),
  createPrize: (id, payload) => request(`${ev(id)}/prizes`, { method: 'POST', body: payload }),
  updatePrize: (id, pid, payload) =>
    request(`${ev(id)}/prizes/${encodeURIComponent(pid)}`, { method: 'PUT', body: payload }),
  deletePrize: (id, pid) =>
    request(`${ev(id)}/prizes/${encodeURIComponent(pid)}`, { method: 'DELETE' }),

  listWinners: (id, { q = '', prizeId = '', mode = '' } = {}) => {
    const qs = new URLSearchParams()
    if (q) qs.set('q', q)
    if (prizeId) qs.set('prizeId', prizeId)
    if (mode) qs.set('mode', mode)
    const s = qs.toString()
    return request(`${ev(id)}/winners${s ? `?${s}` : ''}`)
  },
  deleteWinner: (id, wid) =>
    request(`${ev(id)}/winners/${encodeURIComponent(wid)}`, { method: 'DELETE' }),
  clearWinners: (id) => request(`${ev(id)}/winners`, { method: 'DELETE' }),

  /* 红包雨控制台（管理端） */
  hongbaoAdmin: (id) => request(`${ev(id)}/hongbao`),
  hongbaoStart: (id) => request(`${ev(id)}/hongbao/start`, { method: 'POST', body: {} }),
  hongbaoEnd: (id) => request(`${ev(id)}/hongbao/end`, { method: 'POST', body: {} }),
  hongbaoReset: (id) => request(`${ev(id)}/hongbao/reset`, { method: 'POST', body: {} }),

  drawRoll: (id, payload) => request(`${ev(id)}/draw/roll`, { method: 'POST', body: payload }),
  drawWheel: (id, payload) => request(`${ev(id)}/draw/wheel`, { method: 'POST', body: payload }),
  scratchFlip: (id) => request(`${ev(id)}/scratch/flip`, { method: 'POST', body: {} }),

  /* 礼花炮（管理端） */
  drawConfetti: (id, payload) => request(`${ev(id)}/draw/confetti`, { method: 'POST', body: payload }),
  confettiAddPrize: (id, prizeId) =>
    request(`${ev(id)}/confetti/prize-add`, { method: 'POST', body: { prizeId } }),
  confettiReturn: (id, winnerId) =>
    request(`${ev(id)}/confetti/winners/${encodeURIComponent(winnerId)}/return`, { method: 'POST', body: {} }),
  confettiAbsent: (id, winnerId) =>
    request(`${ev(id)}/confetti/winners/${encodeURIComponent(winnerId)}/absent`, { method: 'POST', body: {} }),

  /* 公开（大屏 / 手机刮卡 / 扫码加入，token 免登录） */
  publicEvent: (token) => request(pub(token), { auth: false }),
  publicJoin: (token, payload) =>
    request(`${pub(token)}/join`, { method: 'POST', body: payload, auth: false }),
  publicRoll: (token, payload) =>
    request(`${pub(token)}/draw/roll`, { method: 'POST', body: payload, auth: false }),
  publicWheel: (token, payload) =>
    request(`${pub(token)}/draw/wheel`, { method: 'POST', body: payload, auth: false }),
  /* 礼花炮公开（大屏 token 免登录，服务端判定） */
  publicConfettiDraw: (token, payload) =>
    request(`${pub(token)}/draw/confetti`, { method: 'POST', body: payload, auth: false }),
  publicConfettiAddPrize: (token, prizeId) =>
    request(`${pub(token)}/confetti/prize-add`, { method: 'POST', body: { prizeId }, auth: false }),
  publicConfettiReturn: (token, winnerId) =>
    request(`${pub(token)}/confetti/winners/${encodeURIComponent(winnerId)}/return`, { method: 'POST', body: {}, auth: false }),
  publicConfettiAbsent: (token, winnerId) =>
    request(`${pub(token)}/confetti/winners/${encodeURIComponent(winnerId)}/absent`, { method: 'POST', body: {}, auth: false }),
  publicScratchFlip: (token) =>
    request(`${pub(token)}/scratch/flip`, { method: 'POST', body: {}, auth: false }),
  scratchStart: (token, payload) =>
    request(`${pub(token)}/scratch/start`, { method: 'POST', body: payload, auth: false }),
  /* 红包雨公开（大屏状态 / 手机战绩 / 抢红包，服务端判定） */
  publicHongbaoState: (token) => request(`${pub(token)}/hongbao/state`, { auth: false }),
  publicHongbaoMe: (token, payload) =>
    request(`${pub(token)}/hongbao/me`, { method: 'POST', body: payload, auth: false }),
  publicHongbaoGrab: (token, payload) =>
    request(`${pub(token)}/hongbao/grab`, { method: 'POST', body: payload, auth: false }),
  scratchReveal: (token, ticketId) =>
    request(`${pub(token)}/scratch/${encodeURIComponent(ticketId)}/reveal`, {
      method: 'POST', body: {}, auth: false,
    }),

  async exportCsv(id) {
    const res = await fetch(apiUrl(`${ev(id)}/export.csv`), {
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new ApiError(res.status, data)
    }
    const blob = await res.blob()
    const m = (res.headers.get('Content-Disposition') || '').match(/filename\*=UTF-8''([^;]+)/)
    const filename = m ? decodeURIComponent(m[1]) : '中奖记录.csv'
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },
}

export const MODE_LABEL = { roll: '滚动抽奖', wheel: '大转盘', scratch: '刮刮乐', hongbao: '红包雨', confetti: '礼花炮' }
/** 活动类型（左菜单/快捷创建顺序：刮刮乐、大转盘、红包雨、滚动抽奖、礼花炮） */
export const TYPE_LABEL = { scratch: '刮刮乐', wheel: '大转盘', hongbao: '红包雨', roll: '滚动抽奖', confetti: '礼花炮' }
export const EVENT_TYPES = ['scratch', 'wheel', 'hongbao', 'roll', 'confetti']
export const CONFETTI_STATUS_LABEL = { active: '有效', returned: '已退回（作废）', absent: '缺席弃权' }
export const HONGBAO_STATE_LABEL = { waiting: '待开始', running: '进行中', ended: '已结束' }
export function fmtMoney(v, unit = '元') {
  const n = Number(v || 0)
  return unit === '积分' ? `${Math.round(n)} 积分` : `¥${n.toFixed(2)}`
}

export function fmtDateTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
