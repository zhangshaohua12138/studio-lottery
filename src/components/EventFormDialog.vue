<script setup>
import { reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { api } from '../api.js'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  event: { type: Object, default: null }, // null=新建
})
const emit = defineEmits(['update:modelValue', 'saved', 'unauthorized'])

const form = reactive({
  name: '', description: '', status: 'open',
  allowRepeat: false, scratchLimit: 1, scratchWinRate: 30,
})
const saving = ref(false)

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    const e = props.event
    form.name = e?.name || ''
    form.description = e?.description || ''
    form.status = e?.status || 'open'
    form.allowRepeat = e?.allowRepeat ?? false
    form.scratchLimit = e?.scratchLimit ?? 1
    form.scratchWinRate = e?.scratchWinRate ?? 30
  },
)

async function save() {
  if (!form.name.trim()) {
    ElMessage.warning('请填写活动标题')
    return
  }
  saving.value = true
  try {
    const payload = { ...form, name: form.name.trim() }
    const data = props.event
      ? await api.updateEvent(props.event.id, payload)
      : await api.createEvent(payload)
    ElMessage.success(props.event ? '已保存' : '活动已创建')
    emit('update:modelValue', false)
    emit('saved', data.event)
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    :title="event ? '编辑抽奖活动' : '新建抽奖活动'"
    width="min(560px, 94vw)"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-form label-width="110px">
      <el-form-item label="活动标题" required>
        <el-input v-model="form.name" maxlength="80" placeholder="如：2026 年会抽奖" />
      </el-form-item>
      <el-form-item label="活动说明">
        <el-input v-model="form.description" type="textarea" :rows="2" maxlength="500"
          placeholder="大屏/刮卡页展示，可空" />
      </el-form-item>
      <el-form-item label="活动状态">
        <el-radio-group v-model="form.status">
          <el-radio value="open">开启（可抽奖）</el-radio>
          <el-radio value="closed">关闭</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-form-item label="允许重复中奖">
        <el-switch v-model="form.allowRepeat" />
        <span class="hint">关：中奖者自动移出摇号奖池</span>
      </el-form-item>
      <el-form-item label="刮卡每人限次">
        <el-input-number v-model="form.scratchLimit" :min="1" :max="99" />
        <span class="hint">按手机号（无则姓名）计数</span>
      </el-form-item>
      <el-form-item label="刮卡中奖率">
        <el-input-number v-model="form.scratchWinRate" :min="0" :max="100" />
        <span class="hint">%（奖品抽完后自动全为谢谢参与）</span>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.hint { margin-left: 10px; font-size: 12.5px; color: #7d90a6; }
</style>
