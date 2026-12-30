<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  Delete, Edit, MagicStick, Plus, Present, Refresh, Star, Tickets, Trophy,
} from '@element-plus/icons-vue'
import { HONGBAO_STATE_LABEL, TYPE_LABEL, api, fmtDateTime } from '../api.js'
import EventFormDialog from '../components/EventFormDialog.vue'

/* 活动列表（全部/按类型筛选）+ 醒目快捷创建区：
   刮刮乐 / 大转盘 / 红包雨 / 滚动抽奖 / 礼花炮点卡即建（类型决定玩法页，五类型同属本系统）。 */
const props = defineProps({ typeFilter: { type: String, default: '' } })
const emit = defineEmits(['open-event', 'unauthorized'])

const events = ref([])
const loading = ref(false)
const dialogOpen = ref(false)
const editing = ref(null)
const presetType = ref('')

const QUICK_TYPES = [
  {
    type: 'scratch', icon: Tickets, tone: 'pink',
    desc: '手机扫码刮涂层开奖，每人限次、服务端判定',
  },
  {
    type: 'wheel', icon: Refresh, tone: 'blue',
    desc: '幸运大转盘，扇区按奖品权重，现场或手机自助转',
  },
  {
    type: 'hongbao', icon: Present, tone: 'red',
    desc: '大屏飘红包，手机扫码点抢金额与大奖，服务端判定防超发',
  },
  {
    type: 'roll', icon: MagicStick, tone: 'orange',
    desc: '滚动摇号抽名单，导入或扫码加入后大屏开抽',
  },
  {
    type: 'confetti', icon: Star, tone: 'purple',
    desc: '现场开炮定格中奖，支持临时加奖、退回奖池与缺席弃权',
  },
]
const TYPE_ICON = { scratch: Tickets, wheel: Refresh, hongbao: Present, roll: MagicStick, confetti: Star }
const TYPE_TONE = { scratch: 'pink', wheel: 'blue', hongbao: 'red', roll: 'orange', confetti: 'purple' }

const filtered = computed(() =>
  props.typeFilter
    ? events.value.filter((ev) => ev.type === props.typeFilter)
    : events.value)
const listTitle = computed(() =>
  props.typeFilter ? `${TYPE_LABEL[props.typeFilter]}活动` : '全部活动')
const emptyText = computed(() =>
  props.typeFilter
    ? `还没有${TYPE_LABEL[props.typeFilter]}活动，点上方「${TYPE_LABEL[props.typeFilter]}」卡片快捷创建`
    : '还没有抽奖活动，点上方卡片快捷创建一场吧')

async function load() {
  loading.value = true
  try {
    const data = await api.listEvents()
    events.value = data.events
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function quickCreate(type) {
  editing.value = null
  presetType.value = type
  dialogOpen.value = true
}
function edit(ev) {
  editing.value = ev
  presetType.value = ''
  dialogOpen.value = true
}
function onSaved(ev) {
  const wasCreating = !editing.value
  editing.value = null
  if (wasCreating && ev) {
    // 快捷创建后直接进入活动，接着设奖品/名单/链接
    emit('open-event', ev)
  } else {
    load()
  }
}
async function remove(ev) {
  try {
    await ElMessageBox.confirm(
      `确定删除活动「${ev.name}」吗？名单、奖品与中奖记录会一并删除，不可恢复。`,
      '删除活动', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch { return }
  try {
    await api.deleteEvent(ev.id)
    ElMessage.success('已删除')
    load()
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  }
}
async function toggleStatus(ev) {
  try {
    await api.updateEvent(ev.id, { status: ev.status === 'open' ? 'closed' : 'open' })
    ElMessage.success(ev.status === 'open' ? '已关闭抽奖' : '已开启抽奖')
    load()
  } catch (e) {
    if (e.status === 401) emit('unauthorized')
    else ElMessage.error(e.message)
  }
}
</script>

<template>
  <div>
    <!-- 快捷创建 -->
    <section class="quick-section">
      <div class="quick-head">
        <span class="sec-title">快捷创建</span>
        <span class="muted small">点选类型即建活动，类型决定玩法页；创建时可开关「是否收集信息」。</span>
      </div>
      <div class="quick-grid">
        <button
          v-for="q in QUICK_TYPES" :key="q.type" type="button"
          class="quick-card" :class="{ current: typeFilter === q.type }"
          @click="quickCreate(q.type)"
        >
          <span class="quick-icon" :class="q.tone">
            <el-icon :size="24"><component :is="q.icon" /></el-icon>
          </span>
          <span class="quick-name">{{ TYPE_LABEL[q.type] }}</span>
          <span class="quick-desc">{{ q.desc }}</span>
          <span class="quick-action">
            <el-icon><Plus /></el-icon>
            新建{{ TYPE_LABEL[q.type] }}
          </span>
        </button>
      </div>
    </section>

    <div class="list-head">
      <span class="sec-title">{{ listTitle }}（{{ filtered.length }}）</span>
      <span v-if="typeFilter" class="muted small">
        只看{{ TYPE_LABEL[typeFilter] }}；存量活动已按原玩法归类，保留三种玩法。
      </span>
    </div>

    <el-empty v-if="!loading && !filtered.length" class="empty-panel" :description="emptyText" />
    <div v-else v-loading="loading" class="event-grid">
      <el-card v-for="ev in filtered" :key="ev.id" class="event-card" shadow="never">
        <div class="event-head">
          <span class="event-icon" :class="TYPE_TONE[ev.type]">
            <el-icon :size="22"><component :is="TYPE_ICON[ev.type] || Trophy" /></el-icon>
          </span>
          <div class="event-titles">
            <div class="event-name">{{ ev.name }}</div>
            <div class="muted small">{{ fmtDateTime(ev.createdAt) }} 创建</div>
          </div>
          <el-tag
            v-if="ev.type === 'hongbao'"
            :type="ev.stats.hbState === 'running' ? 'danger' : ev.stats.hbState === 'ended' ? 'info' : 'warning'"
            round
          >
            红包雨{{ HONGBAO_STATE_LABEL[ev.stats.hbState] || '' }}
          </el-tag>
          <el-tag v-else :type="ev.status === 'open' ? 'success' : 'info'" round>
            {{ ev.status === 'open' ? '抽奖开启' : '已关闭' }}
          </el-tag>
        </div>
        <div class="event-tags">
          <el-tag round size="small">{{ TYPE_LABEL[ev.type] || ev.type }}</el-tag>
          <el-tag v-if="ev.legacy" type="info" round size="small">存量 · 三玩法</el-tag>
          <el-tag :type="ev.collectInfo ? 'primary' : 'warning'" round size="small">
            {{ ev.collectInfo ? '收集信息' : '免填参与' }}
          </el-tag>
        </div>
        <p class="event-desc">{{ ev.description || '暂无活动说明' }}</p>
        <div v-if="ev.type === 'hongbao'" class="event-stats">
          <span>已加入 <b>{{ ev.stats.playerCount }}</b> 人</span>
          <span>红包 <b>{{ ev.stats.prizeTotal }}</b> 个</span>
          <span>已抢 <b>{{ ev.stats.grabbedCount }}</b></span>
          <span>剩余 <b>{{ ev.stats.remainingPrize }}</b></span>
        </div>
        <div v-else class="event-stats">
          <span>参与 <b>{{ ev.stats.participantCount }}</b> 人</span>
          <span>奖品 <b>{{ ev.stats.prizeTotal }}</b> 份</span>
          <span>已中奖 <b>{{ ev.stats.winnerCount }}</b></span>
          <span>剩余 <b>{{ ev.stats.remainingPrize }}</b></span>
        </div>
        <div class="event-actions">
          <el-button type="primary" size="small" @click="emit('open-event', ev)">进入活动</el-button>
          <el-button v-if="ev.type !== 'hongbao'" size="small" @click="toggleStatus(ev)">{{ ev.status === 'open' ? '关闭' : '开启' }}</el-button>
          <el-button size="small" :icon="Edit" @click="edit(ev)">编辑</el-button>
          <el-button size="small" type="danger" plain :icon="Delete" @click="remove(ev)">删除</el-button>
        </div>
      </el-card>
    </div>

    <EventFormDialog
      v-model="dialogOpen" :event="editing" :preset-type="presetType"
      @saved="onSaved" @unauthorized="emit('unauthorized')"
    />
  </div>
</template>

<style scoped>
/* 快捷创建区：四卡等高，整卡可点，当前筛选类型描边提示 */
.quick-section { margin-bottom: 22px; }
.quick-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.quick-grid {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(min(230px, 100%), 1fr));
  gap: 14px; align-items: stretch;
}
.quick-card {
  height: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: 8px;
  text-align: left; font-family: inherit; cursor: pointer;
  padding: 18px; border-radius: 18px; box-sizing: border-box;
  background: rgba(255, 255, 255, 0.92);
  border: 1.5px solid rgba(190, 215, 248, 0.7);
  box-shadow: 0 10px 30px -12px rgba(47, 123, 255, 0.18), 0 2px 8px rgba(47, 123, 255, 0.06);
  transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}
.quick-card:hover {
  transform: translateY(-2px); border-color: #2f7bff;
  box-shadow: 0 16px 34px -14px rgba(47, 123, 255, 0.35);
}
.quick-card.current { border-color: #2f7bff; box-shadow: 0 0 0 3px rgba(47, 123, 255, 0.15); }
.quick-icon {
  width: 50px; height: 50px; border-radius: 15px; display: grid; place-items: center; flex: none;
}
.quick-icon.pink { background: #ffe7f0; color: #e7548c; }
.quick-icon.blue { background: #e3efff; color: #2f7bff; }
.quick-icon.red { background: #ffe3e0; color: #d92d20; }
.quick-icon.orange { background: #fff0dd; color: #e8890c; }
.quick-icon.purple { background: #f0e7ff; color: #7c3aed; }
.quick-name {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 17px; font-weight: 700; color: #1d2b3a; white-space: nowrap;
}
.quick-desc { font-size: 13px; line-height: 1.65; color: #7d90a6; }
.quick-action {
  margin-top: auto; padding-top: 8px; white-space: nowrap;
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 13.5px; font-weight: 600; color: #2f7bff;
}
.list-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }

.event-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr));
  gap: 16px;
  align-items: stretch;
}
/* 活动卡等高：卡体撑满、操作按钮一行贴底对齐 */
.event-card { height: 100%; display: flex; flex-direction: column; }
.event-card :deep(.el-card__body) { flex: 1; display: flex; flex-direction: column; }
.event-head { display: flex; align-items: center; gap: 12px; }
.event-icon {
  flex: none; width: 46px; height: 46px; border-radius: 14px;
  display: grid; place-items: center; background: #ffe7f0; color: #e7548c;
}
.event-icon.blue { background: #e3efff; color: #2f7bff; }
.event-icon.red { background: #ffe3e0; color: #d92d20; }
.event-icon.orange { background: #fff0dd; color: #e8890c; }
.event-icon.purple { background: #f0e7ff; color: #7c3aed; }
.event-titles { flex: 1; min-width: 0; }
.event-name { font-size: 16px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.event-tags { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 12px; }
.event-desc {
  margin: 10px 0 0; color: #7d90a6; font-size: 13px; line-height: 1.6;
  min-height: 42px; display: -webkit-box; -webkit-line-clamp: 2;
  -webkit-box-orient: vertical; overflow: hidden;
}
.event-stats { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 14px; font-size: 13px; color: #7d90a6; }
.event-stats b { color: #1d2b3a; font-size: 15px; }
.event-actions { display: flex; gap: 8px; flex-wrap: nowrap; margin-top: auto; padding-top: 16px; }
.event-actions .el-button { flex: none; white-space: nowrap; }
@media (max-width: 480px) { .event-actions { flex-wrap: wrap; } }
</style>
