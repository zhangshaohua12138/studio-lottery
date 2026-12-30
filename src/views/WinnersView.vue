<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Download, RefreshLeft, Search } from '@element-plus/icons-vue'
import { CONFETTI_STATUS_LABEL, MODE_LABEL, api, fmtDateTime, fmtMoney } from '../api.js'

const props = defineProps({ eventId: { type: String, required: true } })
const emit = defineEmits(['unauthorized', 'event-updated'])

const event = ref(null)
const isHongbao = computed(() => event.value?.type === 'hongbao')
const isConfetti = computed(() => event.value?.type === 'confetti')
const confettiLogs = ref([])
/* 红包雨：排行榜 + 抢包明细 */
const hb = ref(null)
const hbQuery = ref('')
const hbRanking = computed(() => {
  const q = hbQuery.value.trim().toLowerCase()
  const list = hb.value?.ranking || []
  if (!q) return list
  return list.filter((r) =>
    r.name.toLowerCase().includes(q) ||
    (r.phone || '').includes(q) ||
    (r.deviceCode || '').toLowerCase().includes(q))
})
const hbRecords = computed(() => {
  const q = hbQuery.value.trim().toLowerCase()
  const list = hb.value?.records || []
  if (!q) return list
  return list.filter((r) =>
    r.name.toLowerCase().includes(q) ||
    (r.phone || '').includes(q) ||
    (r.deviceCode || '').toLowerCase().includes(q) ||
    (r.prize || '').toLowerCase().includes(q))
})

const winners = ref([])
const prizes = ref([])
const loading = ref(false)
const query = ref('')
const prizeFilter = ref('')
const modeFilter = ref('')

async function load() {
  loading.value = true
  try {
    if (!event.value) {
      const detail = await api.getEvent(props.eventId)
      event.value = detail.event
      emit('event-updated', detail.event)
    }
    if (isHongbao.value) {
      hb.value = await api.hongbaoAdmin(props.eventId)
      return
    }
    const data = await api.listWinners(props.eventId, {
      q: query.value, prizeId: prizeFilter.value, mode: modeFilter.value,
    })
    winners.value = data.winners
    prizes.value = data.prizes
    confettiLogs.value = data.confettiLogs || []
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

async function exportCsv() {
  try {
    await api.exportCsv(props.eventId)
    ElMessage.success(isHongbao.value ? '红包雨结果 CSV 已下载（排行榜+明细）' : '中奖记录 CSV 已下载')
  } catch (e) {
    handleErr(e)
  }
}
async function removeOne(w) {
  try {
    await ElMessageBox.confirm(
      `删除 ${w.name} 的中奖记录（${w.prizeName}）？名额会释放，可重新抽出。`,
      '删除记录', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch { return }
  try {
    await api.deleteWinner(props.eventId, w.id)
    ElMessage.success('已删除，名额已释放')
    load()
  } catch (e) {
    handleErr(e)
  }
}
async function clearAll() {
  const confirmMsg = isHongbao.value
    ? '重置红包雨：保留本活动、二维码和已加入名单，只清空抢包记录并恢复红包池。确定重置吗？'
    : isConfetti.value
      ? '重置礼花炮：保留本活动与参与名单，清空中奖记录（含退回/弃权标记）和加奖记录，所有档位名额恢复，可以重新抽。确定重置吗？'
      : '清空全部中奖记录并重置刮卡次数，奖池与名额全部恢复，可以重新抽。确定清空重抽吗？'
  try {
    await ElMessageBox.confirm(
      confirmMsg,
      isHongbao.value ? '重置红包雨' : isConfetti.value ? '重置礼花炮' : '清空重抽',
      { type: 'warning', confirmButtonText: isHongbao.value ? '重置' : isConfetti.value ? '重置' : '清空重抽', cancelButtonText: '取消' },
    )
  } catch { return }
  try {
    if (isHongbao.value) {
      await api.hongbaoReset(props.eventId)
      ElMessage.success('已重置，名单与二维码不变，可以再来一轮')
    } else {
      const data = await api.clearWinners(props.eventId)
      ElMessage.success(isConfetti.value
        ? `已重置 ${data.cleared} 条记录，名单保留，所有名额恢复`
        : `已清空 ${data.cleared} 条中奖记录，可以重新抽了`)
    }
    load()
  } catch (e) {
    handleErr(e)
  }
}
</script>

<template>
  <div v-if="isHongbao">
    <el-card shadow="never" class="block">
      <template #header>
        <div class="head-row">
          <span class="sec-title">红包雨排行榜（{{ hbRanking.length }} 人）</span>
          <div class="head-tools">
            <el-input v-model="hbQuery" :prefix-icon="Search" placeholder="搜姓名/手机号/编号/奖品"
              clearable class="search" />
            <el-button :icon="Download" @click="exportCsv">导出 CSV（排行榜+明细）</el-button>
            <el-button type="danger" plain :icon="RefreshLeft" @click="clearAll">重置红包雨</el-button>
          </div>
        </div>
      </template>
      <p v-if="hb" class="muted small hb-meta">
        已抢 {{ hb.hongbao.grabbedCount }} 个 · 累计 {{ fmtMoney(hb.hongbao.grabbedTotal, hb.hongbao.unit) }} ·
        剩余 {{ hb.hongbao.remaining }} 个 · 已加入 {{ hb.hongbao.playerCount }} 人
      </p>
      <el-empty v-if="!loading && !hbRanking.length" description="还没有抢包记录" :image-size="70" />
      <el-table v-else v-loading="loading" :data="hbRanking" stripe max-height="480">
        <el-table-column label="排名" width="70">
          <template #default="{ $index }">{{ $index + 1 }}</template>
        </el-table-column>
        <el-table-column label="姓名" min-width="150">
          <template #default="{ row }">
            {{ row.name }}
            <el-tag v-if="row.deviceCode" type="warning" round size="small">匿名</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="phone" label="手机号" min-width="130">
          <template #default="{ row }">{{ row.phone || '—' }}</template>
        </el-table-column>
        <el-table-column prop="count" label="抢到个数" width="100" />
        <el-table-column label="累计金额" width="130">
          <template #default="{ row }"><b>{{ fmtMoney(row.total, hb?.hongbao?.unit) }}</b></template>
        </el-table-column>
        <el-table-column label="奖品" min-width="160">
          <template #default="{ row }">
            <el-tag v-if="row.prizes.length" type="danger" round>🏆{{ row.prizes.join('、') }}</el-tag>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card shadow="never">
      <template #header><span class="sec-title">抢包明细（{{ hbRecords.length }} 条）</span></template>
      <el-empty v-if="!loading && !hbRecords.length" description="暂无明细" :image-size="60" />
      <el-table v-else v-loading="loading" :data="hbRecords" stripe max-height="520">
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ fmtDateTime(row.at) }}</template>
        </el-table-column>
        <el-table-column label="姓名" min-width="150">
          <template #default="{ row }">
            {{ row.name }}
            <el-tag v-if="row.deviceCode" type="warning" round size="small">匿名</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="phone" label="手机号" min-width="130">
          <template #default="{ row }">{{ row.phone || '—' }}</template>
        </el-table-column>
        <el-table-column label="金额" width="120">
          <template #default="{ row }">{{ fmtMoney(row.amount, hb?.hongbao?.unit) }}</template>
        </el-table-column>
        <el-table-column label="奖品" min-width="140">
          <template #default="{ row }">
            <el-tag v-if="row.prize" type="danger" round>🏆{{ row.prize }}</el-tag>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
  <div v-else>
    <el-card shadow="never" class="block">
      <template #header><span class="sec-title">按奖项统计</span></template>
      <el-empty v-if="!prizes.length" description="还没有奖品" :image-size="60" />
      <div v-else class="prize-stats">
        <div v-for="p in prizes" :key="p.id" class="prize-stat">
          <div class="prize-stat-name">
            <el-tag v-if="p.kind === 'thanks'" type="info" round size="small">谢谢参与</el-tag>
            <span>{{ p.level ? `${p.level} · ` : '' }}{{ p.name }}</span>
          </div>
          <div class="muted small">
            <template v-if="p.kind === 'thanks'">转盘落空扇区，权重 {{ p.weight }}</template>
            <template v-else>共 {{ p.quantity }} 份 · 已抽 {{ p.won }} · 剩 {{ p.remaining }}</template>
          </div>
          <el-progress
            v-if="p.kind !== 'thanks'"
            :percentage="p.quantity ? Math.round((p.won / p.quantity) * 100) : 0"
            :stroke-width="8" color="#e7548c"
          />
        </div>
      </div>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="head-row">
          <span class="sec-title">中奖记录（{{ winners.length }}）</span>
          <div class="head-tools">
            <el-button :icon="Download" @click="exportCsv">导出 CSV</el-button>
            <el-button type="danger" plain :icon="RefreshLeft" @click="clearAll">{{ isConfetti ? '重置活动' : '清空重抽' }}</el-button>
          </div>
        </div>
      </template>
      <div class="toolbar">
        <el-input v-model="query" :prefix-icon="Search" placeholder="搜姓名/单位/手机号/编号/奖品"
          clearable class="search" @keyup.enter="load" @clear="load" />
        <el-select v-model="prizeFilter" placeholder="全部奖项" clearable class="filter" @change="load">
          <el-option v-for="p in prizes" :key="p.id" :value="p.id"
            :label="`${p.level ? p.level + ' · ' : ''}${p.name}`" />
        </el-select>
        <el-select v-model="modeFilter" placeholder="全部玩法" clearable class="filter" @change="load">
          <el-option v-for="(label, value) in MODE_LABEL" :key="value" :value="value" :label="label" />
        </el-select>
        <el-button type="primary" plain @click="load">查询</el-button>
      </div>
      <el-empty v-if="!loading && !winners.length" description="还没有中奖记录" :image-size="70" />
      <el-table v-else v-loading="loading" :data="winners" stripe max-height="560">
        <el-table-column type="index" label="#" width="56" />
        <el-table-column label="姓名" min-width="150">
          <template #default="{ row }">
            {{ row.name }}
            <el-tag v-if="row.deviceCode" type="warning" round size="small">匿名</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="org" :label="isConfetti ? '部门' : '单位'" min-width="130">
          <template #default="{ row }">{{ row.org || '—' }}</template>
        </el-table-column>
        <el-table-column v-if="isConfetti" prop="code" label="编号" width="100">
          <template #default="{ row }">{{ row.code || '—' }}</template>
        </el-table-column>
        <el-table-column prop="phone" label="手机号" min-width="130">
          <template #default="{ row }">{{ row.phone || '—' }}</template>
        </el-table-column>
        <el-table-column label="奖项" min-width="170">
          <template #default="{ row }">
            <el-tag type="warning" round>{{ row.level ? `${row.level} · ` : '' }}{{ row.prizeName }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="玩法" width="110">
          <template #default="{ row }">{{ MODE_LABEL[row.mode] || row.mode }}</template>
        </el-table-column>
        <el-table-column v-if="isConfetti" label="状态" width="140">
          <template #default="{ row }">
            <el-tag v-if="(row.status || 'active') === 'active'" type="success" round>有效</el-tag>
            <el-tag v-else-if="row.status === 'returned'" type="info" round>已退回 · 作废</el-tag>
            <el-tag v-else type="danger" round>缺席弃权</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="中奖时间" width="160">
          <template #default="{ row }">{{ fmtDateTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="90">
          <template #default="{ row }">
            <el-button type="danger" link :icon="Delete" @click="removeOne(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card v-if="isConfetti && confettiLogs.length" shadow="never" class="block top-gap">
      <template #header><span class="sec-title">加奖记录（{{ confettiLogs.length }}）</span></template>
      <el-table :data="confettiLogs" stripe>
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ fmtDateTime(row.at) }}</template>
        </el-table-column>
        <el-table-column label="档位" width="140">
          <template #default="{ row }">{{ row.level || '—' }}</template>
        </el-table-column>
        <el-table-column prop="prizeName" label="奖品" min-width="160" />
        <el-table-column label="变动" width="120">
          <template #default="{ row }"><el-tag type="success" round>名额 +{{ row.delta }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="quantityAfter" label="加奖后名额" width="120" />
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>
.block { margin-bottom: 16px; }
.top-gap { margin-top: 16px; }
.prize-stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
.prize-stat {
  border: 1px solid #e8f1fd; border-radius: 14px; padding: 14px 16px;
  background: rgba(255, 255, 255, 0.85);
  height: 100%; box-sizing: border-box; display: flex; flex-direction: column;
}
.prize-stat-name { display: flex; align-items: center; gap: 8px; font-weight: 700; margin-bottom: 6px; }
.prize-stat .el-progress { margin-top: auto; padding-top: 10px; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.head-tools { display: flex; gap: 10px; flex-wrap: wrap; }
.head-tools .el-button { flex: none; white-space: nowrap; }
.search { width: 240px; }
.hb-meta { margin: 0 0 12px; }
.filter { width: 180px; }
</style>
