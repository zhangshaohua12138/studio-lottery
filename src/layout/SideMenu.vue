<script setup>
import { Calendar, DataBoard, Present, List, MagicStick, UserFilled } from '@element-plus/icons-vue'

defineProps({
  active: { type: String, required: true },
  collapsed: { type: Boolean, default: false },
  eventId: { type: String, default: '' },
  eventName: { type: String, default: '' },
})
const emit = defineEmits(['select'])
</script>

<template>
  <div>
    <el-menu
      class="side-menu"
      :default-active="active"
      :collapse="collapsed"
      :collapse-transition="false"
      @select="(index) => emit('select', index)"
    >
      <el-menu-item index="events">
        <el-icon><Calendar /></el-icon>
        <template #title>抽奖活动</template>
      </el-menu-item>
      <template v-if="eventId">
        <div v-if="!collapsed" class="menu-group-label">{{ eventName || '当前活动' }}</div>
        <el-menu-item index="overview">
          <el-icon><DataBoard /></el-icon>
          <template #title>活动概览 · 大屏/刮卡链接</template>
        </el-menu-item>
        <el-menu-item index="participants">
          <el-icon><UserFilled /></el-icon>
          <template #title>参与名单</template>
        </el-menu-item>
        <el-menu-item index="prizes">
          <el-icon><Present /></el-icon>
          <template #title>奖品设置</template>
        </el-menu-item>
        <el-menu-item index="draw">
          <el-icon><MagicStick /></el-icon>
          <template #title>开始抽奖</template>
        </el-menu-item>
        <el-menu-item index="winners">
          <el-icon><List /></el-icon>
          <template #title>中奖记录</template>
        </el-menu-item>
      </template>
    </el-menu>
    <p v-if="!collapsed" class="menu-hint">
      {{ eventId ? '摇号、转盘、刮刮卡在「开始抽奖」里切换；大屏页免登录单独打开。' : '点开一场活动后，这里会出现名单、奖品与抽奖。' }}
    </p>
  </div>
</template>

<style scoped>
.side-menu { border-right: 0; background: transparent; }
.side-menu:not(.el-menu--collapse) { width: 100%; }
.menu-group-label {
  margin: 16px 12px 6px; font-size: 12px; font-weight: 700;
  letter-spacing: 0.04em; color: #8fb3e8;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.menu-hint { margin: 18px 12px 0; font-size: 12px; line-height: 1.7; color: #a9b8ca; }
</style>
