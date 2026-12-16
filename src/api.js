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

  drawRoll: (id, payload) => request(`${ev(id)}/draw/roll`, { method: 'POST', body: payload }),
  drawWheel: (id, payload) => request(`${ev(id)}/draw/wheel`, { method: 'POST', body: payload }),
  scratchFlip: (id) => request(`${ev(id)}/scratch/flip`, { method: 'POST', body: {} }),

  /* 公开（大屏 / 手机刮卡，token 免登录） */
  publicEvent: (token) => request(pub(token), { auth: false }),
  publicRoll: (token, payload) =>
    request(`${pub(token)}/draw/roll`, { method: 'POST', body: payload, auth: false }),
  publicWheel: (token, payload) =>
    request(`${pub(token)}/draw/wheel`, { method: 'POST', body: payload, auth: false }),
  publicScratchFlip: (token) =>
    request(`${pub(token)}/scratch/flip`, { method: 'POST', body: {}, auth: false }),
  scratchStart: (token, payload) =>
    request(`${pub(token)}/scratch/start`, { method: 'POST', body: payload, auth: false }),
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

export const MODE_LABEL = { roll: '摇号滚动', wheel: '幸运大转盘', scratch: '刮刮卡' }

export function fmtDateTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
