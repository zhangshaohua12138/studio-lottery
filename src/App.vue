<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import LoginView from './views/LoginView.vue'
import ScreenView from './views/ScreenView.vue'
import ScratchView from './views/ScratchView.vue'
import JoinView from './views/JoinView.vue'
import HongbaoPlayerView from './views/HongbaoPlayerView.vue'
import EventsView from './views/EventsView.vue'
import OverviewView from './views/OverviewView.vue'
import ParticipantsView from './views/ParticipantsView.vue'
import PrizesView from './views/PrizesView.vue'
import DrawView from './views/DrawView.vue'
import WinnersView from './views/WinnersView.vue'
import AdminLayout from './layout/AdminLayout.vue'
import { EVENT_TYPES, TYPE_LABEL, api, getToken, setToken } from './api.js'

/* 路由（hash 模式，部署子路径下不依赖服务端 rewrite）：
   #/screen/:token          大屏页（公开免登录）
   #/scratch/:token         手机刮刮乐（公开免登录）
   #/join/:token            手机扫码加入名单（公开免登录，摇号入池/转盘参与）
   #/hongbao/:token         手机红包雨抢包（公开免登录）
   #/events                 抽奖活动（全部）
   #/events/:type           按类型：scratch 刮刮乐 / wheel 大转盘 / hongbao 红包雨 / roll 滚动抽奖
   #/event/:id/overview     活动概览 · 大屏/手机链接
   #/event/:id/participants 参与名单
   #/event/:id/prizes       奖品设置（红包雨为红包设置）
   #/event/:id/draw         开始抽奖（玩法由活动类型决定，红包雨为控制台）
   #/event/:id/winners      中奖记录
   管理端未登录时先过密钥登录页（服务端校验）。 */

const PAGES = ['overview', 'participants', 'prizes', 'draw', 'winners']

function parseHash() {
  const raw = window.location.hash.replace(/^#\/?/, '')
  const parts = raw.split('/').filter(Boolean)
  if (parts[0] === 'screen' && parts[1]) return { name: 'screen', token: decodeURIComponent(parts[1]) }
  if (parts[0] === 'scratch' && parts[1]) return { name: 'scratch', token: decodeURIComponent(parts[1]) }
  if (parts[0] === 'join' && parts[1]) return { name: 'join', token: decodeURIComponent(parts[1]) }
  if (parts[0] === 'hongbao' && parts[1]) return { name: 'hongbao', token: decodeURIComponent(parts[1]) }
  if (parts[0] === 'event' && parts[1]) {
    const page = PAGES.includes(parts[2]) ? parts[2] : 'overview'
    return { name: page, eventId: decodeURIComponent(parts[1]) }
  }
  if (parts[0] === 'events' && EVENT_TYPES.includes(parts[1])) {
    return { name: 'events', typeFilter: parts[1] }
  }
  return { name: 'events', typeFilter: '' }
}

const route = ref(parseHash())
const authed = ref(Boolean(getToken()))
const currentEventName = ref('')
const currentEventType = ref('')

const TITLES = {
  overview: '活动概览',
  participants: '参与名单',
  prizes: '奖品设置',
  draw: '开始抽奖',
  winners: '中奖记录',
}
const title = computed(() => {
  if (route.value.name === 'events') {
    return route.value.typeFilter
      ? `${TYPE_LABEL[route.value.typeFilter]}活动`
      : '抽奖活动'
  }
  if (currentEventType.value === 'hongbao') {
    if (route.value.name === 'prizes') return '红包设置'
    if (route.value.name === 'draw') return '开始红包雨'
  }
  return TITLES[route.value.name] || '现场抽奖'
})
const isPublic = computed(() => ['screen', 'scratch', 'join', 'hongbao'].includes(route.value.name))
const menuActive = computed(() =>
  route.value.name === 'events'
    ? (route.value.typeFilter ? `type:${route.value.typeFilter}` : 'events')
    : route.value.name)

function navigate(page, eventId = route.value.eventId) {
  let hash = '#/events'
  if (page.startsWith('type:')) hash = `#/events/${page.slice(5)}`
  else if (page !== 'events' && eventId) hash = `#/event/${encodeURIComponent(eventId)}/${page}`
  if (window.location.hash !== hash) window.location.hash = hash
  else route.value = parseHash()
}

function onHashChange() {
  route.value = parseHash()
  if (route.value.name === 'events') {
    currentEventName.value = ''
    currentEventType.value = ''
  } else if (route.value.eventId && authed.value && !currentEventType.value) {
    verifySession()
  }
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
    if (route.value.eventId && (!currentEventName.value || !currentEventType.value)) {
      const data = await api.listEvents()
      const found = data.events.find((e) => e.id === route.value.eventId)
      if (found) {
        currentEventName.value = found.name
        currentEventType.value = found.type
      }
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
  currentEventType.value = ev.type || ''
  navigate('overview', ev.id)
}
function onEventUpdated(ev) {
  if (!ev) return
  currentEventName.value = ev.name
  if (ev.type) currentEventType.value = ev.type
}

onMounted(() => {
  const m = window.location.pathname.match(/\/(screen|scratch|join|hongbao)\/([^/]+)\/?$/)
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
  <JoinView v-else-if="route.name === 'join'" :key="route.token" :token="route.token" />
  <HongbaoPlayerView v-else-if="route.name === 'hongbao'" :key="route.token" :token="route.token" />
  <LoginView v-else-if="!authed" @login="onLogin" />
  <AdminLayout
    v-else
    :active="menuActive"
    :title="title"
    :event-id="route.eventId || ''"
    :event-name="currentEventName"
    :event-type="currentEventType"
    @navigate="(page) => navigate(page)"
    @logout="onLogout"
  >
    <EventsView
      v-if="route.name === 'events'"
      :type-filter="route.typeFilter || ''"
      @open-event="openEvent"
      @unauthorized="onUnauthorized"
    />
    <OverviewView
      v-else-if="route.name === 'overview'"
      :key="route.eventId"
      :event-id="route.eventId"
      @navigate="(page) => navigate(page)"
      @unauthorized="onUnauthorized"
      @event-updated="onEventUpdated"
    />
    <ParticipantsView
      v-else-if="route.name === 'participants'"
      :key="route.eventId"
      :event-id="route.eventId"
      @unauthorized="onUnauthorized"
      @event-updated="onEventUpdated"
    />
    <PrizesView
      v-else-if="route.name === 'prizes'"
      :key="route.eventId"
      :event-id="route.eventId"
      @unauthorized="onUnauthorized"
      @event-updated="onEventUpdated"
    />
    <DrawView
      v-else-if="route.name === 'draw'"
      :key="route.eventId"
      :event-id="route.eventId"
      @navigate="(page) => navigate(page)"
      @unauthorized="onUnauthorized"
      @event-updated="onEventUpdated"
    />
    <WinnersView
      v-else-if="route.name === 'winners'"
      :key="route.eventId"
      :event-id="route.eventId"
      @unauthorized="onUnauthorized"
      @event-updated="onEventUpdated"
    />
  </AdminLayout>
</template>
