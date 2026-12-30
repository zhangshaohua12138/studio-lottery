<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api } from '../api.js'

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
const rollerName = ref('待开炮')
const hotId = ref('')
const frozen = ref([])
const pieces = ref([])
const settling = ref(false)
const addingPrizeId = ref('')
const soundOn = ref(true)
const isFullscreen = ref(false)
const closed = computed(() => !event.value || event.value.status !== 'open')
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
const wallParticipants = computed(() => participants.value.map((p) => ({
  ...p,
  state: absentIds.value.has(p.id) ? 'absent' : activeWinnerIds.value.has(p.id) ? 'won' : 'pool',
})))
const selectedPrize = computed(() => prizes.value.find((p) => p.id === selectedPrizeId.value) || null)
const animating = computed(() => phase.value !== 'idle')

function ensureSelectedPrize() {
  const list = prizes.value
  if (!list.length) { selectedPrizeId.value = ''; return }
  const cur = list.find((p) => p.id === selectedPrizeId.value)
  if (cur && cur.remaining > 0) return
  const first = list.find((p) => p.remaining > 0) || list[0]
  selectedPrizeId.value = first.id
}

async function load() {
  try {
    const data = await api.publicEvent(props.token)
    event.value = data.event
    ensureSelectedPrize()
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
  }, 70)
}
function stopRoller() {
  if (rollerTimer) { clearInterval(rollerTimer); rollerTimer = null }
  hotId.value = ''
}
function burstConfetti() {
  const colors = ['#ffd166', '#ff6b6b', '#4cc9f0', '#8ef58a', '#c77dff', '#ff9f1c', '#ffffff']
  const arr = []
  for (let i = 0; i < 110; i++) {
    arr.push({
      id: `${Date.now()}-${i}`,
      dx: `${Math.round((Math.random() - 0.5) * 900)}px`,
      dy: `${Math.round(-(180 + Math.random() * 520))}px`,
      rot: `${Math.round((Math.random() - 0.5) * 1080)}deg`,
      color: colors[i % colors.length],
      delay: `${(Math.random() * 0.18).toFixed(2)}s`,
      w: `${Math.round(7 + Math.random() * 10)}px`,
      h: `${Math.round(9 + Math.random() * 14)}px`,
      round: Math.random() > 0.55,
    })
  }
  pieces.value = arr
  setTimeout(() => { pieces.value = [] }, 2300)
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
  // 动画期间冻结名单与滚轮集合
  frozen.value = poolParticipants.value.map((p) => ({ id: p.id, name: p.name }))
  phase.value = 'suck'
  playWhoosh()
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
  after(700, () => { phase.value = 'roll'; startRoller() })
  after(700 + 1800, () => {
    stopRoller()
    phase.value = 'burst'
    burstConfetti()
    playBoom()
  })
  after(700 + 1800 + 900, () => {
    phase.value = 'reveal'
    rollerName.value = w.name
    resultCard.value = { ...w }
    playCheer()
  })
  after(700 + 1800 + 900 + 500, () => {
    phase.value = 'idle'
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
    refreshQuiet()
  } catch (e) {
    message.value = e.message
  } finally {
    addingPrizeId.value = ''
  }
}
async function returnWinner() {
  if (!resultCard.value || settling.value) return
  settling.value = true
  try {
    const data = await api.publicConfettiReturn(props.token, resultCard.value.id)
    applyPrizes(data.prizes)
    message.value = `${resultCard.value.name} 已退回奖池，名额恢复，可重新抽取`
    resultCard.value = null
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
  settling.value = true
  try {
    const data = await api.publicConfettiAbsent(props.token, resultCard.value.id)
    applyPrizes(data.prizes)
    message.value = `${name} 已记缺席弃权，名额恢复，本活动不再抽中该人`
    resultCard.value = null
    refreshQuiet()
  } catch (e) {
    message.value = e.message
  } finally {
    settling.value = false
  }
}
</script>

<template>
  <div ref="root" class="cannon-screen" :class="{ embedded }">
    <header class="cs-head">
      <div class="cs-kicker">礼 花 炮</div>
      <h1 class="event-title">{{ event?.name || '礼花炮抽奖' }}</h1>
      <div class="head-tools">
        <button type="button" class="tool-btn" @click="toggleFullscreen">{{ isFullscreen ? '退出全屏' : '全屏' }}</button>
        <button type="button" class="tool-btn" :class="{ off: !soundOn }" @click="toggleSound">
          {{ soundOn ? '音效 开' : '音效 关' }}
        </button>
      </div>
    </header>

    <div v-if="error" class="cs-error">{{ error }}</div>
    <div v-else-if="!event" class="cs-error">加载中…</div>
    <div v-else class="cs-stage">
      <!-- 左侧：奖项档位 + 姓名墙 -->
      <aside class="left-panel">
        <section class="panel tier-panel">
          <div class="panel-title">奖项档位</div>
          <div v-if="!prizes.length" class="panel-empty">还没有奖项档位，请先到管理端「奖品设置」添加</div>
          <div v-for="p in prizes" :key="p.id" class="tier-card" :class="{ active: p.id === selectedPrizeId, exhausted: p.remaining <= 0 }">
            <button type="button" class="tier-main" :disabled="animating" @click="selectedPrizeId = p.id">
              <span class="tier-level">{{ p.level || '奖项' }}</span>
              <span class="tier-name">{{ p.name }}</span>
            </button>
            <div class="tier-meta">
              <span class="tier-badge" :class="{ low: p.remaining <= 0 }">{{ p.remaining }}/{{ p.quantity }}</span>
              <span class="tier-meta-label">剩余名额</span>
              <button
                type="button" class="add-btn" :disabled="animating || addingPrizeId === p.id"
                @click.stop="addPrize(p)"
              >{{ addingPrizeId === p.id ? '加奖中…' : '+1 加奖' }}</button>
            </div>
          </div>
        </section>

        <section class="panel wall-panel">
          <div class="panel-title">姓名墙（可抽 {{ poolParticipants.length }} 人）</div>
          <div class="name-wall">
            <span
              v-for="p in wallParticipants" :key="p.id"
              class="name-chip"
              :class="[p.state, { hot: p.id === hotId && phase === 'roll' }]"
            >
              {{ p.name }}
              <em v-if="p.state === 'won'">已中</em>
              <em v-else-if="p.state === 'absent'">弃</em>
            </span>
            <div v-if="!wallParticipants.length" class="panel-empty">名单为空，请先到管理端导入名单</div>
          </div>
        </section>
      </aside>

      <!-- 右侧：卡通礼花炮机器 + 开炮 + 中奖大卡 -->
      <main class="right-panel">
        <div class="machine" :class="{ firing: animating, burst: phase === 'burst' || phase === 'reveal' }">
          <!-- 射向天空的光束 -->
          <div v-if="phase === 'burst' || phase === 'reveal'" class="beam" aria-hidden="true"></div>

          <svg class="cannon-svg" viewBox="0 0 520 440" aria-hidden="true">
            <defs>
              <linearGradient id="cnBarrel" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#ff6b6b" />
                <stop offset="55%" stop-color="#e63946" />
                <stop offset="100%" stop-color="#9b111e" />
              </linearGradient>
              <linearGradient id="cnGold" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#fff0b3" />
                <stop offset="55%" stop-color="#ffd166" />
                <stop offset="100%" stop-color="#e8890c" />
              </linearGradient>
              <radialGradient id="cnGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#fff6c2" stop-opacity="0.95" />
                <stop offset="55%" stop-color="#ffd166" stop-opacity="0.55" />
                <stop offset="100%" stop-color="#ffd166" stop-opacity="0" />
              </radialGradient>
            </defs>

            <ellipse cx="260" cy="420" rx="215" ry="16" fill="rgba(0,0,0,.35)" />

            <!-- 底座 -->
            <rect x="98" y="330" width="324" height="56" rx="20" fill="#7f1d1d" stroke="#ffd166" stroke-width="7" />
            <rect x="126" y="344" width="268" height="12" rx="6" fill="rgba(255,209,102,.35)" />

            <!-- 轮子 -->
            <g class="wheel">
              <circle cx="158" cy="354" r="42" fill="#2b0909" stroke="#ffd166" stroke-width="9" />
              <circle cx="158" cy="354" r="15" fill="#ffd166" />
              <line x1="158" y1="316" x2="158" y2="392" stroke="#ffd166" stroke-width="5" stroke-linecap="round" />
              <line x1="120" y1="354" x2="196" y2="354" stroke="#ffd166" stroke-width="5" stroke-linecap="round" />
            </g>
            <g class="wheel">
              <circle cx="362" cy="354" r="42" fill="#2b0909" stroke="#ffd166" stroke-width="9" />
              <circle cx="362" cy="354" r="15" fill="#ffd166" />
              <line x1="362" y1="316" x2="362" y2="392" stroke="#ffd166" stroke-width="5" stroke-linecap="round" />
              <line x1="324" y1="354" x2="400" y2="354" stroke="#ffd166" stroke-width="5" stroke-linecap="round" />
            </g>

            <!-- 齿轮装饰 -->
            <g class="gear gear-a">
              <circle cx="252" cy="300" r="26" fill="#ffd166" stroke="#b45309" stroke-width="5" />
              <circle cx="252" cy="300" r="9" fill="#7f1d1d" />
              <g stroke="#b45309" stroke-width="7" stroke-linecap="round">
                <line x1="252" y1="266" x2="252" y2="276" />
                <line x1="252" y1="324" x2="252" y2="334" />
                <line x1="218" y1="300" x2="228" y2="300" />
                <line x1="276" y1="300" x2="286" y2="300" />
                <line x1="228" y1="276" x2="235" y2="283" />
                <line x1="269" y1="317" x2="276" y2="324" />
              </g>
            </g>
            <g class="gear gear-b">
              <circle cx="306" cy="312" r="17" fill="#ffb703" stroke="#b45309" stroke-width="4" />
              <circle cx="306" cy="312" r="6" fill="#7f1d1d" />
            </g>

            <!-- 炮身（向右上倾斜） -->
            <g transform="rotate(-28 260 300)">
              <rect x="142" y="208" width="300" height="126" rx="60" fill="url(#cnBarrel)" stroke="#ffe2a0" stroke-width="7" />
              <rect x="168" y="222" width="34" height="98" rx="14" fill="url(#cnGold)" />
              <rect x="388" y="216" width="36" height="110" rx="16" fill="url(#cnGold)" />
              <circle cx="438" cy="271" r="64" fill="#2b0909" stroke="#ffd166" stroke-width="11" />
              <circle cx="438" cy="271" r="43" fill="#160404" />
              <circle class="muzzle-core" cx="438" cy="271" r="20" fill="#ffd166" />
              <!-- 铆钉 -->
              <circle cx="214" cy="242" r="5" fill="#fff0b3" />
              <circle cx="214" cy="300" r="5" fill="#fff0b3" />
              <circle cx="140" cy="271" r="0" fill="none" />
            </g>

            <!-- 炮口光晕（开炮时亮起） -->
            <circle class="muzzle-glow" cx="405" cy="189" r="88" fill="url(#cnGlow)" />

            <!-- 星星装饰 -->
            <g fill="#ffd166" opacity="0.9">
              <path d="M84 96 l7 15 16 2 -12 11 3 16 -14 -8 -14 8 3 -16 -12 -11 16 -2 z" />
              <path d="M468 52 l5 11 12 1 -9 8 2 12 -10 -6 -10 6 2 -12 -9 -8 12 -1 z" opacity="0.8" />
              <circle cx="118" cy="176" r="5" />
              <circle cx="456" cy="312" r="5" opacity="0.8" />
            </g>
          </svg>

          <!-- 炮身滚轮窗 -->
          <div class="roller-window" aria-live="polite">
            <span class="roller-text" :class="{ rolling: phase === 'roll' }">{{ phase === 'roll' ? rollerName : (phase === 'idle' && resultCard ? resultCard.name : (phase === 'suck' ? '…' : '待 开 炮')) }}</span>
          </div>

          <!-- 姓名牌被吸向炮口 -->
          <div v-if="phase === 'suck' || phase === 'roll'" class="suck-plate" aria-hidden="true">
            <span class="suck-plate-inner">{{ phase === 'suck' ? '姓名牌' : rollerName }}</span>
          </div>

          <!-- 五彩纸屑 -->
          <div v-if="pieces.length" class="confetti-layer" aria-hidden="true">
            <span
              v-for="c in pieces" :key="c.id" class="confetti-piece"
              :style="{ '--dx': c.dx, '--dy': c.dy, '--rot': c.rot, '--delay': c.delay, background: c.color, width: c.w, height: c.h, borderRadius: c.round ? '50%' : '2px' }"
            />
          </div>
        </div>

        <div class="fire-bar">
          <button
            type="button" class="fire-btn"
            :disabled="animating || closed || settling || !selectedPrize || selectedPrize.remaining <= 0"
            @click="fire"
          >
            {{ animating ? '开炮中…' : '开 炮' }}
          </button>
          <span class="fire-hint">空格键开炮 · 已中奖/弃权者不再进池</span>
        </div>
        <p v-if="closed" class="cs-msg warn">本场抽奖尚未开启或已经结束</p>
        <p v-if="message" class="cs-msg">{{ message }}</p>

        <!-- 中奖大卡 -->
        <transition name="pop">
          <div v-if="resultCard" class="winner-card">
            <div class="wc-glow" aria-hidden="true"></div>
            <div class="wc-label">恭 喜 中 奖</div>
            <div class="wc-name">{{ resultCard.name }}</div>
            <div v-if="resultCard.org || resultCard.code" class="wc-sub">
              {{ resultCard.org || '' }}<span v-if="resultCard.org && resultCard.code"> · </span>{{ resultCard.code || '' }}
            </div>
            <div class="wc-prize">
              <span v-if="resultCard.level" class="wc-level">{{ resultCard.level }}</span>
              {{ resultCard.prizeName }}
            </div>
            <div class="wc-remain">
              {{ resultCard.level || '本档' }} 剩余名额
              <b>{{ resultCard.remaining ?? '—' }}/{{ resultCard.quantity ?? '—' }}</b>
            </div>
            <div class="wc-actions">
              <button type="button" class="wc-btn ghost" :disabled="settling" @click="returnWinner">退回奖池</button>
              <button type="button" class="wc-btn danger" :disabled="settling" @click="absentWinner">缺席弃权</button>
              <button type="button" class="wc-btn primary" :disabled="settling" @click="resultCard = null">继续开炮</button>
            </div>
          </div>
        </transition>
      </main>
    </div>
  </div>
</template>

<style scoped>
.cannon-screen {
  min-height: 100vh; min-height: 100dvh; box-sizing: border-box; overflow-x: hidden;
  padding: 16px 26px 26px; color: #fff7e6; text-align: left;
  font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  background:
    radial-gradient(900px 480px at 50% -10%, rgba(255, 209, 102, 0.26), transparent 62%),
    radial-gradient(720px 520px at 6% 108%, rgba(230, 57, 70, 0.4), transparent 62%),
    radial-gradient(720px 520px at 96% 108%, rgba(230, 57, 70, 0.32), transparent 62%),
    linear-gradient(165deg, #450a0a 0%, #7f1d1d 46%, #450a0a 100%);
  display: flex; flex-direction: column;
}
.cannon-screen.embedded { min-height: 760px; border-radius: 18px; }
.cs-head { position: relative; display: flex; flex-direction: column; align-items: center; gap: 2px; }
.cs-kicker { color: #ffd166; letter-spacing: 0.55em; text-indent: 0.55em; font-weight: 800; font-size: 15px; }
.event-title {
  margin: 2px 0 0; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  font-size: clamp(28px, 3vw, 50px); font-weight: 900; color: #ffd166;
  text-shadow: 0 4px 26px rgba(255, 209, 102, 0.45); line-height: 1.2;
}
.head-tools { position: absolute; right: 0; top: 3px; display: flex; gap: 8px; }
.tool-btn {
  border: 1px solid rgba(255, 209, 102, 0.55); background: rgba(0, 0, 0, 0.28); color: #ffe9b8;
  border-radius: 999px; padding: 7px 16px; font-size: 14.5px; cursor: pointer; font-family: inherit; white-space: nowrap;
}
.tool-btn:hover { background: rgba(255, 209, 102, 0.18); }
.tool-btn.off { opacity: 0.62; }
.cs-error { padding: 100px 20px; font-size: 22px; color: #ffe9b8; text-align: center; }

.cs-stage {
  flex: 1; min-height: 0; display: grid; gap: 20px; margin-top: 14px;
  grid-template-columns: minmax(320px, 430px) minmax(0, 1fr); align-items: stretch;
}
.left-panel { display: flex; flex-direction: column; gap: 14px; min-height: 0; min-width: 0; }
.panel {
  border: 1px solid rgba(255, 209, 102, 0.35); border-radius: 20px; padding: 14px 16px;
  background: rgba(0, 0, 0, 0.28); box-shadow: inset 0 0 40px rgba(0, 0, 0, 0.25);
}
.panel-title { font-size: 15px; font-weight: 800; color: #ffe9b8; letter-spacing: 0.06em; margin-bottom: 10px; }
.panel-empty { color: #ffcfc2; font-size: 14px; padding: 10px 2px; }
.tier-panel { flex: none; max-height: 42%; overflow-y: auto; }
.tier-card {
  display: flex; flex-direction: column; gap: 8px; padding: 11px 12px; margin-bottom: 9px; border-radius: 15px;
  border: 1.5px solid rgba(255, 209, 102, 0.32); background: rgba(255, 255, 255, 0.06);
  transition: border-color 0.15s ease, background 0.15s ease;
}
.tier-card:last-child { margin-bottom: 0; }
.tier-card.active { border-color: #ffd166; background: rgba(255, 209, 102, 0.16); box-shadow: 0 0 0 2px rgba(255, 209, 102, 0.18); }
.tier-card.exhausted { opacity: 0.72; }
.tier-main {
  display: flex; align-items: baseline; gap: 10px; width: 100%; padding: 0; border: 0; background: transparent;
  color: inherit; font-family: inherit; cursor: pointer; text-align: left;
}
.tier-level {
  flex: none; padding: 3px 10px; border-radius: 999px; font-size: 13px; font-weight: 800;
  background: linear-gradient(135deg, #ffd166, #f4a261); color: #7f1d1d;
}
.tier-name { font-size: 18px; font-weight: 800; color: #fff7e6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tier-meta { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #ffe9b8; }
.tier-badge {
  padding: 2px 10px; border-radius: 999px; font-weight: 800; font-size: 14px;
  background: rgba(255, 209, 102, 0.2); color: #ffd166; font-variant-numeric: tabular-nums;
}
.tier-badge.low { background: rgba(230, 57, 70, 0.35); color: #ffb3ab; }
.tier-meta-label { flex: 1; color: #ffcfc2; }
.add-btn {
  border: 1px solid rgba(255, 209, 102, 0.7); background: rgba(255, 209, 102, 0.14); color: #ffd166;
  border-radius: 999px; padding: 5px 12px; font-size: 13px; font-weight: 700; cursor: pointer; font-family: inherit; white-space: nowrap;
}
.add-btn:hover:not(:disabled) { background: rgba(255, 209, 102, 0.3); }
.add-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.wall-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.name-wall {
  flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-wrap: wrap; align-content: flex-start; gap: 8px; padding-right: 4px;
}
.name-chip {
  display: inline-flex; align-items: center; gap: 5px; padding: 6px 12px; border-radius: 999px;
  font-size: 15px; font-weight: 600; color: #fff7e6; background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 209, 102, 0.25); transition: transform 0.08s ease, background 0.08s ease, border-color 0.08s ease;
}
.name-chip em { font-style: normal; font-size: 11px; opacity: 0.85; }
.name-chip.won { opacity: 0.45; text-decoration: line-through; }
.name-chip.absent { opacity: 0.4; border-style: dashed; }
.name-chip.hot { background: #ffd166; color: #7f1d1d; border-color: #fff3c4; transform: scale(1.08); box-shadow: 0 0 18px rgba(255, 209, 102, 0.6); }

.right-panel { position: relative; min-width: 0; display: flex; flex-direction: column; align-items: center; }
.machine { position: relative; width: min(620px, 100%); aspect-ratio: 520 / 440; flex: none; user-select: none; }
.machine.firing .gear-a { animation: spin 1.1s linear infinite; }
.machine.firing .gear-b { animation: spinBack 0.8s linear infinite; }
.machine.firing .wheel { animation: wobble 0.35s ease-in-out infinite alternate; }
.cannon-svg { width: 100%; height: 100%; display: block; overflow: visible; }
.gear { transform-box: fill-box; transform-origin: center; }
.gear-a { animation: spin 14s linear infinite; }
.gear-b { animation: spinBack 9s linear infinite; }
.muzzle-glow { opacity: 0; transition: opacity 0.2s ease; }
.machine.burst .muzzle-glow { opacity: 1; }
.muzzle-core { transform-box: fill-box; transform-origin: center; }
.machine.burst .muzzle-core { transform: scale(1.8); }

.roller-window {
  position: absolute; left: 36%; top: 47%; width: 34%; height: 17%; transform: rotate(-28deg);
  display: grid; place-items: center; overflow: hidden; box-sizing: border-box;
  border-radius: 12px; border: 3px solid #ffd166; background: #1a0505;
  box-shadow: inset 0 0 18px rgba(0, 0, 0, 0.85), 0 0 16px rgba(255, 209, 102, 0.35);
}
.roller-text {
  width: 100%; text-align: center; font-size: clamp(16px, 2vw, 24px); font-weight: 900; color: #ffd166;
  letter-spacing: 0.04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 0 6px;
}
.roller-text.rolling { filter: blur(0.4px); }

.beam {
  position: absolute; right: 2%; top: 27%; width: 300px; max-width: 55%; height: 16px; z-index: 3;
  background: linear-gradient(90deg, rgba(255, 255, 255, 0), #fff7c2 40%, #ffd166 75%, rgba(255, 209, 102, 0));
  transform-origin: right center; transform: rotate(-24deg); border-radius: 999px; pointer-events: none;
  box-shadow: 0 0 24px 8px rgba(255, 209, 102, 0.55);
  animation: beamPulse 0.5s ease-out forwards;
}
.suck-plate {
  position: absolute; left: -2%; top: 36%; z-index: 5; pointer-events: none;
  animation: suck 1.35s cubic-bezier(0.5, 0, 0.8, 0.4) forwards;
}
.suck-plate-inner {
  display: inline-block; padding: 8px 18px; border-radius: 12px; border: 2px solid #ffd166;
  background: rgba(255, 209, 102, 0.92); color: #7f1d1d; font-weight: 900; font-size: 20px; white-space: nowrap;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.4);
}
.confetti-layer { position: absolute; inset: 0; z-index: 6; pointer-events: none; overflow: visible; }
.confetti-piece {
  position: absolute; left: 78%; top: 44%; display: block;
  animation: confettiFly 1.9s cubic-bezier(0.15, 0.72, 0.32, 1) var(--delay) forwards;
}
@keyframes confettiFly {
  0% { transform: translate(-50%, -50%) translate(0, 0) rotate(0deg) scale(0.6); opacity: 1; }
  70% { opacity: 1; }
  100% { transform: translate(-50%, -50%) translate(var(--dx), var(--dy)) rotate(var(--rot)) scale(1); opacity: 0.9; }
}
@keyframes suck {
  0% { transform: translate(0, 0) scale(1); opacity: 0; }
  15% { opacity: 1; }
  100% { transform: translate(440px, 40px) scale(0.24) rotate(200deg); opacity: 0.15; }
}
@keyframes beamPulse { 0% { opacity: 0; transform: rotate(-24deg) scaleX(0.2); } 35% { opacity: 1; transform: rotate(-24deg) scaleX(1); } 100% { opacity: 0.85; transform: rotate(-24deg) scaleX(1); } }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes spinBack { to { transform: rotate(-360deg); } }
@keyframes wobble { from { transform: translateY(0); } to { transform: translateY(-5px); } }

.fire-bar { display: flex; flex-direction: column; align-items: center; gap: 6px; margin-top: -6px; }
.fire-btn {
  border: 0; cursor: pointer; font-family: inherit; font-size: clamp(22px, 2.4vw, 30px); font-weight: 900;
  letter-spacing: 0.2em; text-indent: 0.2em; padding: 14px 70px; border-radius: 999px; color: #7f1d1d;
  background: linear-gradient(135deg, #ffe29a, #ffd166 55%, #f4a261);
  box-shadow: 0 14px 36px -8px rgba(255, 209, 102, 0.65); transition: transform 0.12s ease, opacity 0.15s ease;
}
.fire-btn:hover:not(:disabled) { transform: translateY(-2px) scale(1.02); }
.fire-btn:active:not(:disabled) { transform: translateY(1px) scale(0.99); }
.fire-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.fire-hint { font-size: 13px; color: #ffcfc2; }
.cs-msg { margin: 10px 0 0; font-size: 16px; color: #ffe9b8; text-align: center; }
.cs-msg.warn { color: #ffb3ab; }

.winner-card {
  position: absolute; z-index: 20; left: 50%; top: 46%; transform: translate(-50%, -50%);
  width: min(620px, 94%); box-sizing: border-box; text-align: center; padding: 26px 28px 24px; border-radius: 26px;
  background: linear-gradient(160deg, #b91c1c 0%, #7f1d1d 60%, #5a1212 100%);
  border: 3px solid #ffd166; box-shadow: 0 30px 80px -18px rgba(0, 0, 0, 0.75), 0 0 60px rgba(255, 209, 102, 0.35);
  overflow: hidden;
}
.wc-glow { position: absolute; inset: -40%; background: radial-gradient(circle at 50% 20%, rgba(255, 209, 102, 0.35), transparent 55%); pointer-events: none; }
.wc-label { position: relative; font-size: 16px; font-weight: 800; letter-spacing: 0.45em; text-indent: 0.45em; color: #ffd166; }
.wc-name {
  position: relative; margin-top: 6px; font-size: clamp(46px, 6vw, 78px); font-weight: 900; line-height: 1.1;
  color: #ffd166; text-shadow: 0 5px 26px rgba(255, 209, 102, 0.55); word-break: break-word;
}
.wc-sub { position: relative; margin-top: 6px; font-size: 18px; color: #ffe9b8; }
.wc-prize { position: relative; margin-top: 14px; font-size: clamp(22px, 2.6vw, 32px); font-weight: 800; color: #fff7e6; }
.wc-level {
  display: inline-block; margin-right: 8px; padding: 3px 12px; border-radius: 999px; font-size: 0.72em;
  background: linear-gradient(135deg, #ffd166, #f4a261); color: #7f1d1d; vertical-align: middle;
}
.wc-remain { position: relative; margin-top: 10px; font-size: 16px; color: #ffe9b8; }
.wc-remain b { color: #ffd166; font-size: 19px; margin-left: 4px; font-variant-numeric: tabular-nums; }
.wc-actions { position: relative; display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin-top: 20px; }
.wc-btn {
  border-radius: 999px; padding: 9px 22px; font-size: 15px; font-weight: 700; cursor: pointer; font-family: inherit;
  border: 1px solid rgba(255, 209, 102, 0.65); background: rgba(0, 0, 0, 0.25); color: #ffe9b8; white-space: nowrap;
}
.wc-btn:hover:not(:disabled) { background: rgba(255, 209, 102, 0.2); }
.wc-btn.danger { border-color: #ff8fa3; color: #ffd7dc; }
.wc-btn.primary { background: linear-gradient(135deg, #ffe29a, #ffd166); color: #7f1d1d; border-color: #ffd166; }
.wc-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.pop-enter-active { animation: cardPop 0.5s cubic-bezier(0.2, 1.4, 0.4, 1); }
.pop-leave-active { transition: opacity 0.2s ease, transform 0.2s ease; }
.pop-leave-to { opacity: 0; transform: translate(-50%, -50%) scale(0.9); }
@keyframes cardPop {
  0% { opacity: 0; transform: translate(-50%, -50%) scale(0.35) rotate(-4deg); }
  65% { opacity: 1; transform: translate(-50%, -50%) scale(1.06) rotate(1deg); }
  100% { opacity: 1; transform: translate(-50%, -50%) scale(1) rotate(0deg); }
}

@media (max-width: 1120px) {
  .cs-stage { grid-template-columns: minmax(0, 1fr); }
  .left-panel { order: 2; }
  .right-panel { order: 1; }
  .tier-panel { max-height: none; }
  .name-wall { max-height: 220px; }
  .head-tools { position: static; margin-top: 6px; }
  .cs-head { gap: 4px; }
}
@media (max-width: 640px) {
  .cannon-screen { padding: 12px 12px 20px; }
  .cannon-screen.embedded { min-height: 640px; }
  .event-title { font-size: 21px; }
  .cs-kicker { font-size: 12px; letter-spacing: 0.4em; }
  .tool-btn { padding: 6px 12px; font-size: 13px; }
  .tier-name { font-size: 16px; }
  .name-chip { font-size: 13px; padding: 5px 10px; }
  .fire-btn { padding: 12px 46px; font-size: 22px; }
  .machine { width: 100%; max-width: 420px; }
  .suck-plate-inner { font-size: 15px; padding: 6px 12px; }
  .roller-text { font-size: 14px; }
  .fire-hint { font-size: 12px; text-align: center; padding: 0 8px; }
  .winner-card { padding: 18px 14px 16px; border-radius: 20px; top: 44%; }
  .wc-name { font-size: 40px; }
  .wc-sub { font-size: 15px; }
  .wc-prize { font-size: 20px; }
  .wc-btn { padding: 8px 14px; font-size: 13.5px; }
  .beam { width: 180px; top: 24%; }
}
</style>
