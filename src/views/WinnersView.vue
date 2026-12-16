<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Download, RefreshLeft, Search } from '@element-plus/icons-vue'
import { MODE_LABEL, api, fmtDateTime } from '../api.js'

const props = defineProps({ eventId: { type: String, required: true } })
const emit = defineEmits(['unauthorized'])

const winners = ref([])
const prizes = ref([])
const loading = ref(false)
const query = ref('')
const prizeFilter = ref('')
const modeFilter = ref('')

async function load() {
  loading.value = true
  try {
    const data = await api.listWinners(props.eventId, {
      q: query.value, prizeId: prizeFilter.value, mode: modeFilter.value,
    })
    winners.value = data.winners
    prizes.value = data.prizes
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
    ElMessage.success('中奖记录 CSV 已下载')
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
  try {
    await ElMessageBox.confirm(
      '清空全部中奖记录并重置刮卡次数，奖池与名额全部恢复，可以重新抽。确定清空重抽吗？',
      '清空重抽', { type: 'warning', confirmButtonText: '清空重抽', cancelButtonText: '取消' },
    )
  } catch { return }
  try {
    const data = await api.clearWinners(props.eventId)
    ElMessage.success(`已清空 ${data.cleared} 条中奖记录，可以重新抽了`)
    load()
  } catch (e) {
    handleErr(e)
  }
}
</script>

<template>
  <div>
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
            <el-button type="danger" plain :icon="RefreshLeft" @click="clearAll">清空重抽</el-button>
          </div>
        </div>
      </template>
      <div class="toolbar">
        <el-input v-model="query" :prefix-icon="Search" placeholder="搜姓名/单位/手机号/奖品"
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
      <el-table v-loading="loading" :data="winners" stripe max-height="560">
        <el-table-column type="index" label="#" width="56" />
        <el-table-column prop="name" label="姓名" min-width="110" />
        <el-table-column prop="org" label="单位" min-width="130">
          <template #default="{ row }">{{ row.org || '—' }}</template>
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
        <el-table-column label="中奖时间" width="160">
          <template #default="{ row }">{{ fmtDateTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="90">
          <template #default="{ row }">
            <el-button type="danger" link :icon="Delete" @click="removeOne(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && !winners.length" description="还没有中奖记录" :image-size="70" />
    </el-card>
  </div>
</template>

<style scoped>
.block { margin-bottom: 16px; }
.prize-stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
.prize-stat {
  border: 1px solid #e8f1fd; border-radius: 14px; padding: 14px 16px;
  background: rgba(255, 255, 255, 0.85);
}
.prize-stat-name { display: flex; align-items: center; gap: 8px; font-weight: 700; margin-bottom: 6px; }
.prize-stat .el-progress { margin-top: 10px; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.head-tools { display: flex; gap: 10px; }
.search { width: 240px; }
.filter { width: 180px; }
</style>
