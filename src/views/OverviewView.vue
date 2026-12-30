<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Present, Monitor, Refresh, Trophy, UserFilled } from '@element-plus/icons-vue'
import { HONGBAO_STATE_LABEL, TYPE_LABEL, api, fmtMoney, hongbaoUrl, joinUrl, scratchUrl, screenUrl } from '../api.js'
import QrCard from '../components/QrCard.vue'
import EventFormDialog from '../components/EventFormDialog.vue'

const props = defineProps({ eventId: { type: String, required: true } })
const emit = defineEmits(['navigate', 'unauthorized', 'event-updated'])

const event = ref(null)
const prizes = ref([])
const loading = ref(false)
const dialogOpen = ref(false)

const screenLink = computed(() => (event.value ? screenUrl(event.value.token) : ''))
const scratchLink = computed(() => (event.value ? scratchUrl(event.value.token) : ''))
const joinLink = computed(() => (event.value ? joinUrl(event.value.token) : ''))
const hongbaoLink = computed(() => (event.value ? hongbaoUrl(event.value.token) : ''))
const isHongbao = computed(() => event.value?.type === 'hongbao')
const isConfetti = computed(() => event.value?.type === 'confetti')
/* 手机链接按类型：刮刮乐给刮卡码，红包雨给抢包码，滚动/转盘给扫码加入码，存量三玩法都给 */
const showScratchQr = computed(() =>
  event.value && (event.value.type === 'scratch' || event.value.legacy))
const showJoinQr = computed(() =>
  event.value && !isHongbao.value && (event.value.type !== 'scratch' || event.value.legacy))
const settingSummary = computed(() => {
  const ev = event.value
  if (!ev) return ''
  const parts = [
    `${TYPE_LABEL[ev.type] || ev.type}${ev.legacy ? '（存量 · 三玩法）' : ''}`,
    ev.collectInfo ? '收集信息（姓名+手机号）' : '免填参与（设备防重复）',
  ]
  if (ev.type === 'roll' || ev.type === 'confetti' || ev.legacy) {
    parts.push(ev.allowRepeat ? '允许重复中奖' : '中奖者移出奖池')
  }
  if (ev.type === 'scratch' || ev.legacy) {
    parts.push(`刮卡每人限 ${ev.scratchLimit} 次 · 中奖率 ${ev.scratchWinRate}%`)
  }
  if (ev.type === 'wheel') {
    parts.push(`手机自助转每人限 ${ev.scratchLimit} 次`)
  }
  if (ev.type === 'hongbao' && ev.hongbao) {
    const hb = ev.hongbao
    parts.push(`${hb.durationSec} 秒 · ${hb.total} 个红包 · ${fmtMoney(hb.minYuan, hb.unit)}~${fmtMoney(hb.maxYuan, hb.unit)} · 每人限 ${hb.maxPer} 个`)
    if (hb.prizeCount) parts.push(`${hb.prizeCount} 个「${hb.prizeName}」大奖`)
  }
  return parts.join(' · ')
})

async function load() {
  loading.value = true
  try {
    const data = await api.getEvent(props.eventId)
    event.value = data.event
    prizes.value = data.prizes
    emit('event-updated', data.event)
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  } finally {
    loading.value = false
  }
}
onMounted(load)

async function regenerate() {
  try {
    await ElMessageBox.confirm(
      '更换链接后，旧的大屏/手机二维码立即失效，需要重新发新链接。确定更换吗？',
      '更换链接', { type: 'warning', confirmButtonText: '更换', cancelButtonText: '取消' },
    )
  } catch { return }
  try {
    const data = await api.regenerateToken(props.eventId)
    event.value = data.event
    ElMessage.success('链接已更换，旧二维码已失效')
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  }
}
function onSaved(ev) {
  event.value = ev
  emit('event-updated', ev)
  load()
}
</script>

<template>
  <div v-loading="loading">
    <template v-if="event">
      <div v-if="isHongbao" class="stat-grid">
        <div class="stat-card">
          <span class="stat-icon blue"><el-icon><UserFilled /></el-icon></span>
          <div><div class="stat-value">{{ event.stats.playerCount }}</div><div class="stat-label">已加入人数</div></div>
        </div>
        <div class="stat-card">
          <span class="stat-icon pink"><el-icon><Present /></el-icon></span>
          <div><div class="stat-value">{{ event.stats.prizeTotal }}</div><div class="stat-label">红包总数</div></div>
        </div>
        <div class="stat-card">
          <span class="stat-icon orange"><el-icon><Trophy /></el-icon></span>
          <div><div class="stat-value">{{ event.stats.grabbedCount }}</div><div class="stat-label">已抢个数</div></div>
        </div>
        <div class="stat-card">
          <span class="stat-icon green"><el-icon><Monitor /></el-icon></span>
          <div><div class="stat-value">{{ event.stats.remainingPrize }}</div><div class="stat-label">红包剩余</div></div>
        </div>
      </div>
      <div v-else class="stat-grid">
        <div class="stat-card">
          <span class="stat-icon blue"><el-icon><UserFilled /></el-icon></span>
          <div><div class="stat-value">{{ event.stats.participantCount }}</div><div class="stat-label">参与名单</div></div>
        </div>
        <div class="stat-card">
          <span class="stat-icon pink"><el-icon><Present /></el-icon></span>
          <div><div class="stat-value">{{ event.stats.prizeTotal }}</div><div class="stat-label">奖品总份数</div></div>
        </div>
        <div class="stat-card">
          <span class="stat-icon orange"><el-icon><Trophy /></el-icon></span>
          <div><div class="stat-value">{{ event.stats.winnerCount }}</div><div class="stat-label">已中奖</div></div>
        </div>
        <div class="stat-card">
          <span class="stat-icon green"><el-icon><Monitor /></el-icon></span>
          <div><div class="stat-value">{{ event.stats.remainingPrize }}</div><div class="stat-label">奖品剩余</div></div>
        </div>
      </div>

      <div class="toolbar">
        <el-tag
          v-if="isHongbao"
          :type="event.stats.hbState === 'running' ? 'danger' : event.stats.hbState === 'ended' ? 'info' : 'warning'"
          size="large" round
        >
          红包雨{{ HONGBAO_STATE_LABEL[event.stats.hbState] || '' }}
        </el-tag>
        <el-tag v-else :type="event.status === 'open' ? 'success' : 'info'" size="large" round>
          {{ event.status === 'open' ? '抽奖开启中' : '抽奖已关闭' }}
        </el-tag>
        <span class="muted small">{{ settingSummary }}</span>
        <span class="spacer" />
        <el-button @click="dialogOpen = true">编辑活动设置</el-button>
        <el-button type="primary" @click="emit('navigate', 'draw')">
          {{ isHongbao ? '开始红包雨' : '开始抽奖' }}
        </el-button>
      </div>

      <div class="qr-grid">
        <el-card shadow="never">
          <template #header><span class="sec-title">大屏页（免登录）</span></template>
          <p class="muted small card-tip">
            <template v-if="isHongbao">
              投屏打开：等待时大二维码+已加入人数，开始后飘红包、倒计时与实时排行榜。链接含 token，请勿外传。
            </template>
            <template v-else>
              投屏打开：深色大字{{ TYPE_LABEL[event.type] }}玩法与中奖名单{{ event.legacy ? '（存量活动含三种玩法）' : '' }}。链接含 token，请勿外传。
            </template>
          </p>
          <QrCard :url="screenLink" :title="`${event.name} 大屏`" subtitle="大屏抽奖页链接" />
          <div class="card-actions">
            <el-button type="primary" plain tag="a" :href="screenLink" target="_blank" rel="noopener">
              打开大屏页
            </el-button>
          </div>
        </el-card>
        <el-card v-if="isHongbao" shadow="never">
          <template #header><span class="sec-title">手机抢红包（扫码参与）</span></template>
          <p class="muted small card-tip">
            <template v-if="event.collectInfo">
              参会者扫码填姓名+手机号加入（查重），开始后点落下的红包抢，每人最多抢 {{ event.hongbao?.maxPer }} 个。
            </template>
            <template v-else>
              参会者扫码免填直接加入（设备防重复，匿名编号），开始后点落下的红包抢，每台设备最多抢 {{ event.hongbao?.maxPer }} 个。
            </template>
          </p>
          <QrCard :url="hongbaoLink" :title="`${event.name} 抢红包`" subtitle="请用手机扫码加入，开始后点红包" />
          <div class="card-actions">
            <el-button type="primary" plain tag="a" :href="hongbaoLink" target="_blank" rel="noopener">
              打开抢包页
            </el-button>
          </div>
        </el-card>
        <el-card v-if="showScratchQr" shadow="never">
          <template #header><span class="sec-title">手机刮刮乐（扫码参与）</span></template>
          <p class="muted small card-tip">
            <template v-if="event.collectInfo">
              参会者扫码填姓名+手机号后刮涂层开奖，按手机号查重，每人限刮 {{ event.scratchLimit }} 次。
            </template>
            <template v-else>
              参会者扫码免填直接刮涂层开奖，按设备防重复，每台设备限刮 {{ event.scratchLimit }} 次，中奖显示匿名编号。
            </template>
          </p>
          <QrCard :url="scratchLink" :title="`${event.name} 刮刮乐`" subtitle="请用手机扫码，刮开涂层看是否中奖" />
          <div class="card-actions">
            <el-button type="primary" plain tag="a" :href="scratchLink" target="_blank" rel="noopener">
              打开刮卡页
            </el-button>
          </div>
        </el-card>
        <el-card v-if="showJoinQr" shadow="never">
          <template #header><span class="sec-title">手机扫码加入（参与名单）</span></template>
          <p class="muted small card-tip">
            <template v-if="event.collectInfo">
              参会者扫码填姓名+手机号加入名单（查重），{{ event.type === 'wheel' ? '加入后可手机自助转盘，也可现场代转' : event.type === 'confetti' ? '大屏礼花炮开炮从名单中抽' : '大屏滚动摇号从名单中抽' }}。
            </template>
            <template v-else>
              参会者扫码免填加入名单，按设备防重复，名单显示「匿名·设备编号」，{{ event.type === 'wheel' ? '加入后可手机自助转盘' : event.type === 'confetti' ? '大屏礼花炮开炮从名单中抽' : '大屏滚动摇号抽中编号核对领奖' }}。
            </template>
          </p>
          <QrCard :url="joinLink" :title="`${event.name} 扫码加入`" subtitle="请用手机扫码加入抽奖名单" />
          <div class="card-actions">
            <el-button type="primary" plain tag="a" :href="joinLink" target="_blank" rel="noopener">
              打开加入页
            </el-button>
          </div>
        </el-card>
      </div>

      <el-card v-if="isHongbao" shadow="never" class="prize-card">
        <template #header>
          <div class="card-head-row">
            <span class="sec-title">红包设置</span>
            <el-button size="small" @click="emit('navigate', 'prizes')">红包设置</el-button>
          </div>
        </template>
        <div v-if="event.hongbao" class="hb-summary">
          <span>时长 <b>{{ event.hongbao.durationSec }} 秒</b></span>
          <span>红包总数 <b>{{ event.hongbao.total }} 个</b></span>
          <span>金额 <b>{{ fmtMoney(event.hongbao.minYuan, event.hongbao.unit) }} ~ {{ fmtMoney(event.hongbao.maxYuan, event.hongbao.unit) }}</b></span>
          <span>每人上限 <b>{{ event.hongbao.maxPer }} 个</b></span>
          <span v-if="event.hongbao.prizeCount">大奖 <b>{{ event.hongbao.prizeCount }} 个「{{ event.hongbao.prizeName }}」</b></span>
          <span>已抢 <b>{{ event.stats.grabbedCount }} 个 · {{ fmtMoney(event.stats.grabbedTotal, event.hongbao.unit) }}</b></span>
          <span>剩余 <b>{{ event.stats.remainingPrize }} 个</b></span>
        </div>
        <div class="card-actions left">
          <el-button :icon="Refresh" @click="regenerate">更换大屏/手机链接（旧码失效）</el-button>
        </div>
      </el-card>

      <el-card v-else shadow="never" class="prize-card">
        <template #header>
          <div class="card-head-row">
            <span class="sec-title">奖项统计</span>
            <el-button size="small" @click="emit('navigate', 'prizes')">奖品设置</el-button>
          </div>
        </template>
        <el-empty v-if="!prizes.length" description="还没有奖品，先去「奖品设置」添加" :image-size="70" />
        <el-table v-else :data="prizes" stripe>
          <el-table-column prop="level" :label="isConfetti ? '档位' : '等级'" width="110">
            <template #default="{ row }">{{ row.level || '—' }}</template>
          </el-table-column>
          <el-table-column prop="name" :label="isConfetti ? '奖品' : '奖品'" min-width="160" />
          <el-table-column label="类型" width="110">
            <template #default="{ row }">
              <el-tag v-if="row.kind === 'thanks'" type="info" round>谢谢参与</el-tag>
              <el-tag v-else type="warning" round>奖品</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="quantity" label="数量" width="90" />
          <el-table-column prop="weight" label="转盘权重" width="100" />
          <el-table-column prop="won" label="已抽出" width="90" />
          <el-table-column label="剩余" width="90">
            <template #default="{ row }">{{ row.remaining === null ? '不限' : row.remaining }}</template>
          </el-table-column>
        </el-table>
        <div class="card-actions left">
          <el-button :icon="Refresh" @click="regenerate">更换大屏/手机链接（旧码失效）</el-button>
        </div>
      </el-card>

      <EventFormDialog v-model="dialogOpen" :event="event" @saved="onSaved" @unauthorized="emit('unauthorized')" />
    </template>
  </div>
</template>

<style scoped>
.qr-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr)); gap: 16px; margin-bottom: 16px; align-items: stretch; }
/* 并排两卡等高：说明文字同高、二维码同位、底部按钮贴底对齐 */
.qr-grid .el-card { height: 100%; display: flex; flex-direction: column; }
.qr-grid .el-card :deep(.el-card__body) { flex: 1; display: flex; flex-direction: column; }
.card-tip { margin: 0 0 14px; line-height: 1.7; min-height: 42px; }
.card-actions { display: flex; justify-content: center; margin-top: auto; padding-top: 14px; }
.card-actions .el-button { flex: none; white-space: nowrap; }
.card-actions.left { justify-content: flex-start; margin-top: 14px; padding-top: 0; }
.card-head-row { display: flex; align-items: center; justify-content: space-between; }
.prize-card { margin-bottom: 8px; }
.hb-summary { display: flex; flex-wrap: wrap; gap: 12px 28px; font-size: 14px; color: #7d90a6; }
.hb-summary b { color: #1d2b3a; }
</style>
