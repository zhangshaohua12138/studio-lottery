<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { TYPE_LABEL, api } from '../api.js'
import WheelCanvas from '../components/WheelCanvas.vue'
import HongbaoBoard from '../components/HongbaoBoard.vue'
import ConfettiCannon from '../components/ConfettiCannon.vue'

/* 大屏页（免登录 token 链接）：深色喜庆大字，玩法由活动类型决定
   （存量活动保留三种玩法页签；红包雨走 HongbaoBoard 飘红包大屏）；
   中奖名单含匿名编号，结果全部服务端判定。 */
const props = defineProps({ token: { type: String, required: true } })

const event = ref(null)
const error = ref('')
const mode = ref('roll')
let pollTimer = null

const realPrizes = computed(() => (event.value?.prizes || []).filter((p) => p.kind !== 'thanks'))
const wheelSectors = computed(() =>
  (event.value?.prizes || []).filter((p) => p.kind === 'thanks' || (p.remaining ?? 0) > 0))
const closed = computed(() => event.value && event.value.status !== 'open')
const visibleModes = computed(() =>
  event.value?.legacy ? ['roll', 'wheel', 'scratch'] : [event.value?.type || 'roll'])
let modeInitialized = false

async function load() {
  try {
    const data = await api.publicEvent(props.token)
    event.value = data.event
    error.value = ''
    if (!modeInitialized) {
      mode.value = data.event.type || 'roll'
      modeInitialized = true
    }
    if (!rollPrizeId.value) {
      const first = realPrizes.value.find((p) => p.remaining > 0)
      if (first) rollPrizeId.value = first.id
    }
  } catch (e) {
    error.value = e.message
  }
}
onMounted(() => {
  load()
  pollTimer = setInterval(() => { if (!rolling.value && !wheelSpinning.value) load() }, 5000)
})
onBeforeUnmount(() => {
  clearInterval(pollTimer)
  if (rollTimer) clearInterval(rollTimer)
})

/* 摇号 */
const rollPrizeId = ref('')
const rollCount = ref(1)
const rolling = ref(false)
const rollingName = ref('')
const rollWinners = ref([])
const rollMsg = ref('')
let rollTimer = null

function startRoll() {
  const people = event.value?.participants || []
  if (!people.length) { rollMsg.value = '参与名单为空，请先在管理端导入名单'; return }
  if (!rollPrizeId.value) { rollMsg.value = '请先选择奖品'; return }
  rollMsg.value = ''
  rollWinners.value = []
  rolling.value = true
  rollTimer = setInterval(() => {
    const p = people[Math.floor(Math.random() * people.length)]
    rollingName.value = p.org ? `${p.name} · ${p.org}` : p.name
  }, 60)
}
async function stopRoll() {
  if (!rolling.value) return
  clearInterval(rollTimer)
  rolling.value = false
  try {
    const data = await api.publicRoll(props.token, {
      prizeId: rollPrizeId.value, count: rollCount.value,
    })
    rollWinners.value = data.winners
    rollingName.value = ''
    load()
  } catch (e) {
    rollMsg.value = e.message
    rollingName.value = ''
  }
}

/* 转盘 */
const wheelRef = ref(null)
const wheelName = ref('')
const wheelSpinning = ref(false)
const wheelResult = ref(null)
const wheelMsg = ref('')

async function spinWheel() {
  if (event.value?.collectInfo && !wheelName.value.trim()) {
    wheelMsg.value = '本场收集信息，请先输入参与者姓名'
    return
  }
  wheelMsg.value = ''
  wheelResult.value = null
  wheelSpinning.value = true
  try {
    const data = await api.publicWheel(props.token, { name: wheelName.value.trim() })
    await wheelRef.value?.spinTo(data.prize.id, 6000)
    wheelResult.value = data
    load()
  } catch (e) {
    wheelMsg.value = e.message
  } finally {
    wheelSpinning.value = false
  }
}

/* 翻卡 */
const flipCards = ref(Array.from({ length: 8 }, (_, i) => ({ key: i, flipped: false, result: null, busy: false })))
const flipMsg = ref('')
async function flipCard(card) {
  if (card.flipped || card.busy) return
  card.busy = true
  flipMsg.value = ''
  try {
    const data = await api.publicScratchFlip(props.token)
    card.result = data.result
    card.flipped = true
    load()
  } catch (e) {
    flipMsg.value = e.message
  } finally {
    card.busy = false
  }
}
function resetFlip() {
  flipCards.value = Array.from({ length: 8 }, (_, i) => ({ key: Date.now() + i, flipped: false, result: null, busy: false }))
}
</script>

<template>
  <HongbaoBoard v-if="event?.type === 'hongbao'" :token="token" />
  <ConfettiCannon v-else-if="event?.type === 'confetti'" :token="token" />
  <div v-else class="screen">
    <div class="lanterns" aria-hidden="true"><span v-for="i in 7" :key="i" class="lantern">福</span></div>
    <div v-if="error" class="screen-error">{{ error }}</div>
    <template v-else-if="event">
      <header class="screen-head">
        <div class="kicker">{{ TYPE_LABEL[event.type] || '现 场 抽 奖' }}</div>
        <h1>{{ event.name }}</h1>
        <p v-if="event.description" class="desc">{{ event.description }}</p>
        <p v-if="closed" class="closed-tip">本场抽奖尚未开启或已经结束</p>
      </header>

      <nav class="mode-tabs">
        <button v-if="visibleModes.includes('roll')" :class="{ active: mode === 'roll' }" @click="mode = 'roll'">滚动抽奖</button>
        <button v-if="visibleModes.includes('wheel')" :class="{ active: mode === 'wheel' }" @click="mode = 'wheel'">大转盘</button>
        <button v-if="visibleModes.includes('scratch')" :class="{ active: mode === 'scratch' }" @click="mode = 'scratch'">刮刮乐翻卡</button>
        <button :class="{ active: mode === 'winners' }" @click="mode = 'winners'">
          中奖名单（{{ event.winners.length }}）
        </button>
      </nav>

      <!-- 摇号 -->
      <section v-if="mode === 'roll'" class="stage">
        <div class="controls">
          <select v-model="rollPrizeId" :disabled="rolling">
            <option value="" disabled>选择奖品</option>
            <option v-for="p in realPrizes" :key="p.id" :value="p.id" :disabled="p.remaining <= 0">
              {{ p.level ? `${p.level} · ` : '' }}{{ p.name }}（剩 {{ p.remaining }}）
            </option>
          </select>
          <label>一次抽
            <input v-model.number="rollCount" type="number" min="1" max="200" :disabled="rolling" /> 人
          </label>
        </div>
        <div class="roll-box">
          <div v-if="rollWinners.length" class="winner-names">
            <div v-for="w in rollWinners" :key="w.id" class="winner-name">
              🎉 {{ w.name }}<span v-if="w.org" class="winner-org">{{ w.org }}</span>
            </div>
          </div>
          <div v-else class="rolling-name">{{ rollingName || '准备开始' }}</div>
        </div>
        <p v-if="rollMsg" class="msg">{{ rollMsg }}</p>
        <button v-if="!rolling" class="big-btn" :disabled="closed" @click="startRoll">开始滚动</button>
        <button v-else class="big-btn stop" @click="stopRoll">停！</button>
      </section>

      <!-- 转盘 -->
      <section v-else-if="mode === 'wheel'" class="stage">
        <div class="controls">
          <input
            v-model="wheelName" class="name-input" :disabled="wheelSpinning"
            :placeholder="event.collectInfo ? '参与者姓名' : '免填：留空以匿名编号转'"
          />
        </div>
        <WheelCanvas ref="wheelRef" :prizes="wheelSectors" :size="520" dark />
        <div v-if="wheelResult" class="wheel-result">
          <template v-if="wheelResult.winner">
            🎉 {{ wheelResult.name }} 中了 <b>{{ wheelResult.prize.level }} {{ wheelResult.prize.name }}</b>
          </template>
          <template v-else>{{ wheelResult.name }}：{{ wheelResult.prize.name }}</template>
        </div>
        <p v-if="wheelMsg" class="msg">{{ wheelMsg }}</p>
        <button class="big-btn" :disabled="closed || wheelSpinning" @click="spinWheel">
          {{ wheelSpinning ? '旋转中…' : '开始转盘' }}
        </button>
      </section>

      <!-- 翻卡 -->
      <section v-else-if="mode === 'scratch'" class="stage">
        <div class="flip-grid">
          <button
            v-for="card in flipCards" :key="card.key" type="button"
            class="flip-card" :class="{ flipped: card.flipped, win: card.result?.win }"
            :disabled="closed" @click="flipCard(card)"
          >
            <span v-if="!card.flipped">刮刮乐</span>
            <span v-else-if="card.result?.win">🎉<br /><b>{{ card.result.level }} {{ card.result.prizeName }}</b></span>
            <span v-else>谢谢参与</span>
          </button>
        </div>
        <p v-if="flipMsg" class="msg">{{ flipMsg }}</p>
        <button class="big-btn ghost" @click="resetFlip">换一批</button>
      </section>

      <!-- 中奖名单 -->
      <section v-else class="stage">
        <div v-if="!event.winners.length" class="empty">还没有中奖记录，好运马上就来</div>
        <div v-else class="winner-wall">
          <div v-for="w in event.winners" :key="w.id" class="wall-item">
            <span class="wall-name">{{ w.name }}</span>
            <span v-if="w.org" class="wall-org">{{ w.org }}</span>
            <span class="wall-prize">{{ w.level ? `${w.level} · ` : '' }}{{ w.prizeName }}</span>
          </div>
        </div>
      </section>

      <footer class="screen-foot">
        参与 {{ event.stats.participantCount }} 人 · 奖品剩余 {{ event.stats.remainingPrize }} 份 · 已中奖 {{ event.stats.winnerCount }} 人
      </footer>
    </template>
    <div v-else class="screen-error">加载中…</div>
  </div>
</template>

<style scoped>
.screen {
  min-height: 100vh; min-height: 100dvh; box-sizing: border-box;
  padding: 28px 24px 36px; color: #fff7e6; text-align: center;
  font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  background:
    radial-gradient(900px 500px at 50% -10%, rgba(255, 209, 102, 0.28), transparent 60%),
    radial-gradient(700px 500px at 8% 110%, rgba(230, 57, 70, 0.35), transparent 60%),
    radial-gradient(700px 500px at 92% 110%, rgba(230, 57, 70, 0.3), transparent 60%),
    linear-gradient(165deg, #450a0a 0%, #7f1d1d 45%, #450a0a 100%);
}
.lanterns { display: flex; justify-content: space-around; max-width: 1100px; margin: 0 auto; }
.lantern {
  width: 44px; height: 52px; display: grid; place-items: center;
  background: radial-gradient(circle at 50% 40%, #ff6b6b, #c1121f);
  border-radius: 50% / 55%; color: #ffd166; font-weight: 800; font-size: 20px;
  box-shadow: 0 0 28px rgba(255, 107, 107, 0.65);
  animation: sway 3.2s ease-in-out infinite alternate; transform-origin: top center;
}
.lantern:nth-child(even) { animation-delay: 0.8s; }
@keyframes sway { from { transform: rotate(-4deg); } to { transform: rotate(4deg); } }
.screen-head { margin-top: 18px; }
.kicker { color: #ffd166; letter-spacing: 0.6em; text-indent: 0.6em; font-weight: 700; }
.screen-head h1 {
  margin: 10px 0 6px; font-size: clamp(34px, 6vw, 64px); font-weight: 900;
  color: #ffd166; text-shadow: 0 4px 30px rgba(255, 209, 102, 0.45);
}
.desc { color: #ffe9b8; font-size: 18px; margin: 0; }
.closed-tip { color: #ffb3ab; font-size: 17px; }
.mode-tabs { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; margin: 26px 0 8px; }
.mode-tabs button {
  border: 1px solid rgba(255, 209, 102, 0.55); background: rgba(0, 0, 0, 0.25);
  color: #ffe9b8; border-radius: 999px; padding: 10px 24px; font-size: 17px;
  cursor: pointer; font-family: inherit;
}
.mode-tabs button.active { background: linear-gradient(135deg, #ffd166, #f4a261); color: #7f1d1d; font-weight: 800; }
.stage { max-width: 1100px; margin: 18px auto 0; }
.controls { display: flex; gap: 14px; justify-content: center; align-items: center; flex-wrap: wrap; margin-bottom: 18px; font-size: 17px; }
.controls select, .controls input {
  font-size: 17px; padding: 9px 14px; border-radius: 12px; border: 1px solid rgba(255,209,102,.6);
  background: rgba(0,0,0,.35); color: #fff7e6; font-family: inherit;
}
.controls input[type="number"] { width: 72px; }
.name-input { width: 240px; text-align: center; }
.roll-box {
  min-height: 260px; display: grid; place-items: center; padding: 30px 20px;
  border: 2px solid rgba(255, 209, 102, 0.65); border-radius: 28px;
  background: rgba(0, 0, 0, 0.32); box-shadow: inset 0 0 80px rgba(0,0,0,.45), 0 0 40px rgba(255,209,102,.15);
}
.rolling-name { font-size: clamp(40px, 8vw, 84px); font-weight: 900; letter-spacing: 0.04em; }
.winner-names { display: flex; flex-wrap: wrap; gap: 18px 40px; justify-content: center; }
.winner-name { font-size: clamp(32px, 5.5vw, 58px); font-weight: 900; color: #ffd166; }
.winner-org { display: block; font-size: 18px; font-weight: 500; color: #ffe9b8; margin-top: 4px; }
.big-btn {
  margin-top: 24px; border: 0; cursor: pointer; font-family: inherit;
  font-size: 26px; font-weight: 900; letter-spacing: 0.12em; text-indent: 0.12em;
  padding: 16px 64px; border-radius: 999px; color: #7f1d1d;
  background: linear-gradient(135deg, #ffe29a, #ffd166 55%, #f4a261);
  box-shadow: 0 14px 36px -8px rgba(255, 209, 102, 0.65);
}
.big-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.big-btn.stop { background: linear-gradient(135deg, #ff8fa3, #e63946); color: #fff; }
.big-btn.ghost { background: transparent; color: #ffd166; border: 1px solid rgba(255,209,102,.6); box-shadow: none; font-size: 18px; padding: 12px 40px; }
.msg { color: #ffb3ab; font-size: 18px; margin: 16px 0 0; }
.wheel-result { font-size: clamp(24px, 4vw, 38px); font-weight: 800; color: #ffd166; margin-top: 16px; }
.flip-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 18px; }
.flip-card {
  aspect-ratio: 4 / 3; border: 0; border-radius: 20px; cursor: pointer; font-family: inherit;
  font-size: 26px; font-weight: 800; letter-spacing: 0.2em; color: #7f1d1d;
  background: linear-gradient(150deg, #ffd166, #f4a261);
  box-shadow: 0 16px 34px -12px rgba(0,0,0,.6); transition: transform .35s ease, background .35s ease;
}
.flip-card:hover:not(.flipped) { transform: translateY(-5px) rotate(-1deg); }
.flip-card.flipped { background: rgba(0,0,0,.35); color: #ffe9b8; transform: rotateY(360deg); cursor: default; letter-spacing: 0; }
.flip-card.flipped.win { background: linear-gradient(150deg, #e63946, #c1121f); color: #ffd166; }
.empty { font-size: 24px; color: #ffe9b8; padding: 60px 0; }
.winner-wall { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; text-align: left; }
.wall-item {
  display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap;
  border: 1px solid rgba(255,209,102,.45); border-radius: 16px; padding: 14px 18px;
  background: rgba(0,0,0,.3);
}
.wall-name { font-size: 24px; font-weight: 800; }
.wall-org { color: #ffe9b8; font-size: 15px; }
.wall-prize { margin-left: auto; color: #ffd166; font-weight: 700; }
.screen-foot { margin-top: 34px; color: rgba(255,233,184,.75); font-size: 15px; }
.screen-error { padding: 120px 20px; font-size: 22px; color: #ffe9b8; }
</style>
