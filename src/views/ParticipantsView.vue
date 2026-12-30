<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Search, Upload } from '@element-plus/icons-vue'
import { api, fmtMoney } from '../api.js'

const props = defineProps({ eventId: { type: String, required: true } })
const emit = defineEmits(['unauthorized', 'event-updated'])

const participants = ref([])
const event = ref(null)
const loading = ref(false)
const importing = ref(false)
const importText = ref('')
const importResult = ref(null)
const query = ref('')

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return participants.value
  return participants.value.filter((p) =>
    p.name.toLowerCase().includes(q) ||
    (p.org || '').toLowerCase().includes(q) ||
    (p.code || '').toLowerCase().includes(q) ||
    (p.phone || '').includes(q) ||
    (p.deviceCode || '').toLowerCase().includes(q))
})
const wonCount = computed(() => participants.value.filter((p) => p.won).length)
const isHongbao = computed(() => event.value?.type === 'hongbao')
const isConfetti = computed(() => event.value?.type === 'confetti')
const importPlaceholder = computed(() =>
  isConfetti.value
    ? '张三,市场部,A001,13800000001\n李四,技术部,B002\n王五'
    : '张三,市场部,13800000001\n李四,技术部,13800000002\n王五')

async function load() {
  loading.value = true
  try {
    const data = await api.listParticipants(props.eventId)
    participants.value = data.participants
    event.value = data.event || null
    if (data.event) emit('event-updated', data.event)
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  } finally {
    loading.value = false
  }
}
onMounted(load)

async function doImport() {
  if (!importText.value.trim()) {
    ElMessage.warning('请先粘贴名单')
    return
  }
  importing.value = true
  try {
    const data = await api.importParticipants(props.eventId, importText.value)
    importResult.value = data
    ElMessage.success(`导入完成：新增 ${data.added} 人，重复跳过 ${data.skipped} 人`)
    if (!data.errors?.length) importText.value = ''
    load()
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  } finally {
    importing.value = false
  }
}
async function removeOne(p) {
  try {
    await api.deleteParticipant(props.eventId, p.id)
    ElMessage.success(`已移除 ${p.name}`)
    load()
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  }
}
async function clearAll() {
  try {
    await ElMessageBox.confirm('确定清空全部参与名单吗？中奖记录不受影响。', '清空名单', {
      type: 'warning', confirmButtonText: '清空', cancelButtonText: '取消',
    })
  } catch { return }
  try {
    await api.clearParticipants(props.eventId)
    ElMessage.success('名单已清空')
    load()
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  }
}
</script>

<template>
  <div>
    <el-card shadow="never" class="block">
      <template #header><span class="sec-title">导入参与名单</span></template>
      <p class="muted small tip">
        <template v-if="isConfetti">
          一行一人，格式：姓名,部门,编号,手机号（部门、编号、手机号可空，只有姓名也可；姓名必填）。
        </template>
        <template v-else>
          一行一人，格式：姓名,单位,手机号（单位、手机号可空，只有姓名也可）。
        </template>
        支持从 Excel 直接复制粘贴；重复的人自动跳过（有手机号按手机号去重，无手机号按姓名+单位）。
        <template v-if="isHongbao && event && !event.collectInfo">
          本场红包雨免填参与：参会者扫抢包码以「匿名·设备编号」加入（设备防重复），下方是已加入名单与抢包战绩。
        </template>
        <template v-else-if="isHongbao">
          本场红包雨收集信息：参会者扫抢包码填姓名+手机号加入（按手机号查重），下方是已加入名单与抢包战绩；导入名单的人用同手机号扫码即认领。
        </template>
        <template v-else-if="event && !event.collectInfo">
          本场免填参与：参会者扫加入码以「匿名·设备编号」入名单（设备防重复），导入名单仍可照常使用。
        </template>
        <template v-else-if="event">
          本场收集信息：参会者也可扫加入码填姓名+手机号入名单（按手机号查重）。
        </template>
      </p>
      <el-input
        v-model="importText" type="textarea" :rows="7"
        :placeholder="importPlaceholder"
      />
      <div class="actions">
        <el-button type="primary" :icon="Upload" :loading="importing" @click="doImport">导入名单</el-button>
        <span v-if="importResult" class="muted small">
          上次导入：新增 {{ importResult.added }} · 重复跳过 {{ importResult.skipped }}
          <template v-if="importResult.errors?.length">· {{ importResult.errors.length }} 行有问题</template>
        </span>
      </div>
      <el-alert
        v-if="importResult?.errors?.length" type="warning" :closable="false" class="errors"
        :title="`以下 ${importResult.errors.length} 行未导入`"
      >
        <div v-for="err in importResult.errors" :key="err.line" class="small">
          第 {{ err.line }} 行：{{ err.text }}（{{ err.reason }}）
        </div>
      </el-alert>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="head-row">
          <span class="sec-title">名单（{{ participants.length }} 人<template v-if="wonCount">，{{ isHongbao ? '已抢到' : '已中奖' }} {{ wonCount }} 人</template>）</span>
          <div class="head-tools">
            <el-input v-model="query" :prefix-icon="Search" placeholder="搜姓名/单位/手机号/编号" clearable class="search" />
            <el-button type="danger" plain :disabled="!participants.length" @click="clearAll">清空名单</el-button>
          </div>
        </div>
      </template>
      <el-empty v-if="!loading && !participants.length" description="名单为空，先在上方导入" :image-size="70" />
      <el-table v-else v-loading="loading" :data="filtered" stripe max-height="560" empty-text="没有匹配的名单">
        <el-table-column type="index" label="#" width="56" />
        <el-table-column prop="name" label="姓名" min-width="120" />
        <el-table-column prop="org" :label="isConfetti ? '部门' : '单位'" min-width="140">
          <template #default="{ row }">{{ row.org || '—' }}</template>
        </el-table-column>
        <el-table-column v-if="isConfetti" prop="code" label="编号" min-width="100">
          <template #default="{ row }">{{ row.code || '—' }}</template>
        </el-table-column>
        <el-table-column prop="phone" label="手机号" min-width="140">
          <template #default="{ row }">{{ row.phone || '—' }}</template>
        </el-table-column>
        <el-table-column label="来源" width="120">
          <template #default="{ row }">
            <el-tag v-if="row.source === 'device'" type="warning" round>匿名设备</el-tag>
            <el-tag v-else-if="row.source === 'join'" type="success" round>扫码加入</el-tag>
            <el-tag v-else type="info" round>导入</el-tag>
          </template>
        </el-table-column>
        <el-table-column v-if="isHongbao" label="抢到" min-width="170">
          <template #default="{ row }">
            <template v-if="row.hbCount">
              {{ row.hbCount }} 个 · {{ fmtMoney(row.hbTotal, event.hongbao?.unit) }}
              <el-tag v-if="row.hbPrizes?.length" type="danger" round size="small">🏆{{ row.hbPrizes.join('、') }}</el-tag>
            </template>
            <span v-else class="muted">还没抢到</span>
          </template>
        </el-table-column>
        <el-table-column v-else label="状态" width="110">
          <template #default="{ row }">
            <el-tag v-if="row.absent" type="danger" round>已弃权</el-tag>
            <el-tag v-else-if="row.won" type="warning" round>已中奖</el-tag>
            <el-tag v-else type="info" round>奖池中</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="90">
          <template #default="{ row }">
            <el-button type="danger" link :icon="Delete" @click="removeOne(row)">移除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>
.block { margin-bottom: 16px; }
.tip { margin: 0 0 12px; line-height: 1.7; }
.actions { display: flex; align-items: center; gap: 12px; margin-top: 12px; flex-wrap: wrap; }
.errors { margin-top: 12px; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.head-tools { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.head-tools .el-button { flex: none; white-space: nowrap; }
.search { width: 220px; }
</style>
