<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Edit, Plus } from '@element-plus/icons-vue'
import { HONGBAO_STATE_LABEL, api, fmtMoney } from '../api.js'

const props = defineProps({ eventId: { type: String, required: true } })
const emit = defineEmits(['unauthorized', 'event-updated'])

const prizes = ref([])
const event = ref(null)
const loading = ref(false)
/* 谢谢参与扇区与转盘权重只对大转盘（及存量三玩法）有意义 */
const isWheel = computed(() => event.value?.type === 'wheel' || event.value?.legacy)
const isConfetti = computed(() => event.value?.type === 'confetti')
const toolbarHint = computed(() => {
  if (!event.value) return ''
  if (event.value.type === 'scratch' && !event.value.legacy) {
    return '刮刮乐按中奖率判定，选奖按奖品剩余数量分配；奖品抽完后自动全为谢谢参与。'
  }
  if (event.value.type === 'roll' && !event.value.legacy) {
    return '滚动抽奖按奖品数量抽取，中奖者默认移出奖池（活动设置可改）。'
  }
  if (isConfetti.value) {
    return '礼花炮按档位配奖项：档位名（如一等奖）、奖品名、名额；大屏开炮时按剩余名额抽取，可现场临时加奖。'
  }
  return '转盘扇区与刮卡选奖按权重/剩余数量分配；加一个「谢谢参与」可让转盘有落空扇区。'
})
const isHongbao = computed(() => event.value?.type === 'hongbao')
const hbForm = reactive({
  durationSec: 60, total: 200, minYuan: 1, maxYuan: 20, maxPer: 10,
  prizeCount: 0, prizeName: '', unit: '元',
})
const hbSaving = ref(false)
function fillHbForm() {
  const hb = event.value?.hongbao
  if (!hb) return
  Object.assign(hbForm, {
    durationSec: hb.durationSec, total: hb.total, minYuan: hb.minYuan, maxYuan: hb.maxYuan,
    maxPer: hb.maxPer, prizeCount: hb.prizeCount, prizeName: hb.prizeName, unit: hb.unit,
  })
}
async function saveHongbao() {
  hbSaving.value = true
  try {
    const data = await api.updateEvent(props.eventId, { ...hbForm })
    event.value = data.event
    emit('event-updated', data.event)
    fillHbForm()
    ElMessage.success(event.value.stats.hbState === 'ended'
      ? '已保存，重置红包雨后按新设置生效'
      : '红包设置已保存，红包池已按新设置生成')
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  } finally {
    hbSaving.value = false
  }
}
const dialogOpen = ref(false)
const editing = ref(null)
const saving = ref(false)
const form = reactive({ name: '', level: '', quantity: 1, weight: null, kind: 'prize' })

async function load() {
  loading.value = true
  try {
    const data = await api.listPrizes(props.eventId)
    prizes.value = data.prizes
    event.value = data.event || null
    if (data.event) emit('event-updated', data.event)
    fillHbForm()
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function openCreate() {
  editing.value = null
  Object.assign(form, { name: '', level: '', quantity: 1, weight: null, kind: 'prize' })
  dialogOpen.value = true
}
function openEdit(p) {
  editing.value = p
  Object.assign(form, {
    name: p.name, level: p.level, quantity: p.quantity, weight: p.weight, kind: p.kind,
  })
  dialogOpen.value = true
}
async function save() {
  if (!form.name.trim()) {
    ElMessage.warning('请填写奖品名称')
    return
  }
  saving.value = true
  try {
    const payload = { ...form, name: form.name.trim() }
    if (payload.weight === null || payload.weight === '') delete payload.weight
    if (editing.value) await api.updatePrize(props.eventId, editing.value.id, payload)
    else await api.createPrize(props.eventId, payload)
    ElMessage.success('已保存')
    dialogOpen.value = false
    load()
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  } finally {
    saving.value = false
  }
}
async function remove(p) {
  try {
    await ElMessageBox.confirm(
      `确定删除奖品「${p.name}」吗？已抽出的中奖记录保留，但该奖项不再可抽。`,
      '删除奖品', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch { return }
  try {
    await api.deletePrize(props.eventId, p.id)
    ElMessage.success('已删除')
    load()
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  }
}
</script>

<template>
  <div v-if="isHongbao">
    <el-card shadow="never" class="block">
      <template #header>
        <div class="head-row">
          <span class="sec-title">红包设置</span>
          <el-tag
            :type="event.stats.hbState === 'running' ? 'danger' : event.stats.hbState === 'ended' ? 'info' : 'warning'"
            round
          >
            {{ HONGBAO_STATE_LABEL[event.stats.hbState] || '' }} · 剩余 {{ event.stats.remainingPrize }} 个 · 已抢 {{ event.stats.grabbedCount }} 个
          </el-tag>
        </div>
      </template>
      <p class="muted small tip">
        红包池按设置预生成、服务端判定出池：金额区间内随机，大奖红包金额取上限并带奖品名。
        待开始时改设置会立即重新生成红包池；进行中不能改，先结束本场；已结束改设置在重置后生效。
      </p>
      <el-form label-width="118px" class="hb-form">
        <el-form-item label="红包雨时长">
          <el-input-number v-model="hbForm.durationSec" :min="5" :max="3600" />
          <span class="hint">秒（到时自动结束）</span>
        </el-form-item>
        <el-form-item label="红包总数">
          <el-input-number v-model="hbForm.total" :min="1" :max="100000" />
          <span class="hint">个（抢完自动结束）</span>
        </el-form-item>
        <el-form-item label="金额区间">
          <el-input-number v-model="hbForm.minYuan" :min="0" :max="100000" :precision="2" :step="0.5" />
          <span class="hint">~</span>
          <el-input-number v-model="hbForm.maxYuan" :min="0" :max="100000" :precision="2" :step="0.5" />
          <el-radio-group v-model="hbForm.unit" class="unit-group">
            <el-radio value="元">元</el-radio>
            <el-radio value="积分">积分</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="每人上限">
          <el-input-number v-model="hbForm.maxPer" :min="1" :max="1000" />
          <span class="hint">个（{{ event.collectInfo ? '按手机号' : '按设备' }}计数，另有 200ms 限速防连点脚本）</span>
        </el-form-item>
        <el-form-item label="大奖红包">
          <el-input-number v-model="hbForm.prizeCount" :min="0" :max="1000" />
          <span class="hint">个</span>
          <el-input v-model="hbForm.prizeName" maxlength="30" class="prize-name-input"
            placeholder="奖品名，如：神秘大奖" />
          <span class="hint">个数填 0 表示不要大奖</span>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="hbSaving" @click="saveHongbao">保存红包设置</el-button>
          <span v-if="event.hongbao" class="hint">
            当前：{{ event.hongbao.durationSec }} 秒 · {{ event.hongbao.total }} 个 ·
            {{ fmtMoney(event.hongbao.minYuan, event.hongbao.unit) }}~{{ fmtMoney(event.hongbao.maxYuan, event.hongbao.unit) }} ·
            每人限 {{ event.hongbao.maxPer }} 个<template v-if="event.hongbao.prizeCount"> · {{ event.hongbao.prizeCount }} 个「{{ event.hongbao.prizeName }}」</template>
          </span>
        </el-form-item>
      </el-form>
    </el-card>
  </div>
  <div v-else>
    <div class="toolbar">
      <el-button type="primary" :icon="Plus" @click="openCreate">{{ isConfetti ? '添加奖项档位' : '添加奖品' }}</el-button>
      <span class="muted small">{{ toolbarHint }}</span>
    </div>
    <el-card shadow="never">
      <el-empty v-if="!loading && !prizes.length" description="还没有奖品，先添加：一等奖、二等奖、幸运奖…" :image-size="70" />
      <el-table v-else v-loading="loading" :data="prizes" stripe>
        <el-table-column prop="level" :label="isConfetti ? '档位名' : '等级'" width="120">
          <template #default="{ row }">{{ row.level || '—' }}</template>
        </el-table-column>
        <el-table-column prop="name" :label="isConfetti ? '奖品名' : '奖品名称'" min-width="180" />
        <el-table-column label="类型" width="110">
          <template #default="{ row }">
            <el-tag v-if="row.kind === 'thanks'" type="info" round>谢谢参与</el-tag>
            <el-tag v-else type="warning" round>奖品</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="quantity" label="数量" width="90" />
        <el-table-column v-if="isWheel" prop="weight" label="转盘权重" width="100" />
        <el-table-column prop="won" label="已抽出" width="90" />
        <el-table-column label="剩余" width="90">
          <template #default="{ row }">{{ row.remaining === null ? '不限' : row.remaining }}</template>
        </el-table-column>
        <el-table-column label="操作" width="150">
          <template #default="{ row }">
            <el-button link type="primary" :icon="Edit" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" :icon="Delete" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-dialog v-model="dialogOpen" :title="editing ? (isConfetti ? '编辑奖项档位' : '编辑奖品') : (isConfetti ? '添加奖项档位' : '添加奖品')" width="min(520px, 94vw)">
      <el-form label-width="100px">
        <el-form-item v-if="isWheel" label="类型">
          <el-radio-group v-model="form.kind">
            <el-radio value="prize">奖品</el-radio>
            <el-radio value="thanks">谢谢参与（转盘落空扇区）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="isConfetti ? '奖品名' : '奖品名称'" required>
          <el-input v-model="form.name" maxlength="60"
            :placeholder="form.kind === 'thanks' ? '谢谢参与' : '如：华为平板 / 200 元红包'" />
        </el-form-item>
        <el-form-item :label="isConfetti ? '档位名' : '等级'">
          <el-input v-model="form.level" maxlength="30" placeholder="如：一等奖 / 二等奖 / 幸运奖，可空" />
        </el-form-item>
        <el-form-item :label="isConfetti ? '名额' : '数量'">
          <el-input-number v-model="form.quantity" :min="1" :max="100000" />
          <span class="hint">{{ form.kind === 'thanks' ? '谢谢参与不扣数量' : '抽完即止' }}</span>
        </el-form-item>
        <el-form-item v-if="isWheel" label="转盘权重">
          <el-input-number v-model="form.weight" :min="1" :max="100000" placeholder="默认=数量" />
          <span class="hint">扇区角度与中奖概率按权重，留空默认等于数量</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.hint { margin-left: 10px; font-size: 12.5px; color: #7d90a6; }
.block { margin-bottom: 16px; }
.tip { margin: 0 0 16px; line-height: 1.7; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.unit-group { margin-left: 12px; }
.prize-name-input { width: 200px; margin-left: 10px; }
</style>
