<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import LoginView from './views/LoginView.vue'
import ScreenView from './views/ScreenView.vue'
import ScratchView from './views/ScratchView.vue'
import EventsView from './views/EventsView.vue'
import OverviewView from './views/OverviewView.vue'
import ParticipantsView from './views/ParticipantsView.vue'
import PrizesView from './views/PrizesView.vue'
import DrawView from './views/DrawView.vue'
import WinnersView from './views/WinnersView.vue'
import AdminLayout from './layout/AdminLayout.vue'
import { api, getToken, setToken } from './api.js'

/* 路由（hash 模式，部署子路径下不依赖服务端 rewrite）：
   #/screen/:token          大屏页（公开免登录）
   #/scratch/:token         手机刮刮卡（公开免登录）
   #/events                 抽奖活动
   #/event/:id/overview     活动概览 · 大屏/刮卡链接
   #/event/:id/participants 参与名单
   #/event/:id/prizes       奖品设置
   #/event/:id/draw         开始抽奖（摇号/转盘/刮卡）
   #/event/:id/winners      中奖记录
   管理端未登录时先过密钥登录页（服务端校验）。 */

const PAGES = ['overview', 'participants', 'prizes', 'draw', 'winners']

function parseHash() {
  const raw = window.location.hash.replace(/^#\/?/, '')
  const parts = raw.split('/').filter(Boolean)
  if (parts[0] === 'screen' && parts[1]) return { name: 'screen', token: decodeURIComponent(parts[1]) }
  if (parts[0] === 'scratch' && parts[1]) return { name: 'scratch', token: decodeURIComponent(parts[1]) }
  if (parts[0] === 'event' && parts[1]) {
    const page = PAGES.includes(parts[2]) ? parts[2] : 'overview'
    return { name: page, eventId: decodeURIComponent(parts[1]) }
  }
  return { name: 'events' }
}

const route = ref(parseHash())
const authed = ref(Boolean(getToken()))
const currentEventName = ref('')

const TITLES = {
  events: '抽奖活动',
  overview: '活动概览',
  participants: '参与名单',
  prizes: '奖品设置',
  draw: '开始抽奖',
  winners: '中奖记录',
}
const title = computed(() => TITLES[route.value.name] || '现场抽奖')
const isPublic = computed(() => ['screen', 'scratch'].includes(route.value.name))

function navigate(page, eventId = route.value.eventId) {
  let hash = '#/events'
  if (page !== 'events' && eventId) hash = `#/event/${encodeURIComponent(eventId)}/${page}`
  if (window.location.hash !== hash) window.location.hash = hash
  else route.value = parseHash()
}

function onHashChange() {
  route.value = parseHash()
  if (route.value.name === 'events') currentEventName.value = ''
  if (!isPublic.value && !authed.value) verifySession()
}

async function verifySession() {
  if (!getToken()) {
    authed.value = false
    return
  }
  try {
    await api.me()
    authed.value = true
    if (route.value.eventId && !currentEventName.value) {
      const data = await api.listEvents()
      const found = data.events.find((e) => e.id === route.value.eventId)
      if (found) currentEventName.value = found.name
    }
  } catch {
    authed.value = false
  }
}

function onLogin() {
  authed.value = true
  if (isPublic.value) navigate('events')
}

async function onLogout() {
  try { await api.logout() } catch { /* 本地照样清掉 */ }
  setToken('')
  authed.value = false
  ElMessage.success('已退出登录')
}

function onUnauthorized() {
  setToken('')
  authed.value = false
  ElMessage.warning('登录已过期，请重新输入密钥')
}

function openEvent(ev) {
  currentEventName.value = ev.name
  navigate('overview', ev.id)
}

onMounted(() => {
  const m = window.location.pathname.match(/\/(screen|scratch)\/([^/]+)\/?$/)
  if (m && !window.location.hash) {
    window.location.hash = `#/${m[1]}/${m[2]}`
    route.value = parseHash()
  }
  window.addEventListener('hashchange', onHashChange)
  if (!isPublic.value) verifySession()
})
onBeforeUnmount(() => window.removeEventListener('hashchange', onHashChange))
</script>

<template>
  <ScreenView v-if="route.name === 'screen'" :key="route.token" :token="route.token" />
  <ScratchView v-else-if="route.name === 'scratch'" :key="route.token" :token="route.token" />
  <LoginView v-else-if="!authed" @login="onLogin" />
  <AdminLayout
    v-else
    :active="route.name"
    :title="title"
    :event-id="route.eventId || ''"
    :event-name="currentEventName"
    @navigate="(page) => navigate(page)"
    @logout="onLogout"
  >
    <EventsView v-if="route.name === 'events'" @open-event="openEvent" @unauthorized="onUnauthorized" />
    <OverviewView
      v-else-if="route.name === 'overview'"
      :key="route.eventId"
      :event-id="route.eventId"
      @navigate="(page) => navigate(page)"
      @unauthorized="onUnauthorized"
      @event-updated="(ev) => (currentEventName = ev.name)"
    />
    <ParticipantsView
      v-else-if="route.name === 'participants'"
      :key="route.eventId"
      :event-id="route.eventId"
      @unauthorized="onUnauthorized"
    />
    <PrizesView
      v-else-if="route.name === 'prizes'"
      :key="route.eventId"
      :event-id="route.eventId"
      @unauthorized="onUnauthorized"
    />
    <DrawView
      v-else-if="route.name === 'draw'"
      :key="route.eventId"
      :event-id="route.eventId"
      @navigate="(page) => navigate(page)"
      @unauthorized="onUnauthorized"
    />
    <WinnersView
      v-else-if="route.name === 'winners'"
      :key="route.eventId"
      :event-id="route.eventId"
      @unauthorized="onUnauthorized"
    />
  </AdminLayout>
</template>
