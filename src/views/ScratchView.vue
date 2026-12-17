<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import { api, getDeviceId } from '../api.js'

/* 手机刮刮乐页（扫码免登录）：收集信息开=填姓名+手机号，关=免填直接参与
   （设备标识防重复，显示匿名编号）→ 服务端预判定并封存结果
   → Canvas 刮涂层 → 刮开过半自动向服务端揭晓。每人限刮次数服务端计数。 */
const props = defineProps({ token: { type: String, required: true } })

const event = ref(null)
const loadError = ref('')
const name = ref('')
const phone = ref('')
const phase = ref('form') // form | scratching | revealed
const ticketId = ref('')
const result = ref(null)
const message = ref('')
const busy = ref(false)
const canvasRef = ref(null)
const scratchedPct = ref(0)
const myName = ref('') // 开卡后服务端返回的显示名（收集关时为匿名·设备编号）
const collectInfo = computed(() => event.value?.collectInfo !== false)

onMounted(async () => {
  try {
    const saved = JSON.parse(localStorage.getItem('studio-lottery-scratch-profile') || '{}')
    name.value = saved.name || ''
    phone.value = saved.phone || ''
  } catch { /* ignore */ }
  try {
    const data = await api.publicEvent(props.token)
    event.value = data.event
    if (data.event?.name) document.title = `${data.event.name} · 刮刮乐`
  } catch (e) {
    loadError.value = e.message
  }
})

async function start() {
  if (collectInfo.value) {
    if (!name.value.trim()) {
      message.value = '请填写姓名'
      return
    }
    if (!phone.value.trim()) {
      message.value = '请填写手机号，用于核对中奖与限刮次数'
      return
    }
  }
  busy.value = true
  message.value = ''
  try {
    const data = await api.scratchStart(props.token, collectInfo.value
      ? { name: name.value.trim(), phone: phone.value.trim() }
      : { deviceId: getDeviceId() })
    ticketId.value = data.ticketId
    myName.value = data.name || ''
    if (collectInfo.value) {
      try {
        localStorage.setItem('studio-lottery-scratch-profile',
          JSON.stringify({ name: name.value.trim(), phone: phone.value.trim() }))
      } catch { /* ignore */ }
    }
    phase.value = 'scratching'
    result.value = null
    scratchedPct.value = 0
    await nextTick()
    initCoating()
  } catch (e) {
    message.value = e.message
  } finally {
    busy.value = false
  }
}

/* Canvas 涂层：银灰渐变 + 提示字，手指/鼠标刮除（destination-out） */
function initCoating() {
  const canvas = canvasRef.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(rect.width * dpr)
  canvas.height = Math.round(rect.height * dpr)
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const grad = ctx.createLinearGradient(0, 0, rect.width, rect.height)
  grad.addColorStop(0, '#c0c7d1')
  grad.addColorStop(0.5, '#e8edf3')
  grad.addColorStop(1, '#aab4c2')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, rect.width, rect.height)
  ctx.fillStyle = '#7d90a6'
  ctx.font = 'bold 22px "PingFang SC","Microsoft YaHei",sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('刮 开 看 看', rect.width / 2, rect.height / 2 - 6)
  ctx.font = '14px "PingFang SC","Microsoft YaHei",sans-serif'
  ctx.fillText('用手指涂抹涂层', rect.width / 2, rect.height / 2 + 24)
}

let scratching = false
let lastPos = null
let moveCount = 0
function posOf(e) {
  const rect = canvasRef.value.getBoundingClientRect()
  const point = e.touches?.[0] || e
  return { x: point.clientX - rect.left, y: point.clientY - rect.top }
}
function scratchAt(pos) {
  const canvas = canvasRef.value
  const ctx = canvas.getContext('2d')
  const dpr = window.devicePixelRatio || 1
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.globalCompositeOperation = 'destination-out'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 44
  ctx.beginPath()
  if (lastPos) {
    ctx.moveTo(lastPos.x, lastPos.y)
    ctx.lineTo(pos.x, pos.y)
  } else {
    ctx.moveTo(pos.x, pos.y)
    ctx.lineTo(pos.x + 0.1, pos.y + 0.1)
  }
  ctx.stroke()
  lastPos = pos
}
function measureScratched() {
  const canvas = canvasRef.value
  if (!canvas) return 0
  const ctx = canvas.getContext('2d')
  const { width, height } = canvas
  const step = 8
  const data = ctx.getImageData(0, 0, width, height).data
  let clear = 0
  let total = 0
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      total += 1
      if (data[(y * width + x) * 4 + 3] < 40) clear += 1
    }
  }
  return total ? clear / total : 0
}
function onPointerDown(e) {
  if (phase.value !== 'scratching') return
  scratching = true
  lastPos = null
  scratchAt(posOf(e))
}
function onPointerMove(e) {
  if (!scratching || phase.value !== 'scratching') return
  e.preventDefault()
  scratchAt(posOf(e))
  moveCount += 1
  if (moveCount % 6 === 0) {
    scratchedPct.value = Math.round(measureScratched() * 100)
    if (scratchedPct.value >= 45) reveal()
  }
}
function onPointerUp() {
  scratching = false
  lastPos = null
  if (phase.value === 'scratching') {
    scratchedPct.value = Math.round(measureScratched() * 100)
    if (scratchedPct.value >= 45) reveal()
  }
}

async function reveal() {
  if (phase.value !== 'scratching' || busy.value) return
  busy.value = true
  try {
    const data = await api.scratchReveal(props.token, ticketId.value)
    result.value = data.result
    phase.value = 'revealed'
  } catch (e) {
    message.value = e.message
  } finally {
    busy.value = false
  }
}
function again() {
  phase.value = 'form'
  result.value = null
  ticketId.value = ''
  message.value = ''
}
</script>

<template>
  <div class="scratch-page">
    <div class="card">
      <div class="kicker">刮 刮 乐</div>
      <h1>{{ event?.name || '现场抽奖' }}</h1>
      <p v-if="event?.description" class="desc">{{ event.description }}</p>

      <p v-if="loadError" class="msg error">{{ loadError }}</p>
      <template v-else-if="event">
        <p v-if="event.status !== 'open'" class="msg">本场抽奖尚未开启或已经结束</p>

        <form v-else-if="phase === 'form' && collectInfo" class="form" @submit.prevent="start">
          <label>姓名
            <input v-model="name" maxlength="40" placeholder="请输入姓名" autocomplete="name" />
          </label>
          <label>手机号
            <input v-model="phone" type="tel" maxlength="20" inputmode="tel"
              placeholder="用于核对中奖与限刮次数" autocomplete="tel" />
          </label>
          <button type="submit" class="main-btn" :disabled="busy">
            {{ busy ? '开卡中…' : '开始刮卡' }}
          </button>
          <p class="hint">每人限刮 {{ event.scratchLimit }} 次（按手机号查重），结果由系统判定</p>
        </form>

        <div v-else-if="phase === 'form'" class="form">
          <p class="anon-tip">
            本场免填参与：不用填姓名手机号，点下方按钮直接刮卡。
            系统按本机设备防重复，中奖显示匿名编号，请凭编号领奖。
          </p>
          <button type="button" class="main-btn" :disabled="busy" @click="start">
            {{ busy ? '开卡中…' : '免填开始刮卡' }}
          </button>
          <p class="hint">每台设备限刮 {{ event.scratchLimit }} 次，结果由系统判定</p>
        </div>

        <div v-else class="scratch-area">
          <div class="ticket" :class="{ win: result?.win }">
            <div class="ticket-result">
              <template v-if="phase === 'revealed' && result">
                <template v-if="result.win">
                  <div class="win-emoji">🎉</div>
                  <div class="win-text">恭喜中奖</div>
                  <div class="win-prize">{{ result.level }} {{ result.prizeName }}</div>
                  <div class="win-name">
                    {{ result.name }}，请凭此页{{ result.deviceCode ? '的匿名编号' : '' }}到领奖处核对
                  </div>
                </template>
                <template v-else>
                  <div class="lose-text">谢谢参与</div>
                  <div class="win-name">好运在下一场等你</div>
                </template>
              </template>
              <template v-else>
                <div class="hidden-text">好运藏在涂层下</div>
              </template>
            </div>
            <canvas
              v-if="phase === 'scratching'"
              ref="canvasRef" class="coating"
              @pointerdown="onPointerDown" @pointermove="onPointerMove"
              @pointerup="onPointerUp" @pointerleave="onPointerUp" @pointercancel="onPointerUp"
            />
          </div>
          <p v-if="phase === 'scratching'" class="hint">
            <template v-if="myName">{{ myName }} · </template>
            已刮开 {{ scratchedPct }}%，刮过一半自动开奖
            <button type="button" class="link-btn" :disabled="busy" @click="reveal">直接揭晓</button>
          </p>
          <button v-if="phase === 'revealed'" type="button" class="main-btn" @click="again">
            再刮一张
          </button>
        </div>
      </template>
      <p v-else class="msg">加载中…</p>
      <p v-if="message" class="msg error">{{ message }}</p>
    </div>
  </div>
</template>

<style scoped>
.scratch-page {
  min-height: 100vh; min-height: 100dvh; box-sizing: border-box;
  display: grid; place-items: start center;
  padding: calc(28px + env(safe-area-inset-top)) 16px calc(40px + env(safe-area-inset-bottom));
  font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  background:
    radial-gradient(600px 360px at 50% -8%, rgba(255, 209, 102, 0.35), transparent 60%),
    linear-gradient(165deg, #7f1d1d 0%, #b91c1c 55%, #7f1d1d 100%);
}
.card {
  width: min(440px, 100%); background: #fff7e6; border-radius: 26px;
  padding: 30px 26px 28px; text-align: center; box-sizing: border-box;
  box-shadow: 0 28px 60px -20px rgba(0, 0, 0, 0.55);
}
.kicker { color: #c1121f; letter-spacing: 0.55em; text-indent: 0.55em; font-weight: 800; }
h1 { margin: 10px 0 6px; font-size: 27px; color: #7f1d1d; line-height: 1.3; }
.desc { margin: 0 0 8px; color: #7a5230; font-size: 15px; line-height: 1.7; }
.form { display: grid; gap: 14px; margin-top: 18px; text-align: left; }
.form label { display: grid; gap: 7px; font-size: 15.5px; font-weight: 600; color: #7f1d1d; }
.form input {
  font-size: 17px; padding: 13px 15px; border-radius: 13px; font-family: inherit;
  border: 1.5px solid #f0d9b5; background: #fff; color: #3d2b1f; outline: none;
}
.form input:focus { border-color: #e63946; box-shadow: 0 0 0 3px rgba(230, 57, 70, 0.15); }
.main-btn {
  min-height: 54px; border: 0; cursor: pointer; font-family: inherit; margin-top: 6px;
  font-size: 19px; font-weight: 800; letter-spacing: 0.14em; text-indent: 0.14em;
  padding: 15px; border-radius: 999px; color: #fff7e6;
  background: linear-gradient(135deg, #e63946, #c1121f);
  box-shadow: 0 12px 28px -8px rgba(193, 18, 31, 0.65);
}
.main-btn:disabled { opacity: 0.55; }
.hint { color: #7a5230; font-size: 14px; line-height: 1.7; margin: 12px 0 0; }
.anon-tip { color: #7a5230; font-size: 15.5px; line-height: 1.8; margin: 4px 0 0; text-align: center; }
.link-btn {
  border: 0; background: none; color: #c1121f; font-size: 15px; font-weight: 700; cursor: pointer;
  font-family: inherit; text-decoration: underline; min-height: 44px; padding: 10px 8px;
}
.msg { color: #7a5230; font-size: 15.5px; margin: 18px 0 0; line-height: 1.75; }
.msg.error { color: #c1121f; }
.scratch-area { margin-top: 20px; }
.ticket {
  position: relative; height: 230px; border-radius: 20px; overflow: hidden;
  border: 2px dashed #e9c46a; background: #fff;
}
.ticket.win { background: linear-gradient(160deg, #fff3b0, #ffe29a); }
.ticket-result {
  position: absolute; inset: 0; display: grid; place-content: center; gap: 6px; padding: 18px;
}
.coating {
  position: absolute; inset: 0; width: 100%; height: 100%;
  touch-action: none; cursor: pointer;
}
.hidden-text { font-size: 22px; font-weight: 800; color: #c1121f; letter-spacing: 0.1em; }
.win-emoji { font-size: 44px; }
.win-text { font-size: 20px; font-weight: 800; color: #c1121f; letter-spacing: 0.3em; text-indent: 0.3em; }
.win-prize { font-size: 30px; font-weight: 900; color: #7f1d1d; }
.win-name { color: #7a5230; font-size: 15px; line-height: 1.7; }
.lose-text { font-size: 32px; font-weight: 900; color: #7d90a6; letter-spacing: 0.14em; }
.scratch-area .main-btn { width: 100%; margin-top: 18px; }
</style>
