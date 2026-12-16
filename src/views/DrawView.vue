<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { api } from '../api.js'
import WheelCanvas from '../components/WheelCanvas.vue'

const props = defineProps({ eventId: { type: String, required: true } })
const emit = defineEmits(['unauthorized', 'navigate'])

const event = ref(null)
const prizes = ref([])
const participants = ref([])
const loading = ref(false)
const tab = ref('roll')

const realPrizes = computed(() => prizes.value.filter((p) => p.kind !== 'thanks'))
const wheelSectors = computed(() =>
  prizes.value.filter((p) => p.kind === 'thanks' || (p.remaining ?? 0) > 0))

async function load() {
  loading.value = true
  try {
    const data = await api.getEvent(props.eventId)
    event.value = data.event
    prizes.value = data.prizes
    participants.value = data.participants
    if (!rollPrizeId.value) {
      const first = realPrizes.value.find((p) => p.remaining > 0)
      if (first) rollPrizeId.value = first.id
    }
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  } finally {
    loading.value = false
  }
}
onMounted(load)
function handleErr(e) {
  if (e.status === 401) emit('unauthorized')
  else ElMessage.error(e.message)
}

/* ---------- 摇号滚动 ---------- */
const rollPrizeId = ref('')
const rollCount = ref(1)
const rolling = ref(false)
const rollingName = ref('')
const rollWinners = ref([])
let rollTimer = null

function startRoll() {
  if (!participants.value.length) {
    ElMessage.warning('参与名单为空，先去导入名单')
    return
  }
  if (!rollPrizeId.value) {
    ElMessage.warning('请先选择奖品')
    return
  }
  rollWinners.value = []
  rolling.value = true
  rollTimer = setInterval(() => {
    const p = participants.value[Math.floor(Math.random() * participants.value.length)]
    rollingName.value = p.org ? `${p.name} · ${p.org}` : p.name
  }, 60)
}
async function stopRoll() {
  if (!rolling.value) return
  clearInterval(rollTimer)
  rolling.value = false
  try {
    const data = await api.drawRoll(props.eventId, {
      prizeId: rollPrizeId.value, count: rollCount.value,
    })
    rollWinners.value = data.winners
    rollingName.value = data.winners.map((w) => w.name).join('、')
    ElMessage.success(`抽出 ${data.winners.length} 位中奖者`)
    load()
  } catch (e) {
    handleErr(e)
  }
}
onBeforeUnmount(() => { if (rollTimer) clearInterval(rollTimer) })

/* ---------- 幸运大转盘 ---------- */
const wheelRef = ref(null)
const wheelName = ref('')
const wheelParticipantId = ref('')
const wheelSpinning = ref(false)
const wheelResult = ref(null)

async function spinWheel() {
  const name = wheelName.value.trim()
  if (!name && !wheelParticipantId.value) {
    ElMessage.warning('请填写或选择转盘参与者')
    return
  }
  if (!wheelSectors.value.length) {
    ElMessage.warning('没有可抽的奖品扇区')
    return
  }
  wheelSpinning.value = true
  wheelResult.value = null
  try {
    // 先向服务端判定结果，再动画转到对应扇区
    const data = await api.drawWheel(props.eventId, {
      name, participantId: wheelParticipantId.value || undefined,
    })
    await wheelRef.value?.spinTo(data.prize.id)
    wheelResult.value = data
    prizes.value = data.prizes
    if (data.winner) ElMessage.success(`${data.name} 中了 ${data.prize.name}！`)
    else ElMessage.info(`${data.name}：${data.prize.name}`)
    load()
  } catch (e) {
    handleErr(e)
  } finally {
    wheelSpinning.value = false
  }
}

/* ---------- 刮刮卡翻卡（管理端/大屏点击） ---------- */
const flipCards = ref(Array.from({ length: 9 }, (_, i) => ({ key: i, flipped: false, result: null, busy: false })))
async function flipCard(card) {
  if (card.flipped || card.busy) return
  card.busy = true
  try {
    const data = await api.scratchFlip(props.eventId)
    card.result = data.result
    card.flipped = true
    if (data.result.win) ElMessage.success(`中奖：${data.result.prizeName}`)
    load()
  } catch (e) {
    handleErr(e)
  } finally {
    card.busy = false
  }
}
function resetFlipCards() {
  flipCards.value = Array.from({ length: 9 }, (_, i) => ({ key: Date.now() + i, flipped: false, result: null, busy: false }))
}
</script>

<template>
  <div v-loading="loading">
    <el-alert
      v-if="event && event.status !== 'open'" type="warning" :closable="false" class="block"
      title="本场抽奖已关闭，开启后才能抽奖（活动概览里编辑设置）"
    />
    <el-alert
      v-if="event && !participants.length" type="info" :closable="false" class="block"
      title="参与名单为空：摇号需要先导入名单；转盘可手填姓名；刮卡扫码参与不依赖名单。"
    >
      <el-button size="small" type="primary" @click="emit('navigate', 'participants')">去导入名单</el-button>
    </el-alert>

    <el-card shadow="never">
      <el-tabs v-model="tab">
        <!-- 摇号滚动 -->
        <el-tab-pane label="摇号 / 滚动抽奖" name="roll">
          <div class="controls">
            <el-select v-model="rollPrizeId" placeholder="选择奖品" class="prize-select" :disabled="rolling">
              <el-option
                v-for="p in realPrizes" :key="p.id" :value="p.id"
                :label="`${p.level ? p.level + ' · ' : ''}${p.name}（剩 ${p.remaining}）`"
                :disabled="p.remaining <= 0"
              />
            </el-select>
            <span class="muted small">一次抽</span>
            <el-input-number v-model="rollCount" :min="1" :max="200" :disabled="rolling" />
            <span class="muted small">人</span>
            <span class="muted small">
              {{ event?.allowRepeat ? '允许重复中奖' : '中奖者自动移出奖池' }}
            </span>
          </div>
          <div class="roll-stage" :class="{ rolling }">
            <div v-if="rollWinners.length" class="winner-names">
              <div v-for="w in rollWinners" :key="w.id" class="winner-name">
                🎉 {{ w.name }}<span v-if="w.org" class="winner-org">{{ w.org }}</span>
              </div>
            </div>
            <div v-else class="rolling-name">{{ rollingName || '点击「开始滚动」' }}</div>
          </div>
          <div class="stage-actions">
            <el-button v-if="!rolling" type="primary" size="large" @click="startRoll">开始滚动</el-button>
            <el-button v-else type="danger" size="large" @click="stopRoll">停！</el-button>
          </div>
        </el-tab-pane>

        <!-- 幸运大转盘 -->
        <el-tab-pane label="幸运大转盘" name="wheel">
          <div class="controls center">
            <el-select
              v-model="wheelParticipantId" filterable clearable placeholder="从名单选择参与者（可空）"
              class="prize-select" :disabled="wheelSpinning"
              @change="(id) => { const p = participants.find((x) => x.id === id); if (p) wheelName = p.name }"
            >
              <el-option v-for="p in participants" :key="p.id" :value="p.id"
                :label="p.org ? `${p.name} · ${p.org}` : p.name" />
            </el-select>
            <el-input v-model="wheelName" placeholder="参与者姓名" class="name-input" :disabled="wheelSpinning" />
          </div>
          <WheelCanvas ref="wheelRef" :prizes="wheelSectors" :size="400" />
          <div v-if="wheelResult" class="wheel-result">
            <template v-if="wheelResult.winner">
              🎉 {{ wheelResult.name }} 中了
              <b>{{ wheelResult.prize.level }} {{ wheelResult.prize.name }}</b>
            </template>
            <template v-else>{{ wheelResult.name }}：{{ wheelResult.prize.name }}，再接再厉</template>
          </div>
          <div class="stage-actions">
            <el-button type="primary" size="large" :loading="wheelSpinning" @click="spinWheel">
              {{ wheelSpinning ? '转盘旋转中…' : '开始转盘' }}
            </el-button>
          </div>
          <p class="muted small center-text">扇区角度按奖品权重（默认等于数量）；结果服务端判定。</p>
        </el-tab-pane>

        <!-- 刮刮卡翻卡 -->
        <el-tab-pane label="刮刮卡（翻卡）" name="scratch">
          <p class="muted small">
            点击卡片翻开（结果服务端预判定）。手机扫码刮涂层见活动概览的刮卡二维码，
            每人限刮 {{ event?.scratchLimit }} 次、中奖率 {{ event?.scratchWinRate }}%。
          </p>
          <div class="flip-grid">
            <button
              v-for="card in flipCards" :key="card.key" type="button"
              class="flip-card" :class="{ flipped: card.flipped, win: card.result?.win }"
              @click="flipCard(card)"
            >
              <span v-if="!card.flipped" class="flip-front">刮<br />刮<br />卡</span>
              <span v-else class="flip-back">
                <template v-if="card.result?.win">
                  🎉<br /><b>{{ card.result.level }} {{ card.result.prizeName }}</b>
                </template>
                <template v-else>谢谢参与</template>
              </span>
            </button>
          </div>
          <div class="stage-actions">
            <el-button @click="resetFlipCards">换一批卡片</el-button>
          </div>
        </el-tab-pane>
      </el-tabs>
    </el-card>
  </div>
</template>

<style scoped>
.block { margin-bottom: 14px; }
.controls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 16px; }
.controls.center { justify-content: center; }
.prize-select { width: 280px; max-width: 100%; }
.name-input { width: 180px; }
.roll-stage {
  min-height: 190px; display: grid; place-items: center; text-align: center;
  border-radius: 20px; padding: 28px 18px;
  background: linear-gradient(150deg, #7f1d1d, #b91c1c 55%, #991b1b);
  color: #fff7e6; box-shadow: inset 0 0 60px rgba(0,0,0,.35);
}
.roll-stage.rolling .rolling-name { filter: blur(0.6px); }
.rolling-name { font-size: clamp(30px, 6vw, 54px); font-weight: 800; letter-spacing: 0.04em; }
.winner-names { display: flex; flex-wrap: wrap; gap: 14px 28px; justify-content: center; }
.winner-name { font-size: clamp(24px, 4.5vw, 40px); font-weight: 800; color: #ffd166; }
.winner-org { display: block; font-size: 15px; font-weight: 500; color: #ffe9b8; margin-top: 4px; }
.stage-actions { display: flex; justify-content: center; margin-top: 18px; }
.wheel-result { text-align: center; font-size: 20px; margin-top: 14px; color: #c1121f; }
.center-text { text-align: center; }
.flip-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 14px; max-width: 720px; margin: 8px auto 0;
}
.flip-card {
  aspect-ratio: 3 / 4; border: 0; border-radius: 16px; cursor: pointer;
  font-family: inherit; font-size: 17px; line-height: 1.7; color: #7f1d1d;
  background: linear-gradient(150deg, #ffd166, #f4a261);
  box-shadow: 0 10px 24px -10px rgba(180, 83, 9, 0.55);
  transition: transform 0.35s ease, background 0.35s ease;
}
.flip-card:hover:not(.flipped) { transform: translateY(-4px) rotate(-1deg); }
.flip-card.flipped { background: #fff7e6; transform: rotateY(360deg); cursor: default; color: #7d90a6; }
.flip-card.flipped.win { background: linear-gradient(150deg, #e63946, #c1121f); color: #ffd166; }
.flip-front { font-weight: 800; letter-spacing: 0.3em; }
</style>
