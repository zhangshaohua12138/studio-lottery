<script setup>
import { computed, onMounted, ref } from 'vue'
import { TYPE_LABEL, api, getDeviceId } from '../api.js'
import WheelCanvas from '../components/WheelCanvas.vue'

/* 手机扫码加入页（免登录 token 链接）：滚动抽奖入池 / 大转盘参与。
   收集信息开：填姓名+手机号加入，按手机号查重（重复加入幂等提示已在名单）；
   收集信息关：免填直接加入，设备标识防重复，显示「匿名·设备编号」。
   大转盘活动加入后可手机自助转盘（按手机号/设备限次，服务端判定）。 */
const props = defineProps({ token: { type: String, required: true } })

const event = ref(null)
const loadError = ref('')
const name = ref('')
const phone = ref('')
const joined = ref(null) // { participant, already }
const message = ref('')
const busy = ref(false)

const collectInfo = computed(() => event.value?.collectInfo !== false)
const isWheel = computed(() => event.value?.type === 'wheel' || event.value?.legacy)
const wheelSectors = computed(() =>
  (event.value?.prizes || []).filter((p) => p.kind === 'thanks' || (p.remaining ?? 0) > 0))

/* 转盘自助转 */
const wheelRef = ref(null)
const wheelSpinning = ref(false)
const wheelResult = ref(null)
const wheelMessage = ref('')

onMounted(async () => {
  try {
    const saved = JSON.parse(localStorage.getItem('studio-lottery-scratch-profile') || '{}')
    name.value = saved.name || ''
    phone.value = saved.phone || ''
  } catch { /* ignore */ }
  try {
    const data = await api.publicEvent(props.token)
    event.value = data.event
    if (data.event?.name) document.title = `${data.event.name} · 扫码加入`
    // 免填活动：本机已加入过则直接恢复显示匿名编号（服务端按设备查重，幂等）
    if (data.event && !data.event.collectInfo && data.event.status === 'open') {
      const flagKey = `studio-lottery-joined-${props.token}`
      if (localStorage.getItem(flagKey)) {
        const r = await api.publicJoin(props.token, { deviceId: getDeviceId() })
        joined.value = r
      }
    }
  } catch (e) {
    loadError.value = e.message
  }
})

async function join() {
  if (collectInfo.value) {
    if (!name.value.trim()) { message.value = '请填写姓名'; return }
    if (!phone.value.trim()) { message.value = '请填写手机号，用于核对中奖与查重'; return }
  }
  busy.value = true
  message.value = ''
  try {
    const data = await api.publicJoin(props.token, collectInfo.value
      ? { name: name.value.trim(), phone: phone.value.trim() }
      : { deviceId: getDeviceId() })
    joined.value = data
    if (collectInfo.value) {
      try {
        localStorage.setItem('studio-lottery-scratch-profile',
          JSON.stringify({ name: name.value.trim(), phone: phone.value.trim() }))
      } catch { /* ignore */ }
    } else {
      try { localStorage.setItem(`studio-lottery-joined-${props.token}`, '1') } catch { /* ignore */ }
    }
  } catch (e) {
    message.value = e.message
  } finally {
    busy.value = false
  }
}

async function spinWheel() {
  if (!joined.value || wheelSpinning.value) return
  wheelSpinning.value = true
  wheelMessage.value = ''
  wheelResult.value = null
  try {
    const p = joined.value.participant
    const data = await api.publicWheel(props.token, {
      self: true,
      participantId: p.id,
      name: collectInfo.value ? p.name : undefined,
      phone: collectInfo.value ? p.phone : undefined,
      deviceId: collectInfo.value ? undefined : getDeviceId(),
    })
    await wheelRef.value?.spinTo(data.prize.id, 5200)
    wheelResult.value = data
    const fresh = await api.publicEvent(props.token).catch(() => null)
    if (fresh) event.value = fresh.event
  } catch (e) {
    wheelMessage.value = e.message
  } finally {
    wheelSpinning.value = false
  }
}
</script>

<template>
  <div class="join-page">
    <div class="card">
      <div class="kicker">{{ event ? TYPE_LABEL[event.type] : '现 场 抽 奖' }}</div>
      <h1>{{ event?.name || '现场抽奖' }}</h1>
      <p v-if="event?.description" class="desc">{{ event.description }}</p>

      <p v-if="loadError" class="msg error">{{ loadError }}</p>
      <template v-else-if="event">
        <p v-if="event.status !== 'open'" class="msg">本场抽奖尚未开启或已经结束</p>

        <template v-else-if="!joined">
          <form v-if="collectInfo" class="form" @submit.prevent="join">
            <label>姓名
              <input v-model="name" maxlength="40" placeholder="请输入姓名" autocomplete="name" />
            </label>
            <label>手机号
              <input v-model="phone" type="tel" maxlength="20" inputmode="tel"
                placeholder="用于核对中奖与查重" autocomplete="tel" />
            </label>
            <button type="submit" class="main-btn" :disabled="busy">
              {{ busy ? '加入中…' : '加入抽奖名单' }}
            </button>
            <p class="hint">填姓名+手机号加入，按手机号查重，重复加入不会重复入池</p>
          </form>
          <div v-else class="form">
            <p class="anon-tip">
              本场免填参与：不用填姓名手机号，点下方按钮直接加入。
              系统按本机设备防重复，加入后显示匿名编号，中奖凭编号领奖。
            </p>
            <button type="button" class="main-btn" :disabled="busy" @click="join">
              {{ busy ? '加入中…' : '免填加入抽奖' }}
            </button>
          </div>
        </template>

        <template v-else>
          <div class="joined-box">
            <div class="joined-emoji">🎉</div>
            <div class="joined-title">{{ joined.already ? '你已在抽奖名单中' : '已加入抽奖名单' }}</div>
            <div class="joined-name">{{ joined.participant.name }}</div>
            <p class="hint">
              <template v-if="joined.participant.deviceCode">
                请记住你的匿名编号，中奖时大屏会显示该编号，凭此页领奖。
              </template>
              <template v-else-if="event.type === 'roll'">
                请留意大屏滚动摇号，抽中会显示你的姓名。
              </template>
              <template v-else>请留意现场开奖结果。</template>
            </p>
          </div>

          <div v-if="isWheel" class="wheel-box">
            <WheelCanvas ref="wheelRef" :prizes="wheelSectors" :size="320" />
            <div v-if="wheelResult" class="wheel-result">
              <template v-if="wheelResult.winner">
                🎉 中了 <b>{{ wheelResult.prize.level }} {{ wheelResult.prize.name }}</b>，
                请凭此页{{ wheelResult.deviceCode ? '的匿名编号' : '' }}到领奖处核对
              </template>
              <template v-else>{{ wheelResult.prize.name }}，再接再厉</template>
            </div>
            <p v-if="wheelMessage" class="msg error">{{ wheelMessage }}</p>
            <button type="button" class="main-btn" :disabled="wheelSpinning" @click="spinWheel">
              {{ wheelSpinning ? '转盘旋转中…' : '开始转盘' }}
            </button>
            <p class="hint">
              每人限转 {{ event.scratchLimit }} 次（{{ collectInfo ? '按手机号' : '按本机设备' }}计数），结果由系统判定
            </p>
          </div>
        </template>
      </template>
      <p v-else class="msg">加载中…</p>
      <p v-if="message" class="msg error">{{ message }}</p>
    </div>
  </div>
</template>

<style scoped>
.join-page {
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
  width: 100%; font-size: 19px; font-weight: 800; letter-spacing: 0.14em; text-indent: 0.14em;
  padding: 15px; border-radius: 999px; color: #fff7e6;
  background: linear-gradient(135deg, #e63946, #c1121f);
  box-shadow: 0 12px 28px -8px rgba(193, 18, 31, 0.65);
}
.main-btn:disabled { opacity: 0.55; }
.hint { color: #7a5230; font-size: 14px; line-height: 1.7; margin: 12px 0 0; text-align: center; }
.anon-tip { color: #7a5230; font-size: 15.5px; line-height: 1.8; margin: 4px 0 0; text-align: center; }
.msg { color: #7a5230; font-size: 15.5px; margin: 18px 0 0; line-height: 1.75; }
.msg.error { color: #c1121f; }
.joined-box {
  margin-top: 18px; padding: 22px 16px; border-radius: 20px;
  border: 2px dashed #e9c46a; background: #fff;
}
.joined-emoji { font-size: 40px; }
.joined-title { font-size: 20px; font-weight: 800; color: #c1121f; margin-top: 6px; }
.joined-name { font-size: 30px; font-weight: 900; color: #7f1d1d; margin-top: 8px; word-break: break-all; }
.wheel-box { margin-top: 22px; }
.wheel-result { font-size: 19px; font-weight: 700; color: #c1121f; margin-top: 14px; line-height: 1.6; }
</style>
