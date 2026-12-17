<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api, fmtMoney, getDeviceId } from '../api.js'
import PacketRain from '../components/PacketRain.vue'

/* 红包雨手机抢包页（免登录 token 链接）：
   收集信息开：填姓名+手机号加入（查重），抢包按手机号认人；
   收集信息关：免填一键加入，设备标识防重复，显示「匿名·设备编号」。
   等待/进行中点落下的红包抢（金额飘字+大奖提示+震动）/结束看排名，判定全在服务端。 */
const props = defineProps({ token: { type: String, required: true } })

const state = ref(null)
const me = ref(null)
const error = ref('')
const name = ref('')
const phone = ref('')
const joining = ref(false)
const floats = ref([])
const toast = ref('')
const soundOn = ref(false)
const now = ref(Date.now())
let pollTimer = null
let clockTimer = null
let toastTimer = null
let audioCtx = null

const collectInfo = computed(() => state.value?.collectInfo !== false)
const joined = computed(() => Boolean(me.value))
const remainSec = computed(() => {
  if (!state.value?.endsAt) return null
  return Math.max(0, Math.ceil((state.value.endsAt - now.value) / 1000))
})

function identity() {
  return collectInfo.value
    ? { name: name.value.trim(), phone: phone.value.trim() }
    : { deviceId: getDeviceId() }
}
function hasIdentity() {
  return collectInfo.value ? Boolean(phone.value.trim()) : Boolean(getDeviceId())
}

async function loadState() {
  try {
    if (state.value && joined.value && hasIdentity()) {
      try {
        const d = await api.publicHongbaoMe(props.token, identity())
        me.value = d.player
        state.value = d.state
        now.value = d.state.serverNow
        error.value = ''
        return
      } catch (e) {
        if (e.code !== 'NOT_JOINED') throw e
        me.value = null // 名单被清/重置后落回加入表单
      }
    }
    const d = await api.publicHongbaoState(props.token)
    state.value = d.state
    now.value = d.state.serverNow
    error.value = ''
    if (d.state.name) document.title = `${d.state.name} · 红包雨`
    // 已加入过（本机存了资料/免填标记）则自动恢复战绩，不用重填
    if (!me.value && hasIdentity() && shouldAutoJoin()) {
      try {
        const m = await api.publicHongbaoMe(props.token, identity())
        me.value = m.player
        state.value = m.state
        now.value = m.state.serverNow
      } catch { /* 没加入过就等手动加入 */ }
    }
  } catch (e) {
    error.value = e.message
  }
}
function shouldAutoJoin() {
  try {
    return collectInfo.value
      ? Boolean(localStorage.getItem('studio-lottery-scratch-profile'))
      : Boolean(localStorage.getItem(`studio-lottery-joined-${props.token}`))
  } catch { return false }
}

async function join() {
  if (collectInfo.value) {
    if (!name.value.trim()) return showToast('请填写姓名')
    if (!/^1[3-9]\d{9}$/.test(phone.value.trim())) return showToast('手机号格式不对')
  }
  joining.value = true
  try {
    await api.publicJoin(props.token, identity())
    if (collectInfo.value) {
      try {
        localStorage.setItem('studio-lottery-scratch-profile',
          JSON.stringify({ name: name.value.trim(), phone: phone.value.trim() }))
      } catch { /* ignore */ }
    } else {
      try { localStorage.setItem(`studio-lottery-joined-${props.token}`, '1') } catch { /* ignore */ }
    }
    const m = await api.publicHongbaoMe(props.token, identity())
    me.value = m.player
    state.value = m.state
    now.value = m.state.serverNow
    showToast(state.value.state === 'running' ? '加入成功，快点红包！' : '加入成功，等主持人喊开始')
  } catch (e) {
    showToast(e.message)
  } finally {
    joining.value = false
  }
}

function showToast(msg) {
  toast.value = msg
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 2600)
}
function beep(prize) {
  if (!soundOn.value) return
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)()
    const notes = prize ? [880, 1174, 1568] : [1046, 1318]
    notes.forEach((f, i) => {
      const o = audioCtx.createOscillator(); const g = audioCtx.createGain()
      o.type = 'sine'; o.frequency.value = f
      g.gain.setValueAtTime(0.16, audioCtx.currentTime + i * 0.09)
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + i * 0.09 + 0.28)
      o.connect(g).connect(audioCtx.destination)
      o.start(audioCtx.currentTime + i * 0.09); o.stop(audioCtx.currentTime + i * 0.09 + 0.3)
    })
  } catch { /* 音效失败不挡抢包 */ }
}

async function onGrab({ uid, x, y }) {
  try {
    const d = await api.publicHongbaoGrab(props.token, { packetUid: uid, ...identity() })
    me.value = d.player
    if (state.value) { state.value.remaining = d.remaining; state.value.state = d.state }
    const id = `${Date.now()}-${Math.random()}`
    floats.value.push({ id, x, y, text: `+${fmtMoney(d.amount, d.unit)}`, prize: d.prize })
    setTimeout(() => { floats.value = floats.value.filter((f) => f.id !== id) }, 1300)
    if (d.prize) showToast(`🎉 抢到大奖「${d.prize}」！`)
    beep(Boolean(d.prize))
    if (navigator.vibrate) navigator.vibrate(d.prize ? [60, 40, 90] : 25)
  } catch (e) {
    if (['limit', 'ended', 'empty', 'not_started'].includes(e.code)) { showToast(e.message); loadState() }
    else if (e.code === 'NOT_JOINED') { me.value = null; showToast('请先加入本场'); loadState() }
    // too_fast / duplicate 静默，不打扰连点
  }
}

onMounted(async () => {
  try {
    const saved = JSON.parse(localStorage.getItem('studio-lottery-scratch-profile') || '{}')
    name.value = saved.name || ''
    phone.value = saved.phone || ''
  } catch { /* ignore */ }
  await loadState()
  pollTimer = setInterval(loadState, 1200)
  clockTimer = setInterval(() => { now.value += 250 }, 250)
})
onBeforeUnmount(() => { clearInterval(pollTimer); clearInterval(clockTimer); clearTimeout(toastTimer) })
</script>

<template>
  <div class="player">
    <PacketRain
      :active="joined && state?.state === 'running'"
      :density="20"
      clickable
      @grab="onGrab"
    />
    <PacketRain v-if="!joined || state?.state !== 'running'" :active="true" :density="8" slow />

    <div v-for="f in floats" :key="f.id" class="float-amount" :style="{ left: `${f.x}px`, top: `${f.y}px` }">
      {{ f.text }}<span v-if="f.prize" class="float-prize">🏆{{ f.prize }}</span>
    </div>

    <div class="player-inner">
      <header>
        <div class="kicker">红 包 雨</div>
        <h1>{{ state?.name || '红包雨' }}</h1>
      </header>

      <div v-if="error && !state" class="player-error"><div class="phase-big">活动不存在</div><p>{{ error }}</p></div>

      <template v-else-if="!joined">
        <form v-if="collectInfo" class="join-card" @submit.prevent="join">
          <p class="join-tip">填姓名和手机号加入，开始后点落下的红包就能抢</p>
          <input v-model="name" placeholder="姓名" maxlength="40" autocomplete="name" />
          <input v-model="phone" placeholder="手机号" maxlength="11" inputmode="numeric" autocomplete="tel" />
          <button type="submit" :disabled="joining">{{ joining ? '加入中…' : '加入抢红包' }}</button>
          <p v-if="state" class="join-meta">已加入 {{ state.playerCount }} 人 · 每人最多抢 {{ state.maxPer }} 个</p>
        </form>
        <div v-else class="join-card">
          <p class="join-tip">本场免填参与：不用填姓名手机号，点下方按钮直接加入，系统按本机设备防重复，抢到的金额凭匿名编号核对。</p>
          <button type="button" :disabled="joining" @click="join">{{ joining ? '加入中…' : '免填加入抢红包' }}</button>
          <p v-if="state" class="join-meta">已加入 {{ state.playerCount }} 人 · 每人最多抢 {{ state.maxPer }} 个</p>
        </div>
      </template>

      <template v-else>
        <div class="my-bar">
          <div class="my-item"><span class="my-num">{{ fmtMoney(me.total, state.unit) }}</span><span class="my-label">累计抢到</span></div>
          <div class="my-item"><span class="my-num">{{ me.count }}<small>/{{ state.maxPer }}</small></span><span class="my-label">红包个数</span></div>
          <div class="my-item"><span class="my-num">{{ me.rank ? `第 ${me.rank} 名` : '—' }}</span><span class="my-label">我的排名</span></div>
        </div>
        <p v-if="me.deviceCode" class="my-code">你的匿名编号：<b>{{ me.deviceCode }}</b>，领奖时凭此页核对</p>
        <p v-if="me.prizes?.length" class="my-prizes">🏆 已抢到大奖：{{ me.prizes.join('、') }}</p>

        <div v-if="state.state === 'waiting'" class="phase">
          <div class="phase-big">等待开始</div>
          <p>主持人喊开始后红包就从天而降，盯着屏幕点红包！<br />已加入 {{ state.playerCount }} 人</p>
        </div>
        <div v-else-if="state.state === 'running'" class="phase running">
          <div class="countdown">{{ remainSec }}<small>秒</small></div>
          <p>红包还剩 {{ state.remaining }} 个，快点！</p>
        </div>
        <div v-else class="phase">
          <div class="phase-big">本场结束 🎉</div>
          <p>你一共抢到 {{ me.count }} 个红包，累计 {{ fmtMoney(me.total, state.unit) }}<template v-if="me.rank">，排名第 {{ me.rank }}</template>。</p>
          <ol v-if="state.ranking.length" class="mini-rank">
            <li v-for="(r, i) in state.ranking.slice(0, 5)" :key="i">
              <span>{{ i + 1 }}. {{ r.name }}</span><b>{{ fmtMoney(r.total, state.unit) }}</b>
            </li>
          </ol>
        </div>
      </template>

      <button class="sound-btn" type="button" @click="soundOn = !soundOn">{{ soundOn ? '🔊 音效开' : '🔇 音效关' }}</button>
    </div>

    <div v-if="toast" class="toast">{{ toast }}</div>
  </div>
</template>

<style scoped>
.player {
  position: relative; min-height: 100vh; min-height: 100dvh; overflow: hidden; color: #fff3d6;
  background:
    radial-gradient(640px 380px at 50% -8%, rgba(255, 190, 80, .4), transparent 62%),
    linear-gradient(170deg, #8f1409 0%, #b81f16 52%, #7c1007 100%);
  font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  user-select: none; -webkit-user-select: none;
}
.player-inner { position: relative; z-index: 2; max-width: 520px; margin: 0 auto; padding: 5vh 22px 40px; text-align: center; pointer-events: none; }
.player-inner button, .player-inner input { pointer-events: auto; }
.kicker { letter-spacing: .8em; text-indent: .8em; color: #ffd873; font-weight: 700; font-size: 14px; }
h1 { margin: 8px 0 3vh; font-size: clamp(30px, 8vw, 44px); color: #fff8ec; text-shadow: 0 4px 20px rgba(90, 5, 0, .55); }
.player-error { margin-top: 24vh; font-size: 18px; }
.join-card {
  pointer-events: auto; background: rgba(255, 248, 236, .97); color: #7a130c;
  border-radius: 24px; padding: 26px 24px; box-shadow: 0 24px 50px -18px rgba(60, 0, 0, .65);
  display: flex; flex-direction: column; gap: 14px; border: 3px solid #f6c453;
}
.join-tip { margin: 0; font-size: 15.5px; line-height: 1.6; color: #9a4a35; }
.join-card input {
  font-size: 17px; padding: 13px 16px; border-radius: 14px; border: 1.5px solid #f0c9a8;
  outline: none; background: #fff; color: #5c0f08; width: 100%; box-sizing: border-box;
}
.join-card input:focus { border-color: #e63b2e; }
.join-card button {
  font-size: 18px; font-weight: 800; padding: 14px; border: none; border-radius: 14px; cursor: pointer;
  color: #fff8ec; background: linear-gradient(160deg, #e63b2e, #b81f16); box-shadow: 0 10px 24px -8px rgba(184, 31, 22, .7);
}
.join-card button:disabled { opacity: .6; }
.join-meta { margin: 0; font-size: 13.5px; color: #b07a5f; }
.my-bar {
  display: flex; justify-content: space-around; gap: 8px; padding: 16px 10px;
  background: rgba(90, 8, 2, .42); border: 1px solid rgba(255, 205, 110, .45); border-radius: 20px;
}
.my-item { display: flex; flex-direction: column; }
.my-num { font-size: clamp(21px, 6vw, 30px); font-weight: 800; color: #ffd873; font-variant-numeric: tabular-nums; }
.my-num small { font-size: .55em; color: #ffe9bd; }
.my-label { margin-top: 4px; font-size: 12.5px; color: #ffe9bd; letter-spacing: .2em; }
.my-code { color: #ffe9bd; margin: 14px 0 0; font-size: 15px; }
.my-code b { color: #ffd873; letter-spacing: .08em; }
.my-prizes { color: #ffd873; font-weight: 700; margin: 14px 0 0; }
.phase { margin-top: 6vh; }
.phase p { font-size: 16.5px; line-height: 1.7; color: #ffe9bd; }
.phase-big { font-size: clamp(34px, 10vw, 52px); font-weight: 800; color: #fff8ec; text-shadow: 0 4px 20px rgba(90, 5, 0, .5); }
.phase.running { margin-top: 3vh; }
.countdown { font-size: clamp(56px, 16vw, 84px); font-weight: 800; color: #ffd873; line-height: 1; text-shadow: 0 4px 24px rgba(90, 5, 0, .55); font-variant-numeric: tabular-nums; }
.countdown small { font-size: .32em; margin-left: 4px; }
.mini-rank { list-style: none; margin: 18px auto 0; padding: 14px 20px; max-width: 340px; text-align: left;
  background: rgba(90, 8, 2, .42); border: 1px solid rgba(255, 205, 110, .4); border-radius: 18px; }
.mini-rank li { display: flex; justify-content: space-between; padding: 7px 0; font-size: 16px; border-bottom: 1px dashed rgba(255, 220, 150, .25); }
.mini-rank li:last-child { border-bottom: none; }
.mini-rank b { color: #ffd873; }
.sound-btn {
  margin-top: 5vh; pointer-events: auto; background: rgba(90, 8, 2, .45); color: #ffe9bd;
  border: 1px solid rgba(255, 205, 110, .5); border-radius: 999px; padding: 8px 18px; font-size: 14px; cursor: pointer;
}
.float-amount {
  position: absolute; z-index: 5; transform: translate(-50%, -50%); pointer-events: none;
  font-size: 30px; font-weight: 900; color: #ffd873; text-shadow: 0 2px 14px rgba(90, 5, 0, .8);
  animation: float-up 1.3s ease-out forwards; white-space: nowrap;
}
.float-prize { display: block; text-align: center; font-size: 17px; color: #fff8ec; }
@keyframes float-up {
  0% { opacity: 0; transform: translate(-50%, -30%) scale(.7); }
  18% { opacity: 1; transform: translate(-50%, -60%) scale(1.15); }
  100% { opacity: 0; transform: translate(-50%, -190%) scale(1); }
}
.toast {
  position: fixed; z-index: 9; left: 50%; bottom: 8vh; transform: translateX(-50%);
  background: rgba(60, 6, 2, .92); color: #ffe9bd; border: 1px solid rgba(255, 205, 110, .55);
  padding: 12px 22px; border-radius: 999px; font-size: 15.5px; max-width: 88vw; text-align: center;
}
</style>
