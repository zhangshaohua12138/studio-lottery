<script setup>
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Edit, Plus } from '@element-plus/icons-vue'
import { api } from '../api.js'

const props = defineProps({ eventId: { type: String, required: true } })
const emit = defineEmits(['unauthorized'])

const prizes = ref([])
const loading = ref(false)
const dialogOpen = ref(false)
const editing = ref(null)
const saving = ref(false)
const form = reactive({ name: '', level: '', quantity: 1, weight: null, kind: 'prize' })

async function load() {
  loading.value = true
  try {
    const data = await api.listPrizes(props.eventId)
    prizes.value = data.prizes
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
  <div>
    <div class="toolbar">
      <el-button type="primary" :icon="Plus" @click="openCreate">添加奖品</el-button>
      <span class="muted small">
        转盘扇区与刮卡选奖按权重/剩余数量分配；加一个「谢谢参与」可让转盘有落空扇区。
      </span>
    </div>
    <el-card shadow="never">
      <el-empty v-if="!loading && !prizes.length" description="还没有奖品，先添加：一等奖、二等奖、幸运奖…" :image-size="70" />
      <el-table v-else v-loading="loading" :data="prizes" stripe>
        <el-table-column prop="level" label="等级" width="120">
          <template #default="{ row }">{{ row.level || '—' }}</template>
        </el-table-column>
        <el-table-column prop="name" label="奖品名称" min-width="180" />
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
        <el-table-column label="操作" width="150">
          <template #default="{ row }">
            <el-button link type="primary" :icon="Edit" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" :icon="Delete" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-dialog v-model="dialogOpen" :title="editing ? '编辑奖品' : '添加奖品'" width="min(520px, 94vw)">
      <el-form label-width="100px">
        <el-form-item label="类型">
          <el-radio-group v-model="form.kind">
            <el-radio value="prize">奖品</el-radio>
            <el-radio value="thanks">谢谢参与（转盘落空扇区）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="奖品名称" required>
          <el-input v-model="form.name" maxlength="60"
            :placeholder="form.kind === 'thanks' ? '谢谢参与' : '如：华为平板 / 200 元红包'" />
        </el-form-item>
        <el-form-item label="等级">
          <el-input v-model="form.level" maxlength="30" placeholder="如：一等奖 / 二等奖 / 幸运奖，可空" />
        </el-form-item>
        <el-form-item label="数量">
          <el-input-number v-model="form.quantity" :min="1" :max="100000" />
          <span class="hint">{{ form.kind === 'thanks' ? '谢谢参与不扣数量' : '抽完即止' }}</span>
        </el-form-item>
        <el-form-item label="转盘权重">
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
</style>
