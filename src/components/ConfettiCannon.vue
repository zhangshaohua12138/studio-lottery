<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api } from '../api.js'
import Cannon3D from './Cannon3D.vue'

function detectWebGL() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  try {
    if (new URLSearchParams(window.location.search).get('webgl') === '0') return false
    const c = document.createElement('canvas')
    return Boolean(c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'))
  } catch (e) {
    return false
  }
}

/* 礼花炮大屏玩法：服务端先定人中奖并落记录，再播开炮动画定格到大卡；
   动画期间冻结名单与滚轮集合。临时加奖 / 退回奖池 / 缺席弃权全部走服务端。 */
const props = defineProps({
  token: { type: String, required: true },
  embedded: { type: Boolean, default: false },
})

const root = ref(null)
const event = ref(null)
const error = ref('')
const message = ref('')
const selectedPrizeId = ref('')
const phase = ref('idle') // idle | suck | roll | burst | reveal
const resultCard = ref(null)
const popName = ref('')
const rollerName = ref('待开炮')
const filmRows = ref(['—', '—', '—'])
const hotId = ref('')
const frozen = ref([])
const pieces = ref([])
const flying = ref([])
const settling = ref(false)
const addingPrizeId = ref('')
const justWonId = ref('')
const landing = ref(null)
const remainFlash = ref(0)
const toast = ref(null)
const soundOn = ref(true)
const isFullscreen = ref(false)
const closed = computed(() => !event.value || event.value.status !== 'open')
const SUCK_MS = 1200
const ROLL_MS = 3800
const BURST_MS = 1200
const POST_MS = 600
let rollerTimer = null
let pollTimer = null
let timers = []

const prizes = computed(() => (event.value?.prizes || []).filter((p) => p.kind !== 'thanks'))
const participants = computed(() => event.value?.participants || [])
const confettiWinners = computed(() => (event.value?.winners || []).filter((w) => w.mode === 'confetti'))
const activeWinnerIds = computed(() => new Set(confettiWinners.value
  .filter((w) => (w.status || 'active') === 'active')
  .map((w) => w.participantId).filter(Boolean)))
const absentIds = computed(() => new Set(confettiWinners.value
  .filter((w) => w.status === 'absent')
  .map((w) => w.participantId).filter(Boolean)))
const poolParticipants = computed(() => participants.value.filter((p) =>
  !absentIds.value.has(p.id) && (event.value?.allowRepeat || !activeWinnerIds.value.has(p.id))))
const slotOrder = ref([])
const drawnId = ref('')
let pendingShuffle = true
/* 已中奖/缺席弃权的人按抽中/弃权先后沉底；刚抽中、落位中的人也先沉底 */
const sunkIds = computed(() => {
  const ids = []
  const push = (id) => { if (id && !ids.includes(id)) ids.push(id) }
  const list = [...confettiWinners.value].reverse()
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
  for (const w of list) {
    const st = w.status || 'active'
    if (st === 'active' || st === 'absent') push(w.participantId)
  }
  push(drawnId.value)
  return ids
})
const wallParticipants = computed(() => {
  const list = participants.value
  if (!list.length) return []
  const byId = new Map(list.map((p) => [p.id, p]))
  const order = slotOrder.value.length ? slotOrder.value.filter((id) => byId.has(id)) : list.map((p) => p.id)
  const seen = new Set(order)
  for (const p of list) if (!seen.has(p.id)) order.push(p.id)
  return order.map((id, i) => {
    const p = byId.get(id)
    return {
      ...p,
      idx: i,
      state: absentIds.value.has(p.id) ? 'absent' : activeWinnerIds.value.has(p.id) ? 'won' : 'pool',
    }
  })
})
/* 姓名墙排序：可抽姓名随机打乱排在前，已中/弃权按抽中/弃权先后沉底到最后 */
function reshuffleWall() {
  const ids = participants.value.map((p) => p.id)
  if (!ids.length) return
  const sunk = sunkIds.value.filter((id) => ids.includes(id))
  const sunkSet = new Set(sunk)
  const pool = ids.filter((id) => !sunkSet.has(id))
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const tmp = pool[i]
    pool[i] = pool[j]
    pool[j] = tmp
  }
  const prev = slotOrder.value.filter((id) => !sunkSet.has(id))
  if (pool.length > 1 && prev.length === pool.length && pool.every((id, i) => id === prev[i])) pool.push(pool.shift())
  slotOrder.value = [...pool, ...sunk]
}
const selectedPrize = computed(() => prizes.value.find((p) => p.id === selectedPrizeId.value) || null)
const animating = computed(() => phase.value !== 'idle')
const pinkMode = computed(() => Boolean(resultCard.value) || phase.value === 'burst' || phase.value === 'reveal')
const use3d = ref(detectWebGL())
const pendingWinner = ref('')
const drumNames = computed(() => {
  const hold = (animating.value || Boolean(resultCard.value)) && frozen.value.length
  const arr = hold ? frozen.value : poolParticipants.value
  return arr.map((p) => p.name)
})
const hidePool = computed(() => phase.value !== 'idle' || Boolean(resultCard.value))
const CAPSULE_TONES = ['pink', 'yellow', 'teal', 'orange']
const capsuleTone = (idx) => CAPSULE_TONES[idx % CAPSULE_TONES.length]

function ensureSelectedPrize() {
  const list = prizes.value
  if (!list.length) { selectedPrizeId.value = ''; return }
  const cur = list.find((p) => p.id === selectedPrizeId.value)
  if (cur && cur.remaining > 0) return
  const first = list.find((p) => p.remaining > 0) || list[0]
  selectedPrizeId.value = first.id
}
function setFilmDefault() {
  const arr = poolParticipants.value
  if (!arr.length) { filmRows.value = ['—', '—', '—']; return }
  const names = arr.map((p) => p.name)
  const pick = (i) => names[((i % names.length) + names.length) % names.length]
  filmRows.value = [pick(1), pick(0), pick(2)]
}

async function load() {
  try {
    const data = await api.publicEvent(props.token)
    event.value = data.event
    if (drawnId.value && activeWinnerIds.value.has(drawnId.value)) drawnId.value = ''
    ensureSelectedPrize()
    if (pendingShuffle && !animating.value && !resultCard.value) {
      reshuffleWall()
      pendingShuffle = false
    }
    if (phase.value === 'idle' && !resultCard.value) setFilmDefault()
    if (error.value) error.value = ''
  } catch (e) {
    error.value = e.message
  }
}
function refreshQuiet() { if (!animating.value) load() }

onMounted(() => {
  load()
  pollTimer = setInterval(() => { if (!animating.value) load() }, 5000)
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('fullscreenchange', onFullscreenChange)
})
onBeforeUnmount(() => {
  clearInterval(pollTimer)
  if (rollerTimer) clearInterval(rollerTimer)
  timers.forEach((t) => clearTimeout(t))
  timers = []
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('fullscreenchange', onFullscreenChange)
})

function after(ms, fn) {
  const t = setTimeout(fn, ms)
  timers.push(t)
}

/* ---------- 音效（WebAudio 合成，不引外部音频） ---------- */
let audioCtx = null
function ac() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    audioCtx = new AC()
  }
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {})
  return audioCtx
}
function playWhoosh() {
  if (!soundOn.value) return
  const c = ac(); if (!c) return
  const t = c.currentTime
  const len = Math.floor(c.sampleRate * 0.55)
  const buf = c.createBuffer(1, len, c.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(i / len, 1.5)
  const src = c.createBufferSource(); src.buffer = buf
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(500, t)
  f.frequency.exponentialRampToValueAtTime(2200, t + 0.5)
  const g = c.createGain(); g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.18)
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.55)
  src.connect(f).connect(g).connect(c.destination)
  src.start(t)
}
function playBoom() {
  if (!soundOn.value) return
  const c = ac(); if (!c) return
  const t = c.currentTime
  const osc = c.createOscillator(); const g = c.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(140, t)
  osc.frequency.exponentialRampToValueAtTime(38, t + 0.5)
  g.gain.setValueAtTime(0.55, t)
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.65)
  osc.connect(g).connect(c.destination)
  osc.start(t); osc.stop(t + 0.7)
  const len = Math.floor(c.sampleRate * 0.4)
  const buf = c.createBuffer(1, len, c.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2)
  const src = c.createBufferSource(); src.buffer = buf
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 800
  const ng = c.createGain(); ng.gain.value = 0.4
  src.connect(f).connect(ng).connect(c.destination)
  src.start(t)
}
function playCheer() {
  if (!soundOn.value) return
  const c = ac(); if (!c) return
  const t = c.currentTime
  const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5]
  notes.forEach((fq, i) => {
    const osc = c.createOscillator(); const g = c.createGain()
    osc.type = 'triangle'; osc.frequency.value = fq
    const st = t + i * 0.09
    g.gain.setValueAtTime(0.0001, st)
    g.gain.exponentialRampToValueAtTime(0.16, st + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, st + 0.22)
    osc.connect(g).connect(c.destination)
    osc.start(st); osc.stop(st + 0.25)
  })
}
function toggleSound() {
  soundOn.value = !soundOn.value
  if (soundOn.value) playCheer()
}

/* ---------- 全屏 / 空格开炮 ---------- */
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.()
  else root.value?.requestFullscreen?.().catch(() => {})
}
function onFullscreenChange() { isFullscreen.value = Boolean(document.fullscreenElement) }
function onKeydown(e) {
  if (e.code !== 'Space') return
  const tag = (e.target?.tagName || '').toLowerCase()
  if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return
  e.preventDefault()
  fire()
}

/* ---------- 开炮：先问服务端，再播动画 ---------- */
function applyPrizes(list) {
  if (!event.value || !Array.isArray(list)) return
  event.value.prizes = list
}
function startRoller() {
  if (rollerTimer) clearInterval(rollerTimer)
  rollerTimer = setInterval(() => {
    const arr = frozen.value
    if (!arr.length) return
    const p = arr[Math.floor(Math.random() * arr.length)]
    rollerName.value = p.name
    hotId.value = p.id
    const n = arr.length
    filmRows.value = [
      arr[Math.floor(Math.random() * n)].name,
      p.name,
      arr[Math.floor(Math.random() * n)].name,
    ]
  }, 70)
}
function stopRoller() {
  if (rollerTimer) { clearInterval(rollerTimer); rollerTimer = null }
  hotId.value = ''
}
function burstConfetti() {
  const colors = ['#ff5c9a', '#ffd166', '#50d6c2', '#ff9f43', '#9b7bff', '#4cc9f0', '#ffffff', '#ff8fb8']
  const arr = []
  for (let i = 0; i < 210; i++) {
    arr.push({
      id: `${Date.now()}-${i}`,
      x: `${Math.round(28 + Math.random() * 64)}vw`,
      dx: `${Math.round((Math.random() - 0.5) * 940)}px`,
      dy: `${Math.round(-(110 + Math.random() * 640))}px`,
      rot: `${Math.round((Math.random() - 0.5) * 1260)}deg`,
      color: colors[i % colors.length],
      delay: `${(Math.random() * 0.22).toFixed(2)}s`,
      w: `${Math.round(7 + Math.random() * 11)}px`,
      h: `${Math.round(8 + Math.random() * 15)}px`,
      shape: i % 4 === 0 ? 'triangle' : i % 4 === 1 ? 'round' : 'rect',
    })
  }
  pieces.value = arr
  setTimeout(() => { pieces.value = [] }, 2400)
}
function makeFlying() {
  const arr = frozen.value.length ? frozen.value : poolParticipants.value
  const names = arr.length ? arr.map((p) => p.name) : ['姓名']
  const rootEl = root.value
  const wrap = rootEl?.querySelector('.machine-wrap')?.getBoundingClientRect()
  const cells = []
  rootEl?.querySelectorAll('.wall-cell').forEach((el) => {
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.bottom < 0 || r.top > window.innerHeight) return
    const chip = el.querySelector('.name-chip')
    const label = chip?.firstChild?.textContent?.trim() || ''
    if (label) cells.push({ x: r.left + r.width / 2, y: r.top + r.height / 2, name: label })
  })
  const wrapLeft = wrap?.left || 0
  const wrapTop = wrap?.top || 0
  const ex = `${Math.round((wrap?.width || 0) * 0.052)}px`
  const ey = `${Math.round((wrap?.height || 0) * 0.42)}px`
  flying.value = Array.from({ length: 9 }, (_, i) => {
    const from = cells.length ? cells[Math.floor(Math.random() * cells.length)] : null
    return {
      id: `${Date.now()}-${i}`,
      name: from ? from.name : names[Math.floor(Math.random() * names.length)],
      tone: CAPSULE_TONES[i % CAPSULE_TONES.length],
      delay: `${(i * 0.055).toFixed(2)}s`,
      sx: `${Math.round((from ? from.x : wrapLeft) - wrapLeft)}px`,
      sy: `${Math.round((from ? from.y : wrapTop + window.innerHeight * 0.4) - wrapTop)}px`,
      ex,
      ey,
      tilt: `${(i % 2 ? 1 : -1) * (10 + i * 3)}deg`,
    }
  })
}
function showToast(text, tone = 'ok') {
  const id = `${Date.now()}-${Math.random()}`
  toast.value = { id, text, tone }
  after(2400, () => { if (toast.value && toast.value.id === id) toast.value = null })
}
function flashRemain() {
  remainFlash.value += 1
  const cur = remainFlash.value
  after(1300, () => { if (remainFlash.value === cur) remainFlash.value = 0 })
}
function launchLanding(w) {
  const rootEl = root.value
  if (!rootEl) return
  const pid = w.participantId || w.id
  let cell = pid ? rootEl.querySelector(`.wall-cell[data-pid="${pid}"]`) : null
  if (!cell) {
    cell = Array.from(rootEl.querySelectorAll('.wall-cell')).find((el) => el.querySelector('.name-chip')?.firstChild?.textContent?.trim() === w.name) || null
  }
  let tx = window.innerWidth * 0.16
  let ty = window.innerHeight * 0.5
  if (cell) {
    cell.scrollIntoView({ block: 'nearest' })
    const r = cell.getBoundingClientRect()
    tx = r.left + r.width / 2
    ty = r.top + r.height / 2
  }
  const wrap = rootEl.querySelector('.machine-wrap')?.getBoundingClientRect()
  const sx = wrap ? wrap.left + wrap.width * 0.06 : window.innerWidth * 0.7
  const sy = wrap ? wrap.top + wrap.height * 0.42 : window.innerHeight * 0.45
  const idx = Math.max(0, wallParticipants.value.findIndex((p) => p.id === pid))
  landing.value = {
    id: Date.now(), name: w.name, tone: capsuleTone(idx),
    sx: `${Math.round(sx)}px`, sy: `${Math.round(sy)}px`,
    tx: `${Math.round(tx)}px`, ty: `${Math.round(ty)}px`,
  }
  after(900, () => {
    if (landing.value) landing.value = null
    justWonId.value = pid
  })
}

async function fire() {
  if (phase.value !== 'idle' || settling.value) return
  if (!event.value) return
  if (event.value.status !== 'open') { message.value = '本场抽奖尚未开启或已经结束。'; return }
  const prize = selectedPrize.value
  if (!prize) { message.value = '请先选择奖项档位。'; return }
  if (prize.remaining <= 0) { message.value = `「${prize.name}」名额已抽完，可点「+1 加奖」临时加名额。`; return }
  if (!poolParticipants.value.length) { message.value = '奖池已空：没有可抽的参与者（已中奖/弃权者不再进池）。'; return }
  message.value = ''
  resultCard.value = null
  popName.value = ''
  landing.value = null
  justWonId.value = ''
  drawnId.value = ''
  // 动画期间冻结名单与滚轮集合
  frozen.value = poolParticipants.value.map((p) => ({ id: p.id, name: p.name }))
  pendingWinner.value = ''
  makeFlying()
  phase.value = 'suck'
  playWhoosh()
  const fireStart = performance.now()
  let data
  try {
    data = await api.publicConfettiDraw(props.token, { prizeId: prize.id })
  } catch (e) {
    phase.value = 'idle'
    message.value = e.message
    return
  }
  applyPrizes(data.prizes)
  const w = data.winner
  pendingWinner.value = w.name
  drawnId.value = w.participantId || ''
  // 整体节奏按「点开炮」起算（网络耗时吃掉吸入时间则顺延），保证总时长稳定
  const elapsed = performance.now() - fireStart
  const base = Math.max(elapsed, SUCK_MS)
  const delayTo = (ms) => Math.max(0, ms - elapsed)
  after(delayTo(base), () => { phase.value = 'roll'; startRoller() })
  after(delayTo(base + ROLL_MS), () => {
    stopRoller()
    reshuffleWall()
    phase.value = 'burst'
    popName.value = w.name
    const names = frozen.value.map((p) => p.name)
    const other = names[Math.floor(Math.random() * Math.max(1, names.length))] || w.name
    filmRows.value = [other, w.name, names[(names.indexOf(w.name) + 1 + names.length) % Math.max(1, names.length)] || w.name]
    burstConfetti()
    playBoom()
    after(160, () => launchLanding(w))
  })
  after(delayTo(base + ROLL_MS + BURST_MS), () => {
    phase.value = 'reveal'
    rollerName.value = w.name
    resultCard.value = { ...w }
    playCheer()
  })
  after(delayTo(base + ROLL_MS + BURST_MS + POST_MS), () => {
    phase.value = 'idle'
    popName.value = ''
    refreshQuiet()
  })
}

/* ---------- 现场真功能：临时加奖 / 退回奖池 / 缺席弃权 ---------- */
async function addPrize(p) {
  if (addingPrizeId.value || animating.value) return
  addingPrizeId.value = p.id
  try {
    const data = await api.publicConfettiAddPrize(props.token, p.id)
    applyPrizes(data.prizes)
    message.value = `已临时加奖：「${p.level ? `${p.level} · ` : ''}${p.name}」名额 +1`
    playCheer()
    flashRemain()
    showToast(`已临时加奖 · ${p.level ? `${p.level} · ` : ''}${p.name} 名额 +1`, 'ok')
    refreshQuiet()
  } catch (e) {
    message.value = e.message
  } finally {
    addingPrizeId.value = ''
  }
}
async function returnWinner() {
  if (!resultCard.value || settling.value) return
  const name = resultCard.value.name
  drawnId.value = ''
  pendingShuffle = true
  settling.value = true
  try {
    const data = await api.publicConfettiReturn(props.token, resultCard.value.id)
    applyPrizes(data.prizes)
    message.value = `${name} 已退回奖池，名额恢复，可重新抽取`
    resultCard.value = null
    landing.value = null
    justWonId.value = ''
    flashRemain()
    showToast(`${name} 已退回奖池 · 名额 +1 · 可重新抽取`, 'info')
    setFilmDefault()
    refreshQuiet()
  } catch (e) {
    message.value = e.message
  } finally {
    settling.value = false
  }
}
async function absentWinner() {
  if (!resultCard.value || settling.value) return
  const name = resultCard.value.name
  if (!window.confirm(`确认 ${name} 缺席弃权？名额恢复可重抽，该人本活动后续不再被抽中。`)) return
  drawnId.value = ''
  pendingShuffle = true
  settling.value = true
  try {
    const data = await api.publicConfettiAbsent(props.token, resultCard.value.id)
    applyPrizes(data.prizes)
    message.value = `${name} 已记缺席弃权，名额恢复，本活动不再抽中该人`
    resultCard.value = null
    landing.value = null
    justWonId.value = ''
    flashRemain()
    showToast(`${name} 已缺席弃权 · 名额 +1 · 不再进池`, 'warn')
    setFilmDefault()
    refreshQuiet()
  } catch (e) {
    message.value = e.message
  } finally {
    settling.value = false
  }
}
function dismissCard() {
  resultCard.value = null
  phase.value = 'idle'
  reshuffleWall()
  setFilmDefault()
  const wall = root.value?.querySelector('.name-wall')
  if (wall) wall.scrollTop = 0
  if (!props.embedded) window.scrollTo(0, 0)
}
</script>

<template>
  <div ref="root" class="cannon-screen" :class="{ embedded, 'pink-mode': pinkMode, firing: animating }">
    <!-- 柔和背景：薄荷绿→奶油白渐变 + 极淡纸屑点 -->
    <div class="bg-glow" aria-hidden="true"></div>
    <div class="bg-speckle" aria-hidden="true"></div>

    <header class="cs-head">
      <div class="cs-kicker">礼 花 炮</div>
      <h1 class="event-title">{{ event?.name || '礼花炮抽奖' }}</h1>
      <div class="head-tools">
        <button type="button" class="tool-btn" @click="toggleFullscreen">{{ isFullscreen ? '退出全屏' : '全屏' }}</button>
        <button type="button" class="tool-btn" :class="{ off: !soundOn }" @click="toggleSound">
          <span class="sound-dot" :class="{ on: soundOn }"></span>{{ soundOn ? '音效 开' : '音效 关' }}
        </button>
      </div>
    </header>

    <div v-if="error" class="cs-error">{{ error }}</div>
    <div v-else-if="!event" class="cs-error">加载中…</div>
    <div v-else class="cs-stage">
      <!-- 左侧：奖项余量 + 奖项档位 + 姓名墙 -->
      <aside class="left-panel">
        <div class="prize-head">
          <div class="remain-plate" :class="{ 'flash-up': remainFlash > 0 }">
            <span class="remain-label">奖项余量</span>
            <span class="remain-num">{{ selectedPrize ? `${selectedPrize.remaining} / ${selectedPrize.quantity}` : '— / —' }}</span>
            <span v-if="remainFlash > 0" :key="remainFlash" class="remain-plus">+1</span>
          </div>
          <div class="prize-title-plate">
            <span class="prize-title-label">当前档位</span>
            <span class="prize-title-val">{{ selectedPrize ? `${selectedPrize.level || '奖项'} · ${selectedPrize.name}` : '待设置' }}</span>
          </div>
        </div>

        <section class="panel-card tier-panel">
          <div class="panel-title">奖项档位 <span>点选切换，可现场加奖</span></div>
          <div v-if="!prizes.length" class="panel-empty">还没有奖项档位，请先到管理端「奖品设置」添加</div>
          <div
            v-for="p in prizes" :key="p.id" class="tier-card"
            :class="{ active: p.id === selectedPrizeId, exhausted: p.remaining <= 0 }"
          >
            <button type="button" class="tier-main" :disabled="animating" @click="selectedPrizeId = p.id">
              <span class="tier-level" :class="capsuleTone(p.id.length)">{{ p.level || '奖项' }}</span>
              <span class="tier-name">{{ p.name }}</span>
            </button>
            <div class="tier-meta">
              <span class="tier-badge" :class="{ low: p.remaining <= 0 }">{{ p.remaining }}/{{ p.quantity }}</span>
              <button
                type="button" class="add-btn" :disabled="animating || addingPrizeId === p.id"
                @click.stop="addPrize(p)"
              >{{ addingPrizeId === p.id ? '加奖中…' : '+1 加奖' }}</button>
            </div>
          </div>
        </section>

        <section class="panel-card wall-panel">
          <div class="panel-title">姓名墙 <span>可抽 {{ poolParticipants.length }} 人</span></div>
          <div class="name-wall">
            <span
              v-for="p in wallParticipants" :key="p.id"
              class="wall-cell"
              :data-pid="p.id"
              :class="[p.state, { hot: (p.id === hotId && phase === 'roll' && !hidePool) || p.id === justWonId, landed: p.id === justWonId }]"
            >
              <span
                class="name-chip"
                :class="[`c-${capsuleTone(p.idx)}`, { drained: hidePool && p.state === 'pool' && p.id !== justWonId }]"
                :style="{ '--drain-delay': `${(p.idx % 12) * 32}ms` }"
              >
                {{ p.name }}
                <em v-if="p.state === 'won' || p.id === justWonId">已中</em>
                <em v-else-if="p.state === 'absent'">弃</em>
              </span>
            </span>
            <div v-if="!wallParticipants.length" class="panel-empty">名单为空，请先到管理端导入名单</div>
          </div>
        </section>
      </aside>

      <!-- 右侧：卡通礼花炮机器 -->
      <main class="right-panel">
        <div class="machine-wrap">
          <!-- 吸入飞行的姓名胶囊 -->
          <div v-if="phase === 'suck' || phase === 'roll'" class="suck-zone" aria-hidden="true">
            <span
              v-for="f in flying" :key="f.id" class="fly-capsule" :class="`c-${f.tone}`"
              :style="{ '--delay': f.delay, '--sx': f.sx, '--sy': f.sy, '--ex': f.ex, '--ey': f.ey, '--tilt': f.tilt }"
            >{{ f.name }}</span>
          </div>

          <div class="machine" :class="{ spinning: phase === 'roll', shooting: phase === 'burst', fired: phase === 'reveal' }">
            <Cannon3D
              v-if="use3d"
              :phase="phase"
              :names="drumNames"
              :prize-name="selectedPrize?.name || '幸运奖'"
              :target-name="pendingWinner"
              :locked="Boolean(resultCard) || phase === 'burst' || phase === 'reveal'"
              @fallback="use3d = false"
            />
            <template v-else>
            <svg class="cannon-svg" viewBox="0 0 1200 860" aria-hidden="true">
              <defs>
                <linearGradient id="mtMetal" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#ffffff" />
                  <stop offset="45%" stop-color="#eef2f6" />
                  <stop offset="100%" stop-color="#c9d1da" />
                </linearGradient>
                <linearGradient id="mtMetalDeep" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#e9eef3" />
                  <stop offset="55%" stop-color="#cfd6df" />
                  <stop offset="100%" stop-color="#aeb7c3" />
                </linearGradient>
                <linearGradient id="mtPink" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#fff8fb" />
                  <stop offset="48%" stop-color="#ffe3ee" />
                  <stop offset="100%" stop-color="#ffc9de" />
                </linearGradient>
                <linearGradient id="mtRose" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#ff8fb8" />
                  <stop offset="100%" stop-color="#ff4b8c" />
                </linearGradient>
                <linearGradient id="mtOrange" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#ffcf5c" />
                  <stop offset="50%" stop-color="#ff9f1c" />
                  <stop offset="100%" stop-color="#f07c00" />
                </linearGradient>
                <linearGradient id="mtYellow" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#fff0a6" />
                  <stop offset="100%" stop-color="#ffc93c" />
                </linearGradient>
                <linearGradient id="mtTeal" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#8ff2e3" />
                  <stop offset="100%" stop-color="#27bda9" />
                </linearGradient>
                <linearGradient id="mtFilm" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stop-color="#1f2329" />
                  <stop offset="18%" stop-color="#3b424c" />
                  <stop offset="100%" stop-color="#23272e" />
                </linearGradient>
                <linearGradient id="mtGrip" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#fff7fb" />
                  <stop offset="55%" stop-color="#ffd0e2" />
                  <stop offset="100%" stop-color="#ff8fb8" />
                </linearGradient>
                <radialGradient id="mtGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="#ffd1e4" stop-opacity="0.95" />
                  <stop offset="55%" stop-color="#ff7db0" stop-opacity="0.45" />
                  <stop offset="100%" stop-color="#ff7db0" stop-opacity="0" />
                </radialGradient>
                <filter id="mtShadow" x="-15%" y="-15%" width="130%" height="130%">
                  <feDropShadow dx="0" dy="10" stdDeviation="11" flood-color="#3b8f82" flood-opacity="0.24" />
                </filter>
              </defs>

              <!-- 地面投影 -->
              <ellipse cx="640" cy="838" rx="510" ry="20" fill="rgba(40,120,108,.16)" />

              <!-- 握把：从机身右下方斜向下伸出，顶部插入机身内（与机身连通） -->
              <g transform="rotate(-16 978 570)">
                <rect x="900" y="536" width="156" height="304" rx="42" fill="url(#mtGrip)" stroke="#56616f" stroke-width="8" />
                <rect x="922" y="552" width="112" height="26" rx="13" fill="rgba(255,255,255,.65)" />
                <rect x="926" y="598" width="104" height="212" rx="24" fill="rgba(255,255,255,.26)" />
                <text x="978" y="712" text-anchor="middle" font-size="24" font-weight="800" fill="#b06a86" transform="rotate(90 978 712)" letter-spacing="5">LUCKY</text>
              </g>

              <!-- 枪管（左）：长筒身，左端炮口完整露出，上下银灰框 + 中间深色口 -->
              <g>
                <rect x="88" y="320" width="388" height="164" rx="34" fill="url(#mtMetal)" stroke="#56616f" stroke-width="8" />
                <rect x="104" y="334" width="336" height="18" rx="9" fill="rgba(255,255,255,.78)" />
                <rect x="48" y="300" width="112" height="204" rx="34" fill="url(#mtMetalDeep)" stroke="#56616f" stroke-width="8" />
                <rect x="62" y="316" width="58" height="12" rx="6" fill="rgba(255,255,255,.8)" />
                <rect x="84" y="364" width="306" height="76" rx="24" fill="url(#mtFilm)" stroke="#56616f" stroke-width="6" />
                <rect x="104" y="384" width="190" height="9" rx="4.5" fill="rgba(255,255,255,.16)" />
                <rect x="368" y="306" width="76" height="192" rx="24" fill="url(#mtMetalDeep)" stroke="#56616f" stroke-width="8" />
                <circle cx="68" cy="344" r="8" fill="#d7dde5" stroke="#7a8592" stroke-width="3" />
                <circle cx="68" cy="460" r="8" fill="#d7dde5" stroke="#7a8592" stroke-width="3" />
              </g>

              <!-- 顶部散热栅提柄 / 瞄具 -->
              <g>
                <rect x="818" y="106" width="158" height="48" rx="16" fill="url(#mtMetalDeep)" stroke="#56616f" stroke-width="6" />
                <rect x="830" y="114" width="134" height="8" rx="4" fill="rgba(255,255,255,.8)" />
                <g stroke="#8a95a2" stroke-width="5" stroke-linecap="round">
                  <line x1="846" y1="122" x2="846" y2="140" />
                  <line x1="864" y1="122" x2="864" y2="140" />
                  <line x1="882" y1="122" x2="882" y2="140" />
                  <line x1="900" y1="122" x2="900" y2="140" />
                  <line x1="918" y1="122" x2="918" y2="140" />
                  <line x1="936" y1="122" x2="936" y2="140" />
                </g>
                <rect x="962" y="122" width="24" height="34" rx="8" fill="url(#mtMetalDeep)" stroke="#56616f" stroke-width="5" />
              </g>

              <!-- 主机身 + 下腹一体轮廓 -->
              <g filter="url(#mtShadow)">
                <path d="M 442 168 H 966 Q 1030 168 1030 230 V 504 Q 1030 546 998 568 L 992 622 Q 986 662 940 662 H 604 Q 558 662 552 618 L 546 568 Q 498 560 448 550 Q 394 542 394 490 V 220 Q 394 168 442 168 Z" fill="url(#mtMetal)" stroke="#56616f" stroke-width="8" stroke-linejoin="round" />
                <path d="M 424 188 H 990" fill="none" stroke="rgba(255,255,255,.78)" stroke-width="10" stroke-linecap="round" />
                <circle cx="414" cy="192" r="11" fill="#cfd6de" stroke="#56616f" stroke-width="4" />
                <path d="M 407 192 h 14 M 414 185 v 14" stroke="#56616f" stroke-width="3.6" stroke-linecap="round" />
                <circle cx="1014" cy="192" r="11" fill="#cfd6de" stroke="#56616f" stroke-width="4" />
                <path d="M 1007 192 h 14 M 1014 185 v 14" stroke="#56616f" stroke-width="3.6" stroke-linecap="round" />
                <circle cx="418" cy="512" r="11" fill="#cfd6de" stroke="#56616f" stroke-width="4" />
                <path d="M 411 512 h 14 M 418 505 v 14" stroke="#56616f" stroke-width="3.6" stroke-linecap="round" />

                <!-- 左侧粉色面板 -->
                <rect x="430" y="200" width="330" height="306" rx="26" fill="url(#mtPink)" stroke="#6a7481" stroke-width="4" />
                <circle cx="452" cy="222" r="10" fill="#cfd6de" stroke="#56616f" stroke-width="3.6" />
                <path d="M 446 222 h 12 M 452 216 v 12" stroke="#56616f" stroke-width="3.2" stroke-linecap="round" />
                <circle cx="738" cy="222" r="10" fill="#cfd6de" stroke="#56616f" stroke-width="3.6" />
                <path d="M 732 222 h 12 M 738 216 v 12" stroke="#56616f" stroke-width="3.2" stroke-linecap="round" />

                <!-- 三条小横线 -->
                <g stroke="#9aa3ae" stroke-width="4" stroke-linecap="round">
                  <line x1="462" y1="244" x2="486" y2="244" />
                  <line x1="462" y1="254" x2="480" y2="254" />
                  <line x1="462" y1="264" x2="492" y2="264" />
                </g>

                <!-- 仪表盘 -->
                <g>
                  <circle cx="534" cy="264" r="35" fill="#ffffff" stroke="#7e8895" stroke-width="4" />
                  <circle cx="534" cy="264" r="26" fill="none" stroke="#e2e7ed" stroke-width="3" />
                  <g stroke="#8b95a1" stroke-width="3" stroke-linecap="round">
                    <line x1="534" y1="235" x2="534" y2="242" />
                    <line x1="558" y1="245" x2="553" y2="250" />
                    <line x1="564" y1="264" x2="557" y2="264" />
                    <line x1="510" y1="245" x2="515" y2="250" />
                    <line x1="504" y1="264" x2="511" y2="264" />
                  </g>
                  <line class="gauge-needle" x1="534" y1="264" x2="534" y2="244" stroke="#333b46" stroke-width="4.5" stroke-linecap="round" />
                  <circle cx="534" cy="264" r="6" fill="#333b46" />
                </g>

                <!-- 青绿大齿轮 + 黄色小齿轮 -->
                <g transform="translate(654 250)">
                  <g class="gear-big">
                    <circle r="34" fill="url(#mtTeal)" stroke="#3a7b74" stroke-width="4" />
                    <g fill="url(#mtTeal)" stroke="#3a7b74" stroke-width="3">
                      <rect x="-7" y="-47" width="14" height="20" rx="5" />
                      <rect x="-7" y="27" width="14" height="20" rx="5" />
                      <rect x="-47" y="-7" width="20" height="14" rx="5" />
                      <rect x="27" y="-7" width="20" height="14" rx="5" />
                      <rect x="-7" y="-47" width="14" height="20" rx="5" transform="rotate(45)" />
                      <rect x="-7" y="27" width="14" height="20" rx="5" transform="rotate(45)" />
                      <rect x="-47" y="-7" width="20" height="14" rx="5" transform="rotate(45)" />
                      <rect x="27" y="-7" width="20" height="14" rx="5" transform="rotate(45)" />
                    </g>
                    <circle r="12" fill="#dffaf4" stroke="#3a7b74" stroke-width="4" />
                  </g>
                </g>
                <g transform="translate(712 276)">
                  <g class="gear-small">
                    <circle r="19" fill="url(#mtYellow)" stroke="#b47d1a" stroke-width="3.5" />
                    <g fill="url(#mtYellow)" stroke="#b47d1a" stroke-width="3">
                      <rect x="-5" y="-30" width="10" height="14" rx="4" />
                      <rect x="-5" y="16" width="10" height="14" rx="4" />
                      <rect x="-30" y="-5" width="14" height="10" rx="4" />
                      <rect x="16" y="-5" width="14" height="10" rx="4" />
                      <rect x="-5" y="-30" width="10" height="14" rx="4" transform="rotate(45)" />
                      <rect x="-5" y="16" width="10" height="14" rx="4" transform="rotate(45)" />
                      <rect x="-30" y="-5" width="14" height="10" rx="4" transform="rotate(45)" />
                      <rect x="16" y="-5" width="14" height="10" rx="4" transform="rotate(45)" />
                    </g>
                    <circle r="6.5" fill="#fff6cf" stroke="#b47d1a" stroke-width="3" />
                  </g>
                </g>

                <!-- 橙黄散热竖条 -->
                <g>
                  <rect x="628" y="310" width="124" height="68" rx="14" fill="rgba(255,214,110,.35)" />
                  <g fill="url(#mtOrange)">
                    <rect x="638" y="318" width="7" height="52" rx="3.5" />
                    <rect x="650" y="318" width="7" height="52" rx="3.5" />
                    <rect x="662" y="318" width="7" height="52" rx="3.5" />
                    <rect x="674" y="318" width="7" height="52" rx="3.5" />
                    <rect x="686" y="318" width="7" height="52" rx="3.5" />
                    <rect x="698" y="318" width="7" height="52" rx="3.5" />
                    <rect x="710" y="318" width="7" height="52" rx="3.5" />
                    <rect x="722" y="318" width="7" height="52" rx="3.5" />
                    <rect x="734" y="318" width="7" height="52" rx="3.5" />
                  </g>
                </g>

                <!-- 粉色点阵区 + 橙竖条 -->
                <g>
                  <rect x="448" y="322" width="172" height="124" rx="18" fill="#ffd3e2" stroke="#ffffff" stroke-width="5" />
                  <rect x="451" y="325" width="166" height="118" rx="15" fill="none" stroke="#e6a6bd" stroke-width="2" />
                  <g fill="#e05a8a">
                    <template v-for="row in 5" :key="`row${row}`">
                      <circle v-for="col in 9" :key="`c${row}-${col}`" :cx="466 + (col - 1) * 18" :cy="340 + (row - 1) * 21" r="4" />
                    </template>
                  </g>
                </g>
                <rect x="630" y="330" width="18" height="114" rx="9" fill="url(#mtOrange)" stroke="#fff" stroke-width="3.5" />
                <rect x="634" y="338" width="4" height="42" rx="2" fill="rgba(255,255,255,.6)" />

                <!-- 下沿白条：当前奖项名 -->
                <rect x="430" y="458" width="330" height="46" rx="16" fill="#ffffff" stroke="#c6ced8" stroke-width="2.5" />
                <text x="595" y="489" text-anchor="middle" class="svg-prize-text">{{ selectedPrize?.name || '幸运奖' }}</text>

                <!-- 滚轮窗银色底座 -->
                <rect x="772" y="190" width="220" height="342" rx="24" fill="#e7ecf2" stroke="#9aa3ae" stroke-width="3" />

                <!-- 下腹连通面板：橙色长按钮 + 三竖线 + 粉圆钮 + 灯点排 + 滑槽 -->
                <rect x="562" y="558" width="420" height="88" rx="24" fill="url(#mtMetal)" stroke="#7e8895" stroke-width="3.5" />
                <rect x="578" y="572" width="160" height="40" rx="20" fill="url(#mtOrange)" stroke="#ffffff" stroke-width="4" />
                <rect x="594" y="579" width="128" height="8" rx="4" fill="rgba(255,255,255,.72)" />
                <g fill="url(#mtOrange)">
                  <rect x="752" y="574" width="7" height="36" rx="3.5" />
                  <rect x="766" y="574" width="7" height="36" rx="3.5" />
                  <rect x="780" y="574" width="7" height="36" rx="3.5" />
                </g>
                <circle cx="836" cy="592" r="19" fill="url(#mtRose)" stroke="#ffffff" stroke-width="4" />
                <circle cx="830" cy="586" r="6" fill="rgba(255,255,255,.55)" />
                <g class="leds">
                  <circle cx="880" cy="592" r="6" fill="#ffd166" stroke="#e8a400" stroke-width="2.5" />
                  <circle cx="898" cy="592" r="6" fill="#ffd166" stroke="#e8a400" stroke-width="2.5" />
                  <circle cx="916" cy="592" r="6" fill="#ffd166" stroke="#e8a400" stroke-width="2.5" />
                  <circle cx="934" cy="592" r="6" fill="#e3e8ee" stroke="#b8c1cc" stroke-width="2.5" />
                </g>
                <rect x="578" y="620" width="230" height="17" rx="8.5" fill="#d8dee6" stroke="#ffffff" stroke-width="3" />
                <rect x="608" y="618" width="58" height="21" rx="9" fill="url(#mtTeal)" stroke="#ffffff" stroke-width="3" />
                <g fill="#9aa4b0">
                  <rect x="828" y="620" width="5.5" height="18" rx="2.75" />
                  <rect x="838" y="620" width="5.5" height="18" rx="2.75" />
                  <rect x="848" y="620" width="5.5" height="18" rx="2.75" />
                  <rect x="858" y="620" width="5.5" height="18" rx="2.75" />
                </g>

                <!-- 右端玫粉竖条 + 橙方钮 + 白色刷新钮 -->
                <rect x="994" y="204" width="28" height="252" rx="12" fill="url(#mtRose)" stroke="#c62d66" stroke-width="3" />
                <rect x="1000" y="212" width="7" height="140" rx="3.5" fill="rgba(255,255,255,.35)" />
                <rect x="997" y="252" width="22" height="22" rx="5" fill="url(#mtOrange)" stroke="#fff" stroke-width="3" />
                <rect x="997" y="288" width="22" height="22" rx="5" fill="url(#mtOrange)" stroke="#fff" stroke-width="3" />
                <circle cx="1002" cy="518" r="23" fill="#ffffff" stroke="#56616f" stroke-width="4" />
                <path d="M 1002 505 a 13 13 0 1 1 -11 6" fill="none" stroke="#56616f" stroke-width="4.5" stroke-linecap="round" />
                <path d="M 991 501 l 4 10 l 10 -3" fill="none" stroke="#56616f" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
              </g>

              <!-- 橙色弯钩扳机 + 扳机护圈（机身右下腹，握把前方） -->
              <path d="M 676 640 Q 668 772 752 778 Q 836 772 832 638" fill="none" stroke="#56616f" stroke-width="20" stroke-linecap="round" />
              <path d="M 782 646 Q 778 706 730 738 Q 764 744 800 704 Q 814 678 810 648 Z" fill="url(#mtOrange)" stroke="#56616f" stroke-width="6" stroke-linejoin="round" />
              <circle cx="790" cy="646" r="12" fill="url(#mtOrange)" stroke="#56616f" stroke-width="5" />

              <!-- 装饰星星/圆点 -->
              <g fill="#ffd166" opacity="0.9">
                <path d="M 1136 148 l 6 13 14 2 -10 10 2 14 -12 -7 -12 7 2 -14 -10 -10 14 -2 z" />
                <path d="M 36 122 l 5 10 11 1 -8 8 2 11 -10 -5 -10 5 2 -11 -8 -8 11 -1 z" opacity="0.85" />
                <circle cx="196" cy="86" r="7" fill="#ff9f43" opacity="0.75" />
                <circle cx="1094" cy="236" r="8" fill="#63e0cf" opacity="0.8" />
                <circle cx="232" cy="252" r="5" fill="#ff8fb4" opacity="0.8" />
              </g>
            </svg>

            <!-- 滚轮胶片窗（HTML 叠加） -->
            <div class="film-window" aria-live="polite">
              <div class="film-perfs" aria-hidden="true"></div>
              <div class="film-reel" :class="{ rolling: phase === 'roll' }">
                <div class="film-row top"><span class="film-capsule c-teal">{{ filmRows[0] }}</span></div>
                <div class="film-row mid">
                  <span class="film-capsule c-pink bright">{{ phase === 'roll' ? rollerName : (resultCard ? resultCard.name : filmRows[1]) }}</span>
                </div>
                <div class="film-row bottom"><span class="film-capsule c-orange">{{ filmRows[2] }}</span></div>
              </div>
            </div>
            </template>
          </div>
        </div>

        <div class="fire-bar">
          <button
            type="button" class="fire-btn"
            :disabled="animating || closed || settling || !selectedPrize || selectedPrize.remaining <= 0"
            @click="fire"
          >
            <span class="fire-hl" aria-hidden="true"></span>
            {{ animating ? '开炮中…' : '开 炮' }}
          </button>
          <span class="fire-hint">空格键开炮 · 已中奖 / 弃权者不再进池</span>
        </div>
        <p v-if="closed" class="cs-msg warn">本场抽奖尚未开启或已经结束</p>
        <p v-if="message" class="cs-msg">{{ message }}</p>
      </main>
    </div>

    <!-- 粉色激光光束 + 中奖大胶囊弹出 -->
    <div v-if="popName && !resultCard" class="pop-layer" aria-hidden="true">
      <div class="pop-band"></div>
      <div class="pop-beam"></div>
      <div class="pop-capsule">{{ popName }}</div>
    </div>

    <!-- 中奖胶囊：从枪口弹出落入左侧姓名墙对应格 -->
    <div v-if="landing" class="landing-layer" aria-hidden="true">
      <span
        class="landing-capsule" :class="`c-${landing.tone}`"
        :style="{ '--sx': landing.sx, '--sy': landing.sy, '--tx': landing.tx, '--ty': landing.ty }"
      >{{ landing.name }}</span>
    </div>

    <!-- 操作反馈提示（加奖 / 退回 / 弃权） -->
    <transition name="toast">
      <div v-if="toast" :key="toast.id" class="cs-toast" :class="toast.tone" role="status">{{ toast.text }}</div>
    </transition>

    <!-- 五彩纸屑 -->
    <div v-if="pieces.length" class="confetti-layer" aria-hidden="true">
      <span
        v-for="c in pieces" :key="c.id" class="confetti-piece" :class="c.shape"
        :style="{ left: c.x, '--dx': c.dx, '--dy': c.dy, '--rot': c.rot, '--delay': c.delay, background: c.color, width: c.w, height: c.h }"
      />
    </div>

    <!-- 中奖定格大卡 -->
    <transition name="pop">
      <div v-if="resultCard" class="winner-card">
        <div class="wc-sheen" aria-hidden="true"></div>
        <div class="wc-actions-top">
          <button type="button" class="wc-btn ghost" :disabled="settling" @click="returnWinner">
            <span class="wc-ico">↩</span>退回奖池
          </button>
          <button type="button" class="wc-btn danger" :disabled="settling" @click="absentWinner">
            <span class="wc-ico">✕</span>缺席弃权
          </button>
        </div>
        <div class="wc-label">恭 喜 中 奖</div>
        <div class="wc-name">{{ resultCard.name }}</div>
        <div class="wc-prize">
          <span v-if="resultCard.level" class="wc-level">{{ resultCard.level }}</span>
          <span>{{ resultCard.prizeName }}</span>
        </div>
        <div class="wc-remain">
          {{ resultCard.level || '本档' }} 剩余名额
          <b>{{ resultCard.remaining ?? '—' }}/{{ resultCard.quantity ?? '—' }}</b>
        </div>
        <div class="wc-actions-bottom">
          <button type="button" class="wc-btn primary" :disabled="settling" @click="dismissCard">继续开炮 →</button>
        </div>
      </div>
    </transition>
  </div>
</template>

<style scoped>
/* ============ 页面底色：薄荷绿 → 奶油白细腻渐变，中奖切粉色 ============ */
.cannon-screen {
  position: relative; min-height: 100vh; min-height: 100dvh; box-sizing: border-box; overflow: hidden;
  padding: 16px 30px 24px; color: #243b3a; text-align: left;
  font-family: "PingFang SC", "Microsoft YaHei", "HarmonyOS Sans SC", system-ui, sans-serif;
  background:
    radial-gradient(1100px 720px at 10% 4%, rgba(255, 255, 255, 0.92), transparent 62%),
    radial-gradient(1000px 700px at 96% 96%, rgba(255, 236, 196, 0.4), transparent 64%),
    linear-gradient(135deg, #dbf5eb 0%, #ebf9f1 40%, #f9fcf4 72%, #fffbf1 100%);
  display: flex; flex-direction: column; transition: background 0.4s ease;
}
.bg-glow {
  position: absolute; right: -12%; top: -10%; width: 66%; height: 96%; z-index: 0; pointer-events: none;
  background: radial-gradient(circle at 50% 50%, rgba(255, 255, 255, 0.82) 0%, rgba(214, 247, 236, 0.5) 38%, rgba(214, 247, 236, 0) 70%);
  border-radius: 50%; transition: background 0.4s ease, opacity 0.4s ease;
}
.bg-speckle {
  position: absolute; inset: 0; z-index: 0; pointer-events: none; opacity: 0.42;
  background-image:
    radial-gradient(circle at 11% 17%, rgba(255, 143, 186, 0.55) 0 3px, transparent 3.5px),
    radial-gradient(circle at 26% 63%, rgba(86, 214, 196, 0.55) 0 2.5px, transparent 3px),
    radial-gradient(circle at 40% 11%, rgba(255, 201, 60, 0.6) 0 3px, transparent 3.5px),
    radial-gradient(circle at 54% 79%, rgba(255, 160, 73, 0.55) 0 2.5px, transparent 3px),
    radial-gradient(circle at 68% 21%, rgba(86, 214, 196, 0.5) 0 3px, transparent 3.5px),
    radial-gradient(circle at 78% 57%, rgba(255, 143, 186, 0.5) 0 2.5px, transparent 3px),
    radial-gradient(circle at 89% 14%, rgba(255, 201, 60, 0.55) 0 3px, transparent 3.5px),
    radial-gradient(circle at 94% 77%, rgba(86, 214, 196, 0.5) 0 2.5px, transparent 3px),
    radial-gradient(circle at 7% 85%, rgba(255, 201, 60, 0.5) 0 2.5px, transparent 3px),
    radial-gradient(circle at 33% 91%, rgba(255, 143, 186, 0.45) 0 2.5px, transparent 3px),
    radial-gradient(circle at 61% 44%, rgba(255, 160, 73, 0.4) 0 2px, transparent 2.5px);
  background-repeat: no-repeat;
}
.cannon-screen.pink-mode {
  background:
    radial-gradient(900px 560px at 50% 42%, #ffe2ee 0%, #ffb1d1 42%, #ff78ab 78%, #f45792 100%);
}
.cannon-screen.pink-mode .bg-glow {
  background: radial-gradient(circle at 50% 50%, rgba(255, 255, 255, 0.5) 0%, rgba(255, 255, 255, 0) 70%); opacity: 0.6;
}
.cannon-screen.pink-mode .bg-speckle { opacity: 0.16; }
.cannon-screen > :not(.bg-glow):not(.bg-speckle):not(.confetti-layer):not(.pop-layer):not(.landing-layer):not(.winner-card):not(.cs-toast) { position: relative; z-index: 2; }

.cs-head { position: relative; display: flex; flex-direction: column; align-items: center; gap: 2px; }
.cs-kicker {
  color: #1f8f7d; letter-spacing: 0.55em; text-indent: 0.55em; font-weight: 800; font-size: 14px;
  background: rgba(255, 255, 255, 0.72); padding: 3px 16px 3px 22px; border-radius: 999px;
  transition: color 0.3s ease, background 0.3s ease;
}
.pink-mode .cs-kicker { color: #d02a68; background: rgba(255, 255, 255, 0.85); }
.event-title {
  margin: 2px 0 0; max-width: min(1300px, 88vw); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  font-size: clamp(30px, 3.1vw, 54px); font-weight: 900; letter-spacing: 0.01em; line-height: 1.2; color: #1f3435;
  transition: color 0.3s ease;
}
.pink-mode .event-title { color: #fff; text-shadow: 0 4px 0 #c2275b, 0 10px 26px rgba(180, 20, 80, 0.35); }
.head-tools { position: absolute; right: 0; top: 4px; display: flex; gap: 8px; }
.tool-btn {
  display: inline-flex; align-items: center; gap: 6px;
  border: 2px solid #ffffff; background: rgba(255, 255, 255, 0.88); color: #2b4344;
  border-radius: 999px; padding: 8px 17px; font-size: 14px; font-weight: 700; cursor: pointer; font-family: inherit;
  white-space: nowrap; box-shadow: 0 6px 16px rgba(50, 130, 115, 0.16); transition: transform 0.12s ease, background 0.12s ease;
}
.tool-btn:hover { transform: translateY(-1px); background: #fff; }
.tool-btn.off { opacity: 0.65; }
.sound-dot { width: 8px; height: 8px; border-radius: 50%; background: #c5ced4; }
.sound-dot.on { background: #2bd1b8; box-shadow: 0 0 0 3px rgba(43, 209, 184, 0.22); }
.cs-error { padding: 100px 20px; font-size: 22px; color: #2b6d64; text-align: center; position: relative; z-index: 2; }

.cs-stage {
  flex: 1; min-height: 0; display: grid; gap: 18px; margin-top: 12px;
  grid-template-columns: minmax(350px, 30%) minmax(0, 1fr); align-items: stretch;
}
.left-panel { display: flex; flex-direction: column; gap: 12px; min-height: 0; min-width: 0; }
.right-panel { position: relative; min-width: 0; min-height: 0; display: flex; flex-direction: column; align-items: center; }

/* ============ 左侧奶白卡片 ============ */
.prize-head { display: flex; gap: 10px; align-items: stretch; flex-wrap: wrap; }
.remain-plate {
  position: relative; flex: none; min-width: 132px; padding: 9px 18px 8px; border-radius: 20px; text-align: center;
  background: linear-gradient(160deg, #fffdf6, #fff2d8); border: 2px solid #ffffff;
  box-shadow: 0 10px 22px rgba(60, 130, 110, 0.16);
}
.remain-plate.flash-up { animation: remainPulse 0.8s ease; }
.remain-plus {
  position: absolute; right: -10px; top: -14px; padding: 2px 11px; border-radius: 999px;
  background: linear-gradient(160deg, #ffd166, #ff9f1c); color: #fff; font-size: 15px; font-weight: 900;
  border: 2px solid #fff; box-shadow: 0 6px 14px rgba(240, 140, 20, 0.42); pointer-events: none;
  animation: plusPop 1.25s cubic-bezier(0.2, 1.4, 0.4, 1) both;
}
@keyframes remainPulse {
  0% { transform: scale(1); }
  25% { transform: scale(1.09); box-shadow: 0 0 0 5px rgba(255, 180, 60, 0.42), 0 12px 26px rgba(255, 150, 40, 0.35); }
  100% { transform: scale(1); }
}
@keyframes plusPop {
  0% { transform: translateY(6px) scale(0.4); opacity: 0; }
  18% { transform: translateY(-2px) scale(1.15); opacity: 1; }
  70% { transform: translateY(-8px) scale(1); opacity: 1; }
  100% { transform: translateY(-24px) scale(0.9); opacity: 0; }
}
.remain-label { display: block; font-size: 12.5px; font-weight: 700; color: #7f9a92; letter-spacing: 0.08em; }
.remain-num { display: block; margin-top: 1px; font-size: 26px; font-weight: 900; color: #ff8a00; line-height: 1.15; font-variant-numeric: tabular-nums; }
.prize-title-plate {
  flex: 1; min-width: 140px; padding: 9px 16px; border-radius: 20px; background: rgba(255, 255, 255, 0.7);
  border: 2px solid #ffffff; box-shadow: 0 10px 22px rgba(60, 130, 110, 0.1);
  display: flex; flex-direction: column; justify-content: center; overflow: hidden;
}
.prize-title-label { font-size: 12.5px; font-weight: 700; color: #7f9a92; letter-spacing: 0.08em; }
.prize-title-val { font-size: 17px; font-weight: 900; color: #274642; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.panel-card {
  border: 2px solid rgba(255, 255, 255, 0.95); border-radius: 26px; padding: 12px 14px;
  background: rgba(255, 255, 255, 0.62); box-shadow: 0 14px 32px rgba(55, 140, 120, 0.13);
  backdrop-filter: blur(4px);
}
.panel-title { display: flex; align-items: baseline; gap: 8px; font-size: 14px; font-weight: 900; color: #234744; letter-spacing: 0.04em; margin-bottom: 9px; }
.panel-title span { font-size: 12px; font-weight: 600; color: #7f9a92; letter-spacing: 0; }
.panel-empty { color: #6b8a83; font-size: 14px; padding: 10px 2px; }

.tier-panel { flex: none; max-height: 38%; overflow-y: auto; }
.tier-card {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; margin-bottom: 8px;
  border-radius: 18px; border: 2px solid rgba(255, 255, 255, 0.9); background: rgba(255, 255, 255, 0.72);
  transition: border-color 0.15s ease, background 0.15s ease, transform 0.12s ease;
}
.tier-card:last-child { margin-bottom: 0; }
.tier-card.active { border-color: #ff9f1c; background: #fff8e8; box-shadow: 0 0 0 3px rgba(255, 159, 28, 0.16); }
.tier-card.exhausted { opacity: 0.68; }
.tier-main {
  display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; padding: 0; border: 0; background: transparent;
  color: inherit; font-family: inherit; cursor: pointer; text-align: left;
}
.tier-level {
  flex: none; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 900; color: #2f2f36;
  border: 2px solid #fff; box-shadow: 0 3px 8px rgba(0, 0, 0, 0.08);
}
.tier-name { font-size: 16px; font-weight: 800; color: #27423f; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tier-meta { display: flex; align-items: center; gap: 8px; flex: none; }
.tier-badge {
  padding: 2px 10px; border-radius: 999px; font-weight: 900; font-size: 14px; color: #e67800;
  background: #fff1d6; font-variant-numeric: tabular-nums;
}
.tier-badge.low { background: #ffe2ea; color: #e43f74; }
.add-btn {
  border: 2px solid #fff; background: linear-gradient(160deg, #ff8fb8, #ff5a96); color: #fff;
  border-radius: 999px; padding: 5px 12px; font-size: 12.5px; font-weight: 800; cursor: pointer; font-family: inherit;
  white-space: nowrap; box-shadow: 0 4px 10px rgba(255, 90, 150, 0.3);
}
.add-btn:hover:not(:disabled) { transform: translateY(-1px); }
.add-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.wall-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.name-wall {
  flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px; align-content: start; padding-right: 4px;
}
.wall-cell {
  position: relative; min-height: 74px; border-radius: 18px; display: grid; place-items: center; overflow: hidden;
  background: rgba(255, 255, 255, 0.55); border: 2px solid rgba(255, 255, 255, 0.85);
  box-shadow: inset 0 2px 10px rgba(70, 150, 130, 0.06);
}
.name-chip {
  position: relative; display: inline-flex; align-items: center; gap: 5px; max-width: 92%; padding: 7px 15px;
  border-radius: 999px; font-size: 15.5px; font-weight: 900; color: #1c1f26; letter-spacing: 0.02em;
  border: 2.5px solid #fff; box-shadow: 0 4px 10px rgba(40, 80, 75, 0.16);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  transition: transform 0.12s ease, box-shadow 0.12s ease, opacity 0.15s ease;
}
.name-chip.drained { animation: drainOut 0.3s ease var(--drain-delay, 0ms) forwards; pointer-events: none; }
@keyframes drainOut {
  0% { opacity: 1; transform: scale(1); }
  100% { opacity: 0; transform: scale(0.35) translateY(-14px); }
}
.name-chip em { font-style: normal; font-size: 10.5px; font-weight: 800; padding: 1px 5px; border-radius: 999px; background: rgba(0, 0, 0, 0.14); }
.c-pink { background: linear-gradient(160deg, #ffa9c8, #ff6ea4); }
.c-yellow { background: linear-gradient(160deg, #ffe38a, #ffc93c); }
.c-teal { background: linear-gradient(160deg, #8df0e0, #3fd0bb); }
.c-orange { background: linear-gradient(160deg, #ffc46b, #ff9231); }
.wall-cell.won { opacity: 0.45; }
.wall-cell.won .name-chip { text-decoration: line-through; }
.wall-cell.absent { opacity: 0.42; }
.wall-cell.absent .name-chip { filter: grayscale(0.4); }
.wall-cell.hot { border-color: #ffd166; box-shadow: 0 0 0 4px rgba(255, 209, 102, 0.35), 0 8px 18px rgba(255, 160, 40, 0.25); transform: translateY(-2px); }
.wall-cell.hot .name-chip { transform: scale(1.08); box-shadow: 0 0 20px rgba(255, 120, 170, 0.55); }
.wall-cell.landed { animation: landPulse 0.55s ease 2; }
@keyframes landPulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(255, 150, 190, 0); }
  50% { box-shadow: 0 0 0 6px rgba(255, 150, 190, 0.45), 0 8px 22px rgba(255, 120, 170, 0.35); border-color: #ffb3d0; }
}

/* ============ 右侧礼花炮机器 ============ */
.machine-wrap { position: relative; width: min(1080px, 100%); flex: none; }
.machine { position: relative; width: 100%; aspect-ratio: 1200 / 860; user-select: none; }
.cannon-svg { width: 100%; height: 100%; display: block; overflow: visible; }
.svg-prize-text { font-size: 22px; font-weight: 800; fill: #5b6673; letter-spacing: 0.06em; }

.gear-big, .gear-small { transform-box: fill-box; transform-origin: center; }
.machine.spinning .gear-big { animation: spin 1.1s linear infinite; }
.machine.spinning .gear-small { animation: spinBack 0.8s linear infinite; }
.machine.spinning .gauge-needle { animation: needleWiggle 0.28s ease-in-out infinite alternate; }
.machine.spinning .leds circle { animation: ledBlink 0.5s steps(2) infinite; }
.machine.firing .gear-big, .machine.firing .gear-small { animation-duration: 1.6s; }
.gauge-needle { transform-box: fill-box; transform-origin: 50% 100%; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes spinBack { to { transform: rotate(-360deg); } }
@keyframes needleWiggle { from { transform: rotate(-26deg); } to { transform: rotate(34deg); } }
@keyframes ledBlink { 0% { opacity: 1; } 100% { opacity: 0.35; } }

/* 胶片滚轮窗（叠加在 SVG 的右窗位） */
.film-window {
  position: absolute; left: 64.6%; top: 22.9%; width: 16.8%; height: 35.6%;
  border-radius: 16px; overflow: hidden; background: #23272e;
  border: 3px solid #55606d; box-shadow: inset 0 0 18px rgba(0, 0, 0, 0.7);
  display: flex; box-sizing: border-box;
}
.film-perfs {
  flex: none; width: 11%; height: 100%;
  background:
    repeating-linear-gradient(180deg, #eef3f8 0 3.2%, transparent 3.2% 7.2%);
  background-color: #1a1d22; opacity: 0.92;
  border-right: 2px solid rgba(255, 255, 255, 0.16);
}
.film-reel {
  flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; justify-content: space-around;
  align-items: center; padding: 4% 6%; box-sizing: border-box;
  background: linear-gradient(90deg, #1d2127 0%, #343b45 45%, #232830 100%);
}
.film-row { width: 100%; display: flex; justify-content: center; }
.film-capsule {
  display: inline-block; max-width: 100%; padding: 3% 12%; border-radius: 999px;
  font-weight: 900; font-size: clamp(11px, 1.05vw, 17px); color: #171a20; white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis; border: 2px solid rgba(255, 255, 255, 0.75); box-shadow: 0 3px 8px rgba(0, 0, 0, 0.35);
}
.film-row.top .film-capsule { filter: brightness(0.72) saturate(0.85); transform: scale(0.9); }
.film-row.bottom .film-capsule { filter: brightness(0.66) saturate(0.8); transform: scale(0.88); }
.film-row.mid .film-capsule.bright {
  padding: 5% 14%; font-size: clamp(14px, 1.5vw, 24px);
  background: linear-gradient(160deg, #ffb0cd, #ff6fa5); border: 3px solid #fff;
  box-shadow: 0 0 18px rgba(255, 120, 170, 0.6);
}
.film-reel.rolling .film-row.top .film-capsule { filter: brightness(0.8) blur(0.3px); }
.film-reel.rolling .film-row.mid .film-capsule { filter: blur(0.4px); }

/* 吸入的姓名胶囊：从姓名墙各自格子飞入枪口 */
.suck-zone { position: absolute; inset: 0; z-index: 4; pointer-events: none; overflow: visible; }
.fly-capsule {
  position: absolute; left: 0; top: 0; padding: 8px 17px; border-radius: 999px;
  font-weight: 900; font-size: clamp(14px, 1.2vw, 20px); color: #1c1f26; border: 2.5px solid #fff;
  box-shadow: 0 6px 14px rgba(30, 80, 75, 0.22); white-space: nowrap; opacity: 0;
  transform: translate(var(--sx), var(--sy));
  animation: suckFly 0.82s cubic-bezier(0.45, 0.05, 0.75, 0.55) var(--delay) forwards;
}
@keyframes suckFly {
  0% { transform: translate(var(--sx), var(--sy)) translate(-50%, -50%) rotate(-8deg) scale(0.95); opacity: 0; }
  14% { opacity: 1; }
  70% { opacity: 1; }
  100% { transform: translate(var(--ex), var(--ey)) translate(-50%, -50%) rotate(var(--tilt)) scale(0.3); opacity: 0.05; }
}
.fire-bar { display: flex; flex-direction: column; align-items: center; gap: 5px; margin-top: 2px; }
.fire-btn {
  position: relative; overflow: hidden; border: 3px solid #ffffff; cursor: pointer; font-family: inherit;
  font-size: clamp(22px, 2.3vw, 30px); font-weight: 900; letter-spacing: 0.18em; text-indent: 0.18em;
  padding: 12px 74px; border-radius: 999px; color: #fff;
  background: linear-gradient(180deg, #ffb347 0%, #ff8a1c 52%, #f07200 100%);
  box-shadow: 0 12px 28px -6px rgba(240, 120, 30, 0.55), inset 0 -4px 0 rgba(180, 75, 0, 0.28);
  text-shadow: 0 2px 0 rgba(160, 60, 0, 0.35); transition: transform 0.12s ease, filter 0.15s ease;
}
.fire-btn:hover:not(:disabled) { transform: translateY(-2px); filter: brightness(1.05); }
.fire-btn:active:not(:disabled) { transform: translateY(1px); }
.fire-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.fire-hl { position: absolute; left: 12%; right: 12%; top: 4px; height: 30%; border-radius: 999px; background: rgba(255, 255, 255, 0.4); pointer-events: none; }
.fire-hint { font-size: 13px; color: #4d7972; font-weight: 600; }
.pink-mode .fire-hint { color: #fff; text-shadow: 0 1px 4px rgba(180, 30, 90, 0.4); }
.cs-msg { margin: 8px 0 0; font-size: 16px; font-weight: 700; color: #1c7b6c; text-align: center; }
.pink-mode .cs-msg { color: #fff; text-shadow: 0 1px 4px rgba(180, 30, 90, 0.4); }
.cs-msg.warn { color: #e2547b; }

/* ============ 中奖弹出胶囊 + 激光光束 ============ */
.pop-layer { position: fixed; inset: 0; z-index: 40; pointer-events: none; display: grid; place-items: center; }
.pop-band {
  position: absolute; left: 0; right: 0; top: 50%; height: 150px; transform: translateY(-50%);
  background: linear-gradient(180deg, rgba(255, 255, 255, 0), rgba(255, 255, 255, 0.55) 30%, rgba(255, 130, 180, 0.5) 58%, rgba(255, 255, 255, 0) 100%);
  filter: blur(1px); animation: bandIn 0.4s ease both;
}
.pop-beam {
  position: absolute; left: 0; right: 0; top: 50%; height: 18px; transform: translateY(-50%);
  background: linear-gradient(90deg, rgba(255, 255, 255, 0), #ffd6e8 18%, #ff4f97 55%, #ffd6e8 86%, rgba(255, 255, 255, 0));
  box-shadow: 0 0 34px 12px rgba(255, 80, 150, 0.45); animation: beamSweep 0.5s ease-out both;
}
.pop-capsule {
  position: relative; padding: 26px 118px; border-radius: 999px; border: 9px solid #fff;
  background: linear-gradient(135deg, #ffc7dd 0%, #ff8bb8 48%, #ff5f9c 100%);
  box-shadow: 0 24px 60px -10px rgba(210, 40, 120, 0.5), inset 0 -8px 0 rgba(205, 50, 115, 0.22);
  font-size: clamp(54px, 7vw, 120px); font-weight: 900; color: #1c1f26; letter-spacing: 0.02em; line-height: 1.1;
  white-space: nowrap; animation: popCapsule 0.5s cubic-bezier(0.2, 1.5, 0.4, 1) both;
}
@keyframes popCapsule {
  0% { transform: scale(0.25) rotate(-3deg); opacity: 0; }
  65% { transform: scale(1.07) rotate(1deg); opacity: 1; }
  100% { transform: scale(1) rotate(0deg); opacity: 1; }
}
@keyframes bandIn { from { opacity: 0; transform: translateY(-50%) scaleY(0.4); } to { opacity: 1; transform: translateY(-50%) scaleY(1); } }
@keyframes beamSweep { from { opacity: 0; transform: translateY(-50%) scaleX(0.2); } to { opacity: 1; transform: translateY(-50%) scaleX(1); } }

/* ============ 中奖胶囊从枪口飞入姓名墙空格位 ============ */
.landing-layer { position: fixed; inset: 0; z-index: 55; pointer-events: none; overflow: hidden; }
.landing-capsule {
  position: absolute; left: 0; top: 0; padding: 10px 26px; border-radius: 999px;
  font-weight: 900; font-size: clamp(18px, 1.8vw, 30px); color: #1c1f26; border: 4px solid #fff;
  box-shadow: 0 10px 26px rgba(210, 50, 120, 0.38), 0 0 0 6px rgba(255, 255, 255, 0.28);
  white-space: nowrap; opacity: 0;
  animation: landFly 0.9s cubic-bezier(0.25, 0.6, 0.3, 1) both;
}
@keyframes landFly {
  0% { transform: translate(var(--sx), var(--sy)) translate(-50%, -50%) scale(0.35) rotate(-10deg); opacity: 0; }
  12% { opacity: 1; }
  55% { transform: translate(calc((var(--sx) + var(--tx)) / 2), calc((var(--sy) + var(--ty)) / 2 - 90px)) translate(-50%, -50%) scale(1.08) rotate(-3deg); opacity: 1; }
  100% { transform: translate(var(--tx), var(--ty)) translate(-50%, -50%) scale(0.92) rotate(0deg); opacity: 1; }
}

/* ============ 操作反馈提示 ============ */
.cs-toast {
  position: fixed; right: 30px; top: 76px; z-index: 75;
  padding: 12px 26px; border-radius: 999px; font-size: 17px; font-weight: 800; white-space: nowrap;
  border: 2.5px solid #fff; box-shadow: 0 14px 34px rgba(20, 90, 80, 0.24);
  background: linear-gradient(160deg, #f4fffb, #d9f6ec); color: #1a6c60;
  animation: toastIn 0.32s cubic-bezier(0.2, 1.3, 0.4, 1) both;
}
.cs-toast.info { background: linear-gradient(160deg, #fffaf0, #ffefc9); color: #a05f00; }
.cs-toast.warn { background: linear-gradient(160deg, #fff2f7, #ffd8e5); color: #c02560; }
@keyframes toastIn {
  from { opacity: 0; transform: translateY(-14px) scale(0.92); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.toast-leave-active { transition: opacity 0.25s ease, transform 0.25s ease; }
.toast-leave-to { opacity: 0; transform: translateY(-10px); }

/* ============ 纸屑 ============ */
.confetti-layer { position: fixed; inset: 0; z-index: 45; pointer-events: none; overflow: hidden; }
.confetti-piece {
  position: absolute; top: 46%; display: block;
  animation: confettiFly 2s cubic-bezier(0.15, 0.72, 0.32, 1) var(--delay) forwards;
}
.confetti-piece.round { border-radius: 50%; }
.confetti-piece.triangle { border-radius: 2px; clip-path: polygon(50% 0, 100% 100%, 0 100%); }
@keyframes confettiFly {
  0% { transform: translate(-50%, -50%) translate(0, 0) rotate(0deg) scale(0.6); opacity: 1; }
  70% { opacity: 1; }
  100% { transform: translate(-50%, -50%) translate(var(--dx), var(--dy)) rotate(var(--rot)) scale(1); opacity: 0.92; }
}

/* ============ 中奖定格大卡（粉色系） ============ */
.winner-card {
  position: fixed; z-index: 60; left: 50%; top: 50%; transform: translate(-50%, -50%);
  width: min(1160px, 90vw); max-height: 92vh; overflow: hidden; box-sizing: border-box;
  text-align: center; padding: 58px 54px 42px; border-radius: 44px; border: 9px solid #ffffff;
  background:
    radial-gradient(760px 400px at 50% 10%, #fff0f7 0%, transparent 60%),
    linear-gradient(165deg, #ffdbe9 0%, #ffb6d3 46%, #ff7aad 100%);
  box-shadow: 0 34px 90px -16px rgba(190, 30, 100, 0.55), inset 0 0 0 2px rgba(255, 255, 255, 0.5);
}
.wc-sheen {
  position: absolute; inset: 0; pointer-events: none;
  background:
    radial-gradient(360px 180px at 82% 8%, rgba(255, 255, 255, 0.55), transparent 70%),
    radial-gradient(300px 200px at 10% 96%, rgba(255, 255, 255, 0.35), transparent 70%);
}
.wc-actions-top { position: absolute; right: 30px; top: 26px; display: flex; gap: 12px; z-index: 3; }
.wc-label {
  position: relative; display: inline-block; padding: 4px 20px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.85); color: #e23777; font-size: 16px; font-weight: 900; letter-spacing: 0.35em; text-indent: 0.35em;
}
.wc-name {
  position: relative; margin-top: 4px; font-size: clamp(96px, 10.4vw, 184px); font-weight: 900; line-height: 1.04;
  color: #ffffff; letter-spacing: 0.02em; word-break: break-word;
  -webkit-text-stroke: 15px #c2275b; paint-order: stroke fill;
  text-shadow: 0 12px 0 #a31b4b, 0 24px 40px rgba(130, 10, 60, 0.3);
}
.wc-prize {
  position: relative; display: inline-flex; align-items: center; gap: 10px; margin-top: 20px; padding: 12px 32px;
  border-radius: 999px; background: rgba(255, 255, 255, 0.86); border: 3px solid #fff;
  color: #a81a4a; font-size: clamp(24px, 2.4vw, 34px); font-weight: 900;
  box-shadow: 0 8px 20px rgba(190, 40, 110, 0.2);
}
.wc-level {
  padding: 3px 15px; border-radius: 999px; background: linear-gradient(160deg, #ffd166, #ff9f1c);
  color: #fff; font-size: 0.78em; border: 2px solid #fff;
}
.wc-remain { position: relative; margin-top: 16px; font-size: 20px; font-weight: 800; color: #8f1a49; }
.wc-remain b { color: #fff; font-size: 24px; margin-left: 6px; padding: 2px 14px; border-radius: 999px; background: #d8367a; font-variant-numeric: tabular-nums; }
.wc-actions-bottom { position: relative; display: flex; justify-content: center; margin-top: 28px; z-index: 3; }
.wc-btn {
  display: inline-flex; align-items: center; gap: 6px; border-radius: 999px; padding: 12px 26px;
  font-size: 17px; font-weight: 800; cursor: pointer; font-family: inherit; white-space: nowrap; border: 2px solid transparent;
  transition: transform 0.12s ease, filter 0.12s ease;
}
.wc-btn:hover:not(:disabled) { transform: translateY(-1px); filter: brightness(1.04); }
.wc-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.wc-btn.ghost { background: #23262c; color: #fff; box-shadow: 0 8px 18px rgba(20, 20, 30, 0.32); }
.wc-btn.danger { background: linear-gradient(160deg, #ff5b93, #e22d6b); color: #fff; border-color: #fff; box-shadow: 0 8px 18px rgba(210, 40, 100, 0.38); }
.wc-btn.primary {
  background: linear-gradient(180deg, #ffb347, #ff8a1c 55%, #f07200 100%); color: #fff; border-color: #fff;
  font-size: 24px; padding: 15px 62px; letter-spacing: 0.08em; box-shadow: 0 12px 26px -4px rgba(240, 120, 30, 0.55);
  text-shadow: 0 2px 0 rgba(160, 60, 0, 0.3);
}
.wc-ico { font-size: 15px; line-height: 1; }
.pop-enter-active { animation: cardPop 0.55s cubic-bezier(0.2, 1.35, 0.4, 1); }
.pop-leave-active { transition: opacity 0.2s ease, transform 0.2s ease; }
.pop-leave-to { opacity: 0; transform: translate(-50%, -50%) scale(0.9); }
@keyframes cardPop {
  0% { opacity: 0; transform: translate(-50%, -50%) scale(0.45) rotate(-2deg); }
  65% { opacity: 1; transform: translate(-50%, -50%) scale(1.04) rotate(0.6deg); }
  100% { opacity: 1; transform: translate(-50%, -50%) scale(1) rotate(0deg); }
}

/* ============ 响应式 ============ */
@media (max-width: 1180px) {
  .cs-stage { grid-template-columns: minmax(0, 1fr); }
  .left-panel { order: 2; }
  .right-panel { order: 1; }
  .tier-panel { max-height: none; }
  .name-wall { max-height: 260px; }
  .head-tools { position: static; margin-top: 6px; }
  .cs-head { gap: 4px; }
  .machine-wrap { width: min(720px, 100%); }
}
@media (max-width: 640px) {
  .cannon-screen { padding: 12px 12px 20px; }
  .cannon-screen.embedded { min-height: 640px; }
  .event-title { font-size: 21px; max-width: 92vw; }
  .cs-kicker { font-size: 12px; letter-spacing: 0.4em; }
  .tool-btn { padding: 6px 13px; font-size: 13px; }
  .cs-stage { gap: 10px; margin-top: 8px; }
  .prize-head { gap: 8px; }
  .remain-plate { min-width: 104px; padding: 7px 12px; }
  .remain-num { font-size: 21px; }
  .prize-title-plate { min-width: 0; padding: 7px 12px; }
  .prize-title-val { font-size: 15px; }
  .panel-card { padding: 10px 10px; border-radius: 20px; }
  .tier-card { padding: 7px 8px; flex-wrap: wrap; }
  .tier-name { font-size: 14.5px; }
  .wall-cell { min-height: 60px; }
  .name-chip { font-size: 13px; padding: 6px 11px; }
  .fire-btn { padding: 11px 50px; font-size: 22px; }
  .fire-hint { font-size: 12px; text-align: center; padding: 0 8px; }
  .film-capsule { font-size: 9.5px; }
  .film-row.mid .film-capsule.bright { font-size: 11px; }
  .pop-capsule { padding: 14px 30px; border-width: 6px; font-size: 36px; }
  .pop-band { height: 90px; }
  .winner-card { width: 92vw; padding: 58px 16px 22px; border-radius: 26px; border-width: 6px; }
  .wc-actions-top { right: 12px; top: 12px; left: 12px; justify-content: center; gap: 8px; }
  .wc-btn { padding: 8px 14px; font-size: 13px; }
  .wc-name { font-size: 54px; -webkit-text-stroke-width: 8px; text-shadow: 0 6px 0 #a31b4b, 0 12px 22px rgba(130, 10, 60, 0.3); }
  .wc-prize { font-size: 18px; padding: 8px 16px; }
  .wc-remain { font-size: 15px; }
  .wc-remain b { font-size: 18px; }
  .wc-btn.primary { font-size: 17px; padding: 11px 30px; }
  .cs-toast { right: 12px; top: 64px; font-size: 13.5px; padding: 9px 16px; max-width: calc(100vw - 24px); white-space: normal; text-align: center; }
}
</style>
