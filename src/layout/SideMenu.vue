<script setup>
import {
  Calendar, DataBoard, List, MagicStick, Present, Refresh, Star, Tickets, UserFilled,
} from '@element-plus/icons-vue'

/* 左菜单按类型：抽奖活动（全部）+ 刮刮乐 / 大转盘 / 红包雨 / 滚动抽奖 / 礼花炮五个类型入口，
   五类型同属现场抽奖系统。点开活动后下方出现活动内子菜单：
   概览 / 名单 / 奖品（红包雨为红包设置）/ 开始（红包雨为控制台）/ 记录。 */
defineProps({
  active: { type: String, required: true },
  collapsed: { type: Boolean, default: false },
  eventId: { type: String, default: '' },
  eventName: { type: String, default: '' },
  eventType: { type: String, default: '' },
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
        <template #title>抽奖活动（全部）</template>
      </el-menu-item>
      <el-menu-item index="type:scratch">
        <el-icon><Tickets /></el-icon>
        <template #title>刮刮乐</template>
      </el-menu-item>
      <el-menu-item index="type:wheel">
        <el-icon><Refresh /></el-icon>
        <template #title>大转盘</template>
      </el-menu-item>
      <el-menu-item index="type:hongbao">
        <el-icon><Present /></el-icon>
        <template #title>红包雨</template>
      </el-menu-item>
      <el-menu-item index="type:roll">
        <el-icon><MagicStick /></el-icon>
        <template #title>滚动抽奖（摇号）</template>
      </el-menu-item>
      <el-menu-item index="type:confetti">
        <el-icon><Star /></el-icon>
        <template #title>礼花炮</template>
      </el-menu-item>

      <template v-if="eventId">
        <div v-if="!collapsed" class="menu-group-label">{{ eventName || '当前活动' }}</div>
        <el-menu-item index="overview">
          <el-icon><DataBoard /></el-icon>
          <template #title>活动概览 · 大屏/手机链接</template>
        </el-menu-item>
        <el-menu-item index="participants">
          <el-icon><UserFilled /></el-icon>
          <template #title>参与名单</template>
        </el-menu-item>
        <el-menu-item index="prizes">
          <el-icon><Present /></el-icon>
          <template #title>{{ eventType === 'hongbao' ? '红包设置' : '奖品设置' }}</template>
        </el-menu-item>
        <el-menu-item index="draw">
          <el-icon><MagicStick /></el-icon>
          <template #title>{{ eventType === 'hongbao' ? '开始红包雨' : '开始抽奖' }}</template>
        </el-menu-item>
        <el-menu-item index="winners">
          <el-icon><List /></el-icon>
          <template #title>中奖记录</template>
        </el-menu-item>
      </template>
    </el-menu>
    <p v-if="!collapsed" class="menu-hint">
      {{ eventId
        ? '玩法由活动类型决定；大屏与手机参与链接在「活动概览」里。'
        : '点类型看该类活动并可快捷新建，五种玩法同属现场抽奖。' }}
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
