<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Expand, Fold, Menu, OfficeBuilding, Reading, SwitchButton } from '@element-plus/icons-vue'
import SideMenu from './SideMenu.vue'

/* 管理端布局（与会议物料同一视觉）：亮蓝顶栏 / 白色左菜单（选中蓝药丸）/ 浅蓝渐变内容区。 */
defineProps({
  active: { type: String, required: true },
  title: { type: String, required: true },
  eventId: { type: String, default: '' },
  eventName: { type: String, default: '' },
  eventType: { type: String, default: '' },
})
const emit = defineEmits(['navigate', 'logout'])

const collapsed = ref(false)
const drawerOpen = ref(false)
const isMobile = ref(false)
let mediaQuery = null

function onMediaChange(event) {
  isMobile.value = event.matches
  if (!event.matches) drawerOpen.value = false
}
onMounted(() => {
  mediaQuery = window.matchMedia('(max-width: 820px)')
  isMobile.value = mediaQuery.matches
  mediaQuery.addEventListener?.('change', onMediaChange)
})
onBeforeUnmount(() => mediaQuery?.removeEventListener?.('change', onMediaChange))

const asideWidth = computed(() => (collapsed.value ? '68px' : '228px'))

function onSelect(index) {
  drawerOpen.value = false
  emit('navigate', index)
}
</script>

<template>
  <el-container class="admin-shell">
    <div class="shell-frame">
      <el-header class="admin-header" height="auto">
        <div class="header-left">
          <el-button v-if="isMobile" text class="icon-btn" aria-label="打开菜单" @click="drawerOpen = true">
            <el-icon :size="20"><Menu /></el-icon>
          </el-button>
          <el-button
            v-else
            text
            class="icon-btn"
            :aria-label="collapsed ? '展开菜单' : '折叠菜单'"
            @click="collapsed = !collapsed"
          >
            <el-icon :size="20"><Expand v-if="collapsed" /><Fold v-else /></el-icon>
          </el-button>
          <div class="header-title-row">
            <el-icon class="header-book" :size="19"><Reading /></el-icon>
            <span class="header-title">现场抽奖管理端</span>
          </div>
        </div>
        <div class="header-right">
          <el-link class="official-link" href="../" :underline="false">
            <el-icon :size="16"><OfficeBuilding /></el-icon>
            <span>返回官网</span>
          </el-link>
          <el-button text class="logout-btn" @click="emit('logout')">
            <el-icon :size="16"><SwitchButton /></el-icon>
            <span class="logout-text">退出登录</span>
          </el-button>
        </div>
      </el-header>

      <el-container class="admin-body">
        <el-aside v-if="!isMobile" class="admin-aside" :width="asideWidth">
          <SideMenu
            :active="active"
            :collapsed="collapsed"
            :event-id="eventId"
            :event-name="eventName"
            :event-type="eventType"
            @select="onSelect"
          />
        </el-aside>

        <el-main class="admin-main">
          <div class="main-deco" aria-hidden="true"></div>
          <div class="main-inner">
            <el-breadcrumb class="page-crumb" separator="/">
              <el-breadcrumb-item>现场抽奖管理端</el-breadcrumb-item>
              <el-breadcrumb-item v-if="eventName && !active.startsWith('type:') && active !== 'events'">{{ eventName }}</el-breadcrumb-item>
              <el-breadcrumb-item>{{ title }}</el-breadcrumb-item>
            </el-breadcrumb>
            <h1 class="page-title">{{ title }}</h1>
            <slot />
          </div>
        </el-main>
      </el-container>
    </div>

    <el-drawer v-model="drawerOpen" direction="ltr" size="252px" title="现场抽奖管理端" class="menu-drawer">
      <SideMenu :active="active" :event-id="eventId" :event-name="eventName" :event-type="eventType" @select="onSelect" />
    </el-drawer>
  </el-container>
</template>

<style scoped>
.admin-shell {
  height: 100vh;
  height: 100dvh;
  padding: 14px;
  background:
    radial-gradient(900px 480px at 85% -10%, rgba(147, 197, 253, 0.45), transparent 60%),
    radial-gradient(700px 420px at -10% 110%, rgba(191, 219, 254, 0.5), transparent 60%),
    linear-gradient(160deg, #eef5ff 0%, #f7faff 55%, #eef4ff 100%);
  box-sizing: border-box;
}
.shell-frame {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-radius: 20px;
  overflow: hidden;
  box-shadow: 0 24px 60px -24px rgba(47, 123, 255, 0.35), 0 4px 18px rgba(47, 123, 255, 0.08);
  background: #fff;
}
.admin-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 10px 20px;
  color: #fff;
  background:
    radial-gradient(520px 160px at 92% -40%, rgba(255, 255, 255, 0.28), transparent 65%),
    linear-gradient(92deg, #2f7bff 0%, #3b8cff 55%, #4a9bff 100%);
  z-index: 10;
}
.header-left,
.header-right {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.header-right { flex: none; gap: 8px; }
.icon-btn {
  padding: 6px;
  color: #fff;
  border-radius: 8px;
  transition: background-color 0.18s ease, color 0.18s ease;
}
/* 选择器加重：压过 Element Plus text 按钮自带的灰色 hover 底 */
.admin-header .icon-btn.el-button:hover,
.admin-header .icon-btn.el-button:focus-visible { background: rgba(255, 255, 255, 0.16); color: #fff; }
.admin-header .icon-btn.el-button:active { background: rgba(255, 255, 255, 0.24); color: #fff; }
.header-title-row { display: flex; align-items: center; gap: 8px; }
.header-book { color: #dbeafe; }
.header-title { font-size: 17px; font-weight: 700; letter-spacing: 0.02em; white-space: nowrap; }
/* 顶栏右上角统一规范：14px/500、图标 16px、图标与文字 gap 6px、项间距 8px（按钮自带 6px 10px 内边距）、hover 浅白半透明底 */
.official-link,
.logout-btn {
  display: inline-flex;
  align-items: center;
  height: auto;
  padding: 6px 10px;
  border-radius: 8px;
  background: transparent;
  color: #fff;
  font-size: 14px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  transition: background-color 0.18s ease, color 0.18s ease;
}
/* hover：浅白半透明圆角底浮现，文字图标保持纯白（不再降透明度）；
   选择器加重压过 Element Plus 自带灰色 hover 底 */
.header-right .official-link.el-link:hover,
.header-right .official-link.el-link:focus-visible,
.header-right .logout-btn.el-button:hover,
.header-right .logout-btn.el-button:focus-visible {
  color: #fff;
  background: rgba(255, 255, 255, 0.16);
}
.header-right .official-link.el-link:active,
.header-right .logout-btn.el-button:active {
  color: #fff;
  background: rgba(255, 255, 255, 0.24);
}
.official-link :deep(.el-link__inner),
.logout-btn :deep(> span) {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.official-link .el-icon,
.logout-btn .el-icon { width: 16px; height: 16px; font-size: 16px; flex: none; }
.admin-body { flex: 1; min-height: 0; }
.admin-aside {
  background: #fff;
  border-right: 1px solid #e8f1fd;
  overflow-x: hidden;
  overflow-y: auto;
  transition: width 0.2s ease;
  padding: 16px 10px;
  box-sizing: border-box;
}
.admin-main {
  position: relative;
  overflow-y: auto;
  padding: 22px 24px 44px;
  background:
    radial-gradient(760px 340px at 110% -6%, rgba(165, 205, 255, 0.5), transparent 62%),
    radial-gradient(620px 380px at -12% 108%, rgba(196, 224, 255, 0.55), transparent 62%),
    linear-gradient(165deg, #eaf3ff 0%, #f4f9ff 48%, #e9f2ff 100%);
}
.main-deco {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(420px 150px at 78% 12%, rgba(255, 255, 255, 0.65), transparent 70%),
    radial-gradient(360px 130px at 18% 88%, rgba(255, 255, 255, 0.5), transparent 70%);
}
.main-inner { position: relative; max-width: 1440px; margin: 0 auto; }
.page-crumb { margin-bottom: 8px; }
.page-title { margin: 0 0 18px; font-size: 22px; font-weight: 700; color: #1d2b3a; }
@media (max-width: 820px) {
  .admin-shell { padding: 0; }
  .shell-frame { border-radius: 0; box-shadow: none; }
  .admin-header { padding: 10px 12px; }
  .admin-main { padding: 16px 14px 40px; }
  .page-title { font-size: 19px; margin-bottom: 14px; }
  .header-right { gap: 4px; }
  .official-link .el-link__inner > span, .logout-text { display: none; }
  .header-title { font-size: 15.5px; }
}
</style>

<style>
.menu-drawer .el-drawer__body { padding: 10px; }
.menu-drawer .el-drawer__header { margin-bottom: 4px; font-weight: 700; color: #1d2b3a; }
</style>
