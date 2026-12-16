<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Edit, Plus, Trophy } from '@element-plus/icons-vue'
import { api, fmtDateTime } from '../api.js'
import EventFormDialog from '../components/EventFormDialog.vue'

const emit = defineEmits(['open-event', 'unauthorized'])
const events = ref([])
const loading = ref(false)
const dialogOpen = ref(false)
const editing = ref(null)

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

function create() {
  editing.value = null
  dialogOpen.value = true
}
function edit(ev) {
  editing.value = ev
  dialogOpen.value = true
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
    <div class="toolbar">
      <el-button type="primary" :icon="Plus" @click="create">新建抽奖活动</el-button>
      <span class="muted small">一场活动同时支持摇号滚动、幸运大转盘、刮刮卡三种玩法。</span>
    </div>

    <el-empty v-if="!loading && !events.length" description="还没有抽奖活动，先新建一场吧" />
    <div v-else v-loading="loading" class="event-grid">
      <el-card v-for="ev in events" :key="ev.id" class="event-card" shadow="never">
        <div class="event-head">
          <span class="event-icon"><el-icon :size="22"><Trophy /></el-icon></span>
          <div class="event-titles">
            <div class="event-name">{{ ev.name }}</div>
            <div class="muted small">{{ fmtDateTime(ev.createdAt) }} 创建</div>
          </div>
          <el-tag :type="ev.status === 'open' ? 'success' : 'info'" round>
            {{ ev.status === 'open' ? '抽奖开启' : '已关闭' }}
          </el-tag>
        </div>
        <p v-if="ev.description" class="event-desc">{{ ev.description }}</p>
        <div class="event-stats">
          <span>参与 <b>{{ ev.stats.participantCount }}</b> 人</span>
          <span>奖品 <b>{{ ev.stats.prizeTotal }}</b> 份</span>
          <span>已中奖 <b>{{ ev.stats.winnerCount }}</b></span>
          <span>剩余 <b>{{ ev.stats.remainingPrize }}</b></span>
        </div>
        <div class="event-actions">
          <el-button type="primary" @click="emit('open-event', ev)">进入活动</el-button>
          <el-button @click="toggleStatus(ev)">{{ ev.status === 'open' ? '关闭' : '开启' }}</el-button>
          <el-button :icon="Edit" @click="edit(ev)">编辑</el-button>
          <el-button type="danger" plain :icon="Delete" @click="remove(ev)">删除</el-button>
        </div>
      </el-card>
    </div>

    <EventFormDialog v-model="dialogOpen" :event="editing" @saved="load" @unauthorized="emit('unauthorized')" />
  </div>
</template>

<style scoped>
.event-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 16px;
}
.event-head { display: flex; align-items: center; gap: 12px; }
.event-icon {
  flex: none; width: 46px; height: 46px; border-radius: 14px;
  display: grid; place-items: center; background: #ffe7f0; color: #e7548c;
}
.event-titles { flex: 1; min-width: 0; }
.event-name { font-size: 16px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.event-desc { margin: 12px 0 0; color: #7d90a6; font-size: 13px; line-height: 1.6; }
.event-stats { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 14px; font-size: 13px; color: #7d90a6; }
.event-stats b { color: #1d2b3a; font-size: 15px; }
.event-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
</style>
