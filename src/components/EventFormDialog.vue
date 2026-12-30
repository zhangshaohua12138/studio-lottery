<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { TYPE_LABEL, api } from '../api.js'

/* 新建/编辑活动：类型决定玩法页（刮刮乐/大转盘/红包雨/滚动抽奖），
   「是否收集信息」开关决定手机参与方式（开=姓名+手机号查重限次，关=免填设备防重复）。
   红包雨额外填时长/红包总数/金额区间/每人上限/大奖。 */
const props = defineProps({
  modelValue: { type: Boolean, default: false },
  event: { type: Object, default: null }, // null=新建
  presetType: { type: String, default: '' }, // 快捷创建预选类型
})
const emit = defineEmits(['update:modelValue', 'saved', 'unauthorized'])

const form = reactive({
  name: '', description: '', type: 'roll', collectInfo: true, status: 'open',
  allowRepeat: false, scratchLimit: 1, scratchWinRate: 30,
  durationSec: 60, total: 200, minYuan: 1, maxYuan: 20, maxPer: 10,
  prizeCount: 3, prizeName: '神秘大奖', unit: '元',
})
const saving = ref(false)
const originalType = ref('')

const isLegacy = computed(() => Boolean(props.event?.legacy))
const typeChanged = computed(() => Boolean(props.event) && form.type !== originalType.value)
const dialogTitle = computed(() => {
  if (props.event) return '编辑抽奖活动'
  return `新建${TYPE_LABEL[form.type] || ''}活动`
})
const limitLabel = computed(() => (form.type === 'wheel' ? '每人限转次数' : '每人限刮次数'))
const limitHint = computed(() =>
  form.collectInfo
    ? '手机自助参与按手机号计数（现场代操作不计次）'
    : '手机免填参与按设备计数（现场代操作不计次）')

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    const e = props.event
    form.name = e?.name || ''
    form.description = e?.description || ''
    form.type = e?.type || props.presetType || 'roll'
    originalType.value = e?.type || ''
    form.collectInfo = e?.collectInfo ?? true
    form.status = e?.status || 'open'
    form.allowRepeat = e?.allowRepeat ?? false
    form.scratchLimit = e?.scratchLimit ?? 1
    form.scratchWinRate = e?.scratchWinRate ?? 30
    const hb = e?.hongbao
    form.durationSec = hb?.durationSec ?? 60
    form.total = hb?.total ?? 200
    form.minYuan = hb?.minYuan ?? 1
    form.maxYuan = hb?.maxYuan ?? 20
    form.maxPer = hb?.maxPer ?? 10
    form.prizeCount = hb?.prizeCount ?? 3
    form.prizeName = hb?.prizeName ?? '神秘大奖'
    form.unit = hb?.unit ?? '元'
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
    // 存量活动明确改了类型才收敛为单玩法；没改类型普通编辑保留三种玩法
    if (isLegacy.value && typeChanged.value) payload.confirmType = true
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
    :title="dialogTitle"
    width="min(580px, 94vw)"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-form label-width="118px">
      <el-form-item label="活动类型" required>
        <el-radio-group v-model="form.type">
          <el-radio value="scratch">刮刮乐</el-radio>
          <el-radio value="wheel">大转盘</el-radio>
          <el-radio value="hongbao">红包雨</el-radio>
          <el-radio value="roll">滚动抽奖（摇号）</el-radio>
          <el-radio value="confetti">礼花炮</el-radio>
        </el-radio-group>
        <div class="field-note">
          类型决定玩法页，五种玩法同属现场抽奖。
          <template v-if="isLegacy && !typeChanged">本场是存量活动，保留三种玩法；改类型并保存后将只显示所选玩法。</template>
          <template v-else-if="isLegacy && typeChanged">保存后本场将只显示「{{ TYPE_LABEL[form.type] }}」玩法，名单/奖品/记录不丢。</template>
        </div>
      </el-form-item>
      <el-form-item label="活动标题" required>
        <el-input v-model="form.name" maxlength="80" placeholder="如：2026 年会抽奖" />
      </el-form-item>
      <el-form-item label="活动说明">
        <el-input v-model="form.description" type="textarea" :rows="2" maxlength="500"
          placeholder="大屏/手机页展示，可空" />
      </el-form-item>
      <el-form-item label="是否收集信息">
        <el-switch v-model="form.collectInfo" />
        <span class="hint">{{ form.collectInfo ? '收集' : '不收集（免填）' }}</span>
        <div class="field-note">
          <template v-if="form.collectInfo">
            开：手机参与填姓名+手机号，按手机号查重、限次，中奖记录带姓名手机号方便核对领奖。
          </template>
          <template v-else>
            关：手机扫码免填直接参与，用设备标识防重复/限次；名单与记录显示「匿名·设备编号」，中奖凭编号核对。
          </template>
        </div>
      </el-form-item>
      <template v-if="form.type === 'hongbao'">
        <el-form-item label="红包雨时长">
          <el-input-number v-model="form.durationSec" :min="5" :max="3600" />
          <span class="hint">秒（开始后倒计时，到时自动结束）</span>
        </el-form-item>
        <el-form-item label="红包总数">
          <el-input-number v-model="form.total" :min="1" :max="100000" />
          <span class="hint">个（抢完自动结束）</span>
        </el-form-item>
        <el-form-item label="金额区间">
          <el-input-number v-model="form.minYuan" :min="0" :max="100000" :precision="2" :step="0.5" />
          <span class="hint">~</span>
          <el-input-number v-model="form.maxYuan" :min="0" :max="100000" :precision="2" :step="0.5" />
          <el-radio-group v-model="form.unit" class="unit-group">
            <el-radio value="元">元</el-radio>
            <el-radio value="积分">积分</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="每人上限">
          <el-input-number v-model="form.maxPer" :min="1" :max="1000" />
          <span class="hint">个（{{ form.collectInfo ? '按手机号' : '按设备' }}计数）</span>
        </el-form-item>
        <el-form-item label="大奖红包">
          <el-input-number v-model="form.prizeCount" :min="0" :max="1000" />
          <span class="hint">个</span>
          <el-input v-model="form.prizeName" maxlength="30" class="prize-name-input"
            placeholder="奖品名，如：神秘大奖" />
          <div class="field-note">大奖红包金额取区间上限并带奖品名，随机混在红包池里；个数填 0 表示不要大奖。</div>
        </el-form-item>
      </template>
      <el-form-item v-if="form.type !== 'hongbao'" label="活动状态">
        <el-radio-group v-model="form.status">
          <el-radio value="open">开启（可抽奖）</el-radio>
          <el-radio value="closed">关闭</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-form-item v-if="form.type === 'roll' || form.type === 'confetti' || isLegacy" label="允许重复中奖">
        <el-switch v-model="form.allowRepeat" />
        <span class="hint">关：中奖者自动移出摇号奖池</span>
      </el-form-item>
      <el-form-item v-if="form.type === 'scratch' || form.type === 'wheel' || isLegacy" :label="limitLabel">
        <el-input-number v-model="form.scratchLimit" :min="1" :max="99" />
        <span class="hint">{{ limitHint }}</span>
      </el-form-item>
      <el-form-item v-if="form.type === 'scratch' || isLegacy" label="刮卡中奖率">
        <el-input-number v-model="form.scratchWinRate" :min="0" :max="100" />
        <span class="hint">%（奖品抽完后自动全为谢谢参与）</span>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">
        {{ event ? '保存' : '创建活动' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.hint { margin-left: 10px; font-size: 12.5px; color: #7d90a6; }
.unit-group { margin-left: 12px; }
.prize-name-input { width: 200px; margin-left: 10px; }
.field-note { width: 100%; margin-top: 6px; font-size: 12.5px; line-height: 1.7; color: #7d90a6; }
</style>
