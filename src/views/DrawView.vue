<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { HONGBAO_STATE_LABEL, api, fmtMoney, hongbaoUrl, screenUrl } from '../api.js'
import WheelCanvas from '../components/WheelCanvas.vue'
import PacketRain from '../components/PacketRain.vue'
import ConfettiCannon from '../components/ConfettiCannon.vue'

const props = defineProps({ eventId: { type: String, required: true } })
const emit = defineEmits(['unauthorized', 'navigate', 'event-updated'])

const event = ref(null)
const prizes = ref([])
const participants = ref([])
const loading = ref(false)
const tab = ref('roll')

const realPrizes = computed(() => prizes.value.filter((p) => p.kind !== 'thanks'))
const wheelSectors = computed(() =>
  prizes.value.filter((p) => p.kind === 'thanks' || (p.remaining ?? 0) > 0))
/* 玩法由活动类型决定；存量活动保留三种玩法页签 */
const visibleModes = computed(() =>
  event.value?.legacy ? ['roll', 'wheel', 'scratch'] : [event.value?.type || 'roll'])
const isHongbao = computed(() => event.value?.type === 'hongbao')
const isConfetti = computed(() => event.value?.type === 'confetti')
let tabInitialized = false

async function load() {
  loading.value = true
  try {
    const data = await api.getEvent(props.eventId)
    event.value = data.event
    prizes.value = data.prizes
    participants.value = data.participants
    emit('event-updated', data.event)
    if (data.event.type === 'hongbao') await loadHongbao()
    if (!tabInitialized) {
      tab.value = data.event.type || 'roll'
      tabInitialized = true
    }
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
onBeforeUnmount(() => {
  if (rollTimer) clearInterval(rollTimer)
  if (hbPollTimer) clearInterval(hbPollTimer)
  if (hbClockTimer) clearInterval(hbClockTimer)
})

/* ---------- 红包雨控制台 ---------- */
const hb = ref(null) // { hongbao, ranking, records, stats }
const hbNow = ref(Date.now())
const hbBusy = ref(false)
let hbPollTimer = null
let hbClockTimer = null
const hbRemainSec = computed(() => {
  if (!hb.value?.hongbao?.endsAt) return null
  return Math.max(0, Math.ceil((hb.value.hongbao.endsAt - hbNow.value) / 1000))
})
async function loadHongbao() {
  try {
    const data = await api.hongbaoAdmin(props.eventId)
    hb.value = data
    hbNow.value = data.hongbao.serverNow
    if (!hbPollTimer) {
      hbPollTimer = setInterval(loadHongbao, 1000)
      hbClockTimer = setInterval(() => { hbNow.value += 250 }, 250)
    }
  } catch (e) {
    handleErr(e)
  }
}
async function hbAction(action) {
  if (action === 'reset') {
    try {
      await ElMessageBox.confirm(
        '重置红包雨：保留本活动、二维码和已加入名单（不用重新扫码），只清空抢包记录并恢复红包池。确定重置吗？',
        '重置红包雨', { type: 'warning', confirmButtonText: '重置', cancelButtonText: '取消' },
      )
    } catch { return }
  }
  if (action === 'end') {
    try {
      await ElMessageBox.confirm('提前结束本场红包雨？结束后手机不能再抢，可重置再来一轮。',
        '结束红包雨', { type: 'warning', confirmButtonText: '结束', cancelButtonText: '取消' })
    } catch { return }
  }
  hbBusy.value = true
  try {
    const fn = { start: api.hongbaoStart, end: api.hongbaoEnd, reset: api.hongbaoReset }[action]
    const data = await fn(props.eventId)
    hb.value = data
    hbNow.value = data.hongbao.serverNow
    ElMessage.success({ start: '红包雨开始！', end: '本场已结束', reset: '已重置，名单与二维码不变' }[action])
    load()
  } catch (e) {
    handleErr(e)
  } finally {
    hbBusy.value = false
  }
}

/* ---------- 幸运大转盘 ---------- */
const wheelRef = ref(null)
const wheelName = ref('')
const wheelPhone = ref('')
const wheelParticipantId = ref('')
const wheelSpinning = ref(false)
const wheelResult = ref(null)

async function spinWheel() {
  const name = wheelName.value.trim()
  if (event.value?.collectInfo && !name && !wheelParticipantId.value) {
    ElMessage.warning('本场收集信息，请填写或选择转盘参与者')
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
      name,
      phone: wheelPhone.value.trim() || undefined,
      participantId: wheelParticipantId.value || undefined,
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
      v-if="event && !isHongbao && !participants.length && visibleModes.includes('roll')" type="info" :closable="false" class="block"
      :title="event.collectInfo
        ? '参与名单为空：先导入名单，或让参会者扫「活动概览」的加入码填姓名+手机号入池。'
        : '参与名单为空：先导入名单，或让参会者扫「活动概览」的加入码免填入池（匿名编号）。'"
    >
      <el-button size="small" type="primary" @click="emit('navigate', 'participants')">去导入名单</el-button>
    </el-alert>

    <!-- 红包雨控制台：开始/结束/重置 + 实时战况 -->
    <el-card v-if="isHongbao" shadow="never">
      <div v-if="hb" class="hb-console">
        <div class="hb-stage">
          <PacketRain :active="hb.hongbao.state === 'running'" :density="26" />
          <PacketRain v-if="hb.hongbao.state !== 'running'" :active="true" :density="8" slow />
          <div class="hb-stage-inner">
            <div class="hb-state">{{ HONGBAO_STATE_LABEL[hb.hongbao.state] }}</div>
            <div v-if="hb.hongbao.state === 'running'" class="hb-countdown">{{ hbRemainSec }}<small>秒</small></div>
            <div v-else-if="hb.hongbao.state === 'waiting'" class="hb-waiting">
              {{ hb.hongbao.durationSec }} 秒 · {{ hb.hongbao.total }} 个红包 ·
              {{ fmtMoney(hb.hongbao.minYuan, hb.hongbao.unit) }}~{{ fmtMoney(hb.hongbao.maxYuan, hb.hongbao.unit) }}
              <template v-if="hb.hongbao.prizeCount">· {{ hb.hongbao.prizeCount }} 个「{{ hb.hongbao.prizeName }}」大奖</template>
            </div>
            <div v-else class="hb-waiting">本场结束，可重置再来一轮（名单与二维码不变）</div>
            <div class="hb-stats">
              <span>已加入 <b>{{ hb.hongbao.playerCount }}</b> 人</span>
              <span>红包剩余 <b>{{ hb.hongbao.remaining }}</b> 个</span>
              <span>已抢 <b>{{ hb.hongbao.grabbedCount }}</b> 个 · {{ fmtMoney(hb.hongbao.grabbedTotal, hb.hongbao.unit) }}</span>
            </div>
          </div>
        </div>
        <div class="stage-actions hb-actions">
          <el-button
            v-if="hb.hongbao.state === 'waiting'" type="danger" size="large"
            :loading="hbBusy" @click="hbAction('start')"
          >开始红包雨</el-button>
          <el-button
            v-if="hb.hongbao.state === 'running'" type="warning" size="large"
            :loading="hbBusy" @click="hbAction('end')"
          >提前结束</el-button>
          <el-button size="large" :loading="hbBusy" @click="hbAction('reset')">重置（保留名单/二维码）</el-button>
          <el-button size="large" tag="a" :href="screenUrl(event.token)" target="_blank" rel="noopener">打开大屏</el-button>
          <el-button size="large" tag="a" :href="hongbaoUrl(event.token)" target="_blank" rel="noopener">打开手机抢包页</el-button>
        </div>
        <p class="muted small center-text">
          先在大屏投屏等待页让参会者扫码加入，人齐后点「开始红包雨」；到时或抢完自动结束。
          {{ event.collectInfo ? '本场收集信息，抢包按手机号认人、每人限抢 ' + hb.hongbao.maxPer + ' 个。' : '本场免填参与，抢包按设备认人、每台设备限抢 ' + hb.hongbao.maxPer + ' 个，记录显示匿名编号。' }}
        </p>
        <div class="hb-live-grid">
          <div class="hb-panel">
            <div class="hb-panel-title">实时排行榜</div>
            <el-empty v-if="!hb.ranking.length" description="还没人抢到" :image-size="56" />
            <ol v-else class="hb-rank">
              <li v-for="(r, i) in hb.ranking.slice(0, 10)" :key="i">
                <span class="hb-rank-no">{{ i + 1 }}</span>
                <span class="hb-rank-name">{{ r.name }}<em v-if="r.prizes.length">🏆{{ r.prizes.join('、') }}</em></span>
                <span class="muted small">{{ r.count }} 个</span>
                <b>{{ fmtMoney(r.total, hb.hongbao.unit) }}</b>
              </li>
            </ol>
          </div>
          <div class="hb-panel">
            <div class="hb-panel-title">最近抢到</div>
            <el-empty v-if="!hb.records.length" description="暂无记录" :image-size="56" />
            <ul v-else class="hb-recent">
              <li v-for="r in hb.records.slice(0, 10)" :key="r.id">
                <span>{{ r.name }}</span>
                <b>{{ fmtMoney(r.amount, hb.hongbao.unit) }}</b>
                <el-tag v-if="r.prize" type="danger" round size="small">🏆{{ r.prize }}</el-tag>
              </li>
            </ul>
          </div>
        </div>
      </div>
      <el-empty v-else description="加载红包雨状态中…" :image-size="70" />
    </el-card>

    <!-- 礼花炮大屏玩法（与管理端同一套，token 直连服务端） -->
    <el-card v-if="isConfetti && event" shadow="never" class="confetti-card">
      <ConfettiCannon :token="event.token" embedded />
    </el-card>

    <el-card v-else-if="!isHongbao" shadow="never">
      <el-tabs v-model="tab" :class="{ 'single-mode': visibleModes.length === 1 }">
        <!-- 滚动抽奖（摇号） -->
        <el-tab-pane v-if="visibleModes.includes('roll')" label="滚动抽奖（摇号）" name="roll">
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

        <!-- 大转盘 -->
        <el-tab-pane v-if="visibleModes.includes('wheel')" label="大转盘" name="wheel">
          <div class="controls center">
            <el-select
              v-model="wheelParticipantId" filterable clearable placeholder="从名单选择参与者（可空）"
              class="prize-select" :disabled="wheelSpinning"
              @change="(id) => { const p = participants.find((x) => x.id === id); if (p) { wheelName = p.name; wheelPhone = p.phone || '' } }"
            >
              <el-option v-for="p in participants" :key="p.id" :value="p.id"
                :label="p.org ? `${p.name} · ${p.org}` : p.name" />
            </el-select>
            <el-input
              v-model="wheelName" class="name-input" :disabled="wheelSpinning"
              :placeholder="event?.collectInfo ? '参与者姓名' : '免填：留空以匿名编号转'"
            />
            <el-input
              v-if="event?.collectInfo" v-model="wheelPhone" class="name-input"
              placeholder="手机号（核对/查重，可空）" :disabled="wheelSpinning"
            />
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
          <p class="muted small center-text">
            扇区角度按奖品权重（默认等于数量）；结果服务端判定。
            {{ event?.collectInfo
              ? '参会者也可扫加入码后手机自助转（按手机号限次）。'
              : '参会者也可扫加入码免填后手机自助转（按设备限次，匿名编号）。' }}
          </p>
        </el-tab-pane>

        <!-- 刮刮乐翻卡 -->
        <el-tab-pane v-if="visibleModes.includes('scratch')" label="刮刮乐（翻卡）" name="scratch">
          <p class="muted small">
            点击卡片翻开（结果服务端预判定）。手机扫码刮涂层见活动概览的刮卡二维码，
            {{ event?.collectInfo ? '填姓名+手机号参与' : '免填参与（设备防重复）' }}，
            每人限刮 {{ event?.scratchLimit }} 次、中奖率 {{ event?.scratchWinRate }}%。
          </p>
          <div class="flip-grid">
            <button
              v-for="card in flipCards" :key="card.key" type="button"
              class="flip-card" :class="{ flipped: card.flipped, win: card.result?.win }"
              @click="flipCard(card)"
            >
              <span v-if="!card.flipped" class="flip-front">刮<br />刮<br />乐</span>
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
.confetti-card :deep(.el-card__body) { padding: 0; }
/* 单玩法活动不显示页签头，玩法页即类型本身 */
.single-mode :deep(.el-tabs__header) { display: none; }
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
/* 红包雨控制台 */
.hb-stage {
  position: relative; overflow: hidden; border-radius: 20px; min-height: 240px;
  background: linear-gradient(165deg, #8f1409 0%, #b81f16 52%, #7c1007 100%);
  color: #fff3d6; text-align: center;
}
.hb-stage-inner { position: relative; z-index: 2; padding: 34px 20px 28px; pointer-events: none; }
.hb-state { font-size: 15px; font-weight: 700; letter-spacing: 0.5em; text-indent: 0.5em; color: #ffd873; }
.hb-countdown { font-size: clamp(56px, 10vw, 88px); font-weight: 900; color: #ffd873; line-height: 1.1; font-variant-numeric: tabular-nums; }
.hb-countdown small { font-size: 0.32em; margin-left: 4px; }
.hb-waiting { font-size: clamp(19px, 3vw, 26px); font-weight: 800; color: #fff8ec; margin: 18px 0 6px; line-height: 1.6; }
.hb-stats { display: flex; justify-content: center; gap: 14px 34px; flex-wrap: wrap; margin-top: 16px; font-size: 15px; color: #ffe9bd; }
.hb-stats b { color: #ffd873; font-size: 19px; }
.hb-actions { flex-wrap: wrap; gap: 10px; }
.hb-live-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr)); gap: 16px; margin-top: 18px; }
.hb-panel { border: 1px solid #e8f1fd; border-radius: 16px; padding: 16px 18px; background: rgba(255, 255, 255, 0.85); }
.hb-panel-title { font-weight: 700; margin-bottom: 10px; color: #1d2b3a; }
.hb-rank, .hb-recent { list-style: none; margin: 0; padding: 0; }
.hb-rank li, .hb-recent li {
  display: flex; align-items: center; gap: 10px; padding: 7px 0;
  border-bottom: 1px dashed #e8f1fd; font-size: 14.5px;
}
.hb-rank li:last-child, .hb-recent li:last-child { border-bottom: none; }
.hb-rank-no {
  flex: none; width: 24px; height: 24px; display: grid; place-items: center;
  border-radius: 50%; background: #ffe3e0; color: #d92d20; font-weight: 800; font-size: 13px;
}
.hb-rank-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hb-rank-name em { font-style: normal; color: #d92d20; font-size: 12.5px; margin-left: 8px; }
.hb-recent li span:first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
