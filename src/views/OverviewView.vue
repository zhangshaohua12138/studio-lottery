<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Present, Monitor, Refresh, Trophy, UserFilled } from '@element-plus/icons-vue'
import { api, scratchUrl, screenUrl } from '../api.js'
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
      '更换链接后，旧的大屏/刮卡二维码立即失效，需要重新发新链接。确定更换吗？',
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
      <div class="stat-grid">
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
        <el-tag :type="event.status === 'open' ? 'success' : 'info'" size="large" round>
          {{ event.status === 'open' ? '抽奖开启中' : '抽奖已关闭' }}
        </el-tag>
        <span class="muted small">
          {{ event.allowRepeat ? '允许重复中奖' : '中奖者移出奖池' }} ·
          刮卡每人限 {{ event.scratchLimit }} 次 · 中奖率 {{ event.scratchWinRate }}%
        </span>
        <span class="spacer" />
        <el-button @click="dialogOpen = true">编辑活动设置</el-button>
        <el-button type="primary" @click="emit('navigate', 'draw')">开始抽奖</el-button>
      </div>

      <div class="qr-grid">
        <el-card shadow="never">
          <template #header><span class="sec-title">大屏页（免登录）</span></template>
          <p class="muted small card-tip">
            投屏打开：深色大字摇号滚动 / 转盘动画 / 翻卡 / 中奖名单。链接含 token，请勿外传。
          </p>
          <QrCard :url="screenLink" :title="`${event.name} 大屏`" subtitle="大屏抽奖页链接" />
          <div class="card-actions">
            <el-button type="primary" plain tag="a" :href="screenLink" target="_blank" rel="noopener">
              打开大屏页
            </el-button>
          </div>
        </el-card>
        <el-card shadow="never">
          <template #header><span class="sec-title">手机刮刮卡（扫码参与）</span></template>
          <p class="muted small card-tip">
            参会者扫码填姓名/手机号后刮涂层开奖，结果服务端预判定，每人限刮 {{ event.scratchLimit }} 次。
          </p>
          <QrCard :url="scratchLink" :title="`${event.name} 刮刮卡`" subtitle="请用手机扫码，刮开涂层看是否中奖" />
          <div class="card-actions">
            <el-button type="primary" plain tag="a" :href="scratchLink" target="_blank" rel="noopener">
              打开刮卡页
            </el-button>
          </div>
        </el-card>
      </div>

      <el-card shadow="never" class="prize-card">
        <template #header>
          <div class="card-head-row">
            <span class="sec-title">奖项统计</span>
            <el-button size="small" @click="emit('navigate', 'prizes')">奖品设置</el-button>
          </div>
        </template>
        <el-empty v-if="!prizes.length" description="还没有奖品，先去「奖品设置」添加" :image-size="70" />
        <el-table v-else :data="prizes" stripe>
          <el-table-column prop="level" label="等级" width="110">
            <template #default="{ row }">{{ row.level || '—' }}</template>
          </el-table-column>
          <el-table-column prop="name" label="奖品" min-width="160" />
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
          <el-button :icon="Refresh" @click="regenerate">更换大屏/刮卡链接（旧码失效）</el-button>
        </div>
      </el-card>

      <EventFormDialog v-model="dialogOpen" :event="event" @saved="onSaved" @unauthorized="emit('unauthorized')" />
    </template>
  </div>
</template>

<style scoped>
.qr-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; margin-bottom: 16px; }
.card-tip { margin: 0 0 14px; line-height: 1.7; }
.card-actions { display: flex; justify-content: center; margin-top: 14px; }
.card-actions.left { justify-content: flex-start; }
.card-head-row { display: flex; align-items: center; justify-content: space-between; }
.prize-card { margin-bottom: 8px; }
</style>
