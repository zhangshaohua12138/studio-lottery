<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import QRCode from 'qrcode'
import { api, fmtMoney, hongbaoUrl } from '../api.js'
import PacketRain from './PacketRain.vue'

/* 红包雨大屏（免登录 token 链接，纯展示；开始/结束/重置在管理端控制台）：
   等待=大二维码+已加入人数；进行中=飘红包+倒计时+剩余+实时排行榜+最近抢到播报；
   结束=最终排名。状态 1 秒轮询服务端。 */
const props = defineProps({ token: { type: String, required: true } })

const state = ref(null)
const error = ref('')
const qr = ref('')
const now = ref(Date.now())
let pollTimer = null
let clockTimer = null

const remainSec = computed(() => {
  if (!state.value?.endsAt) return null
  return Math.max(0, Math.ceil((state.value.endsAt - now.value) / 1000))
})

async function load() {
  try {
    const data = await api.publicHongbaoState(props.token)
    state.value = data.state
    error.value = ''
    now.value = data.state.serverNow
    if (data.state.name) document.title = `${data.state.name} · 红包雨大屏`
  } catch (e) {
    error.value = e.message
  }
}
onMounted(async () => {
  try {
    qr.value = await QRCode.toDataURL(hongbaoUrl(props.token), {
      width: 720, margin: 2, color: { dark: '#7a130c', light: '#fff8ec' },
    })
  } catch { /* 二维码失败不挡大屏 */ }
  await load()
  pollTimer = setInterval(load, 1000)
  clockTimer = setInterval(() => { now.value += 250 }, 250)
})
onBeforeUnmount(() => { clearInterval(pollTimer); clearInterval(clockTimer) })
</script>

<template>
  <div class="board">
    <PacketRain :active="state?.state === 'running'" :density="42" />
    <PacketRain v-if="state?.state !== 'running'" :active="true" :density="10" slow />
    <div class="board-inner">
      <p v-if="error && !state" class="board-error">{{ error }}</p>
      <template v-else-if="state">
        <header>
          <div class="kicker">红 包 雨</div>
          <h1>{{ state.name }}</h1>
          <p v-if="state.description" class="desc">{{ state.description }}</p>
        </header>

        <div v-if="state.state === 'waiting'" class="waiting">
          <div class="qr-box"><img v-if="qr" :src="qr" alt="扫码加入" /></div>
          <p class="waiting-tip">
            扫码加入，等主持人喊开始<br />
            每个红包 {{ fmtMoney(state.minYuan, state.unit) }} ~ {{ fmtMoney(state.maxYuan, state.unit) }}<template v-if="state.prizeCount">，还有 {{ state.prizeCount }} 个「{{ state.prizeName }}」大奖</template>
          </p>
          <p class="joined">已加入 <b>{{ state.playerCount }}</b> 人</p>
        </div>

        <div v-else class="live">
          <div class="live-stats">
            <div class="live-stat"><span class="live-num">{{ state.state === 'running' ? remainSec : 0 }}</span><span class="live-label">剩余秒数</span></div>
            <div class="live-stat"><span class="live-num">{{ state.remaining }}</span><span class="live-label">红包剩余</span></div>
            <div class="live-stat"><span class="live-num">{{ state.playerCount }}</span><span class="live-label">参与人数</span></div>
          </div>
          <p v-if="state.state === 'ended'" class="ended-tip">本场结束，恭喜上榜的朋友 🎉</p>
          <div class="rank-panel">
            <h2>{{ state.state === 'ended' ? '最终排名' : '排行榜' }}</h2>
            <ol v-if="state.ranking.length" class="rank-list">
              <li v-for="(r, i) in state.ranking.slice(0, 10)" :key="i" :class="{ top: i < 3 }">
                <span class="rank-no">{{ i + 1 }}</span>
                <span class="rank-name">{{ r.name }}<em v-if="r.prizes.length">🏆{{ r.prizes.join('、') }}</em></span>
                <span class="rank-count">{{ r.count }} 个</span>
                <span class="rank-total">{{ fmtMoney(r.total, state.unit) }}</span>
              </li>
            </ol>
            <p v-else class="rank-empty">红包正在路上，手快有手慢无</p>
          </div>
          <div v-if="state.recent.length && state.state === 'running'" class="recent">
            <span v-for="(r, i) in state.recent.slice(0, 4)" :key="i">
              {{ r.name }} 抢到 {{ fmtMoney(r.amount, state.unit) }}<template v-if="r.prize"> + {{ r.prize }}</template>
            </span>
          </div>
        </div>
      </template>
      <p v-else class="board-error">加载中…</p>
    </div>
  </div>
</template>

<style scoped>
.board {
  position: relative; min-height: 100vh; min-height: 100dvh; overflow: hidden; color: #fff3d6;
  background:
    radial-gradient(1000px 520px at 50% -10%, rgba(255, 190, 80, .38), transparent 62%),
    radial-gradient(700px 500px at 90% 110%, rgba(255, 90, 60, .3), transparent 60%),
    linear-gradient(165deg, #8f1409 0%, #b81f16 48%, #7c1007 100%);
  font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
}
.board-inner { position: relative; z-index: 2; max-width: 1180px; margin: 0 auto; padding: 4vh 32px 5vh; text-align: center; pointer-events: none; }
.kicker { letter-spacing: .8em; text-indent: .8em; color: #ffd873; font-weight: 700; font-size: clamp(15px, 2vw, 22px); }
h1 { margin: 10px 0 3vh; font-size: clamp(38px, 6vw, 72px); line-height: 1.15; color: #fff8ec; text-shadow: 0 4px 24px rgba(90, 5, 0, .55); }
.desc { margin: -1.6vh 0 3vh; font-size: clamp(16px, 2vw, 22px); color: #ffe9bd; }
.board-error { margin-top: 30vh; font-size: 24px; }
.waiting { display: flex; flex-direction: column; align-items: center; gap: 22px; }
.qr-box { background: #fff8ec; padding: 18px; border-radius: 26px; box-shadow: 0 24px 60px -18px rgba(60, 0, 0, .65); border: 4px solid #f6c453; }
.qr-box img { width: min(42vh, 380px); height: auto; display: block; }
.waiting-tip { font-size: clamp(19px, 2.6vw, 30px); line-height: 1.6; margin: 0; }
.joined { font-size: clamp(18px, 2.4vw, 28px); margin: 0; color: #ffd873; }
.joined b { font-size: 1.5em; color: #fff8ec; }
.live-stats { display: flex; justify-content: center; gap: clamp(16px, 4vw, 56px); margin-bottom: 3vh; }
.live-stat { display: flex; flex-direction: column; }
.live-num { font-size: clamp(44px, 7vw, 88px); font-weight: 800; color: #ffd873; line-height: 1; text-shadow: 0 4px 20px rgba(90, 5, 0, .5); font-variant-numeric: tabular-nums; }
.live-label { margin-top: 8px; font-size: clamp(14px, 1.8vw, 20px); color: #ffe9bd; letter-spacing: .3em; text-indent: .3em; }
.ended-tip { font-size: clamp(22px, 3vw, 36px); color: #ffd873; margin: 0 0 2.4vh; font-weight: 700; }
.rank-panel {
  max-width: 760px; margin: 0 auto; text-align: left;
  background: rgba(90, 8, 2, .42); border: 1px solid rgba(255, 205, 110, .45);
  border-radius: 24px; padding: 22px 30px; backdrop-filter: blur(4px);
}
.rank-panel h2 { margin: 0 0 14px; text-align: center; color: #ffd873; letter-spacing: .5em; text-indent: .5em; font-size: clamp(20px, 2.6vw, 30px); }
.rank-list { list-style: none; margin: 0; padding: 0; }
.rank-list li { display: flex; align-items: center; gap: 16px; padding: 9px 6px; font-size: clamp(17px, 2.3vw, 27px); border-bottom: 1px dashed rgba(255, 220, 150, .25); }
.rank-list li:last-child { border-bottom: none; }
.rank-no { flex: none; width: 1.7em; height: 1.7em; display: grid; place-items: center; border-radius: 50%; background: rgba(255, 216, 115, .18); color: #ffd873; font-weight: 800; }
.rank-list li.top .rank-no { background: linear-gradient(160deg, #ffe08a, #f0a92e); color: #7a130c; }
.rank-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rank-name em { font-style: normal; color: #ffd873; font-size: .72em; margin-left: 10px; }
.rank-count { color: #ffe9bd; font-size: .82em; }
.rank-total { font-weight: 800; color: #ffd873; font-variant-numeric: tabular-nums; }
.rank-empty { text-align: center; font-size: 22px; color: #ffe9bd; }
.recent { margin-top: 2.4vh; display: flex; flex-wrap: wrap; justify-content: center; gap: 10px 26px; font-size: clamp(15px, 2vw, 22px); color: #ffe9bd; }
</style>
