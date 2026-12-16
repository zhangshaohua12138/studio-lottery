<script setup>
import { nextTick, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { InfoFilled, Lock } from '@element-plus/icons-vue'
import { api, setToken } from '../api.js'

/* 独立管理端登录页（网关控制台风）：只输密钥，服务端校验。
   前端包里没有密钥；登录成功只保存服务端签发的会话令牌。 */
const emit = defineEmits(['login'])

const key = ref('')
const error = ref('')
const shaking = ref(false)
const loading = ref(false)
const inputRef = ref(null)

onMounted(() => nextTick(() => inputRef.value?.focus()))

async function submit() {
  if (loading.value) return
  if (!key.value) {
    error.value = '请输入密钥'
    shake()
    return
  }
  loading.value = true
  try {
    const data = await api.login(key.value)
    setToken(data.token)
    error.value = ''
    ElMessage.success('登录成功')
    emit('login')
  } catch (e) {
    error.value = e.message || '登录失败，请重试'
    key.value = ''
    shake()
    nextTick(() => inputRef.value?.focus())
  } finally {
    loading.value = false
  }
}

function shake() {
  shaking.value = false
  requestAnimationFrame(() => {
    shaking.value = true
    setTimeout(() => (shaking.value = false), 450)
  })
}
</script>

<template>
  <div class="login-view">
    <!-- 左上角品牌 -->
    <div class="login-brandbar">
      <svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
        <rect x="8" y="8" width="6" height="6" fill="#1677ff" />
        <rect x="18" y="8" width="6" height="6" fill="#7db8ff" />
        <rect x="8" y="18" width="6" height="6" fill="#7db8ff" />
        <rect x="18.9" y="18.9" width="4.2" height="4.2" fill="none" stroke="#1677ff" stroke-width="1.8" />
      </svg>
      <span class="brand-name">工作室</span>
      <span class="brand-sub">GOV / ENTERPRISE</span>
    </div>

    <div class="login-layout">
      <!-- 左侧等距科技插画（原创 SVG，非参考图素材） -->
      <div class="login-art" aria-hidden="true">
        <svg viewBox="0 0 720 560" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="planeA" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#dbeafe" />
              <stop offset="1" stop-color="#eff6ff" />
            </linearGradient>
            <linearGradient id="planeB" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#bfdbfe" />
              <stop offset="1" stop-color="#dbeafe" />
            </linearGradient>
            <linearGradient id="archG" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#ffffff" />
              <stop offset="1" stop-color="#e3eefc" />
            </linearGradient>
            <linearGradient id="pathG" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stop-color="#93c5fd" />
              <stop offset="1" stop-color="#1677ff" />
            </linearGradient>
            <filter id="soft" x="-40%" y="-40%" width="180%" height="180%">
              <feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#7aa7d9" flood-opacity="0.25" />
            </filter>
          </defs>

          <!-- 背景斜面 -->
          <polygon points="0,120 330,0 470,90 120,250" fill="url(#planeA)" opacity="0.8" />
          <polygon points="430,470 720,330 720,560 560,560" fill="url(#planeA)" opacity="0.55" />
          <polygon points="0,430 210,350 330,430 90,540 0,520" fill="#eef3fa" />
          <!-- 地面条纹 -->
          <g stroke="#c3d4ea" stroke-width="2" opacity="0.7">
            <path d="M10 470 L250 380" /><path d="M10 492 L250 402" />
            <path d="M10 514 L250 424" /><path d="M30 536 L260 448" />
          </g>

          <!-- 左上浮台阵列 -->
          <g filter="url(#soft)">
            <g transform="translate(70,150)">
              <polygon points="0,26 52,0 104,26 52,52" fill="#ffffff" />
              <polygon points="0,26 52,52 52,66 0,40" fill="#c9def8" />
              <polygon points="104,26 52,52 52,66 104,40" fill="#a9cbf5" />
              <rect x="34" y="-34" width="36" height="46" rx="4" fill="#ffffff" stroke="#b9d4f6" />
              <rect x="40" y="-27" width="24" height="26" rx="2" fill="#dbeafe" />
            </g>
            <g transform="translate(200,96)" opacity="0.92">
              <polygon points="0,24 48,0 96,24 48,48" fill="#ffffff" />
              <polygon points="0,24 48,48 48,60 0,36" fill="#c9def8" />
              <polygon points="96,24 48,48 48,60 96,36" fill="#a9cbf5" />
              <rect x="31" y="-30" width="34" height="42" rx="4" fill="#ffffff" stroke="#b9d4f6" />
              <rect x="37" y="-23" width="22" height="23" rx="2" fill="#dbeafe" />
            </g>
            <g transform="translate(322,52)" opacity="0.75">
              <polygon points="0,20 42,0 84,20 42,40" fill="#ffffff" />
              <polygon points="0,20 42,40 42,50 0,30" fill="#c9def8" />
              <polygon points="84,20 42,40 42,50 84,30" fill="#a9cbf5" />
              <rect x="27" y="-25" width="30" height="36" rx="4" fill="#ffffff" stroke="#b9d4f6" />
            </g>
          </g>

          <!-- 蓝色通路 -->
          <polygon points="128,470 300,398 348,424 176,496" fill="url(#pathG)" opacity="0.85" />
          <polygon points="404,424 540,472 500,500 372,450" fill="url(#pathG)" opacity="0.8" />

          <!-- 中央圆形基座 -->
          <g filter="url(#soft)">
            <ellipse cx="360" cy="428" rx="150" ry="46" fill="#c9def8" />
            <ellipse cx="360" cy="414" rx="150" ry="46" fill="#ffffff" />
            <ellipse cx="360" cy="408" rx="116" ry="35" fill="#eaf2fd" />
            <ellipse cx="360" cy="402" rx="84" ry="25" fill="#ffffff" />
            <path d="M292 402a84 25 0 0 0 136 0" stroke="#1677ff" stroke-width="5" stroke-linecap="round" fill="none" opacity="0.75" />
          </g>

          <!-- 中央拱门/门户 -->
          <g filter="url(#soft)">
            <path d="M268 402 V238 a92 92 0 0 1 184 0 V402" stroke="url(#archG)" stroke-width="34" fill="none" />
            <path d="M268 402 V238 a92 92 0 0 1 184 0 V402" stroke="#1677ff" stroke-width="4" fill="none" opacity="0.55" transform="translate(-13,-6)" />
            <path d="M268 402 V238 a92 92 0 0 1 184 0" stroke="#d7e7fb" stroke-width="3" fill="none" transform="translate(15,4)" />
            <!-- 门内小方块 -->
            <g fill="#ffffff" stroke="#b9d4f6">
              <rect x="322" y="300" width="26" height="26" rx="4" transform="rotate(-8 335 313)" />
              <rect x="366" y="262" width="22" height="22" rx="4" transform="rotate(10 377 273)" />
              <rect x="388" y="322" width="20" height="20" rx="4" transform="rotate(-12 398 332)" />
              <rect x="300" y="348" width="18" height="18" rx="3" transform="rotate(8 309 357)" />
            </g>
            <circle cx="360" cy="330" r="7" fill="#1677ff" opacity="0.85" />
          </g>

          <!-- 漂浮小面板 -->
          <g fill="#ffffff" stroke="#c4dcf8" filter="url(#soft)">
            <rect x="492" y="170" width="44" height="34" rx="5" transform="rotate(-6 514 187)" />
            <rect x="528" y="232" width="36" height="28" rx="5" transform="rotate(7 546 246)" />
            <rect x="196" y="250" width="38" height="30" rx="5" transform="rotate(6 215 265)" />
          </g>
          <g stroke="#93c5fd" stroke-width="3" stroke-linecap="round">
            <path d="M503 184h22M503 194h14" />
            <path d="M537 244h18" />
            <path d="M205 262h20M205 271h12" />
          </g>

          <!-- 左下图表平台 -->
          <g filter="url(#soft)" transform="translate(56,452)">
            <polygon points="0,34 72,0 144,34 72,68" fill="#ffffff" />
            <polygon points="0,34 72,68 72,82 0,48" fill="#c9def8" />
            <polygon points="144,34 72,68 72,82 144,48" fill="#a9cbf5" />
            <g transform="translate(38,-6) skewY(-12)">
              <rect x="0" y="18" width="7" height="18" rx="2" fill="#93c5fd" />
              <rect x="13" y="10" width="7" height="26" rx="2" fill="#60a5fa" />
              <rect x="26" y="2" width="7" height="34" rx="2" fill="#1677ff" />
              <circle cx="52" cy="12" r="10" fill="none" stroke="#60a5fa" stroke-width="5" stroke-dasharray="40 24" transform="rotate(-40 52 12)" />
            </g>
          </g>

          <!-- 右下用户平台 -->
          <g filter="url(#soft)" transform="translate(492,462)">
            <polygon points="0,30 64,0 128,30 64,60" fill="#ffffff" />
            <polygon points="0,30 64,60 64,72 0,42" fill="#c9def8" />
            <polygon points="128,30 64,60 64,72 128,42" fill="#a9cbf5" />
            <rect x="42" y="-16" width="44" height="32" rx="5" fill="#ffffff" stroke="#b9d4f6" />
            <rect x="48" y="-10" width="32" height="5" rx="2" fill="#dbeafe" />
            <rect x="48" y="-1" width="22" height="5" rx="2" fill="#dbeafe" />
            <circle cx="64" cy="-30" r="11" fill="#dbeafe" />
            <circle cx="64" cy="-34" r="4.5" fill="#60a5fa" />
            <path d="M55 -20a9 7 0 0 1 18 0z" fill="#60a5fa" />
          </g>

          <!-- 点缀圆点 -->
          <g fill="#93c5fd">
            <circle cx="150" cy="310" r="4" opacity="0.7" />
            <circle cx="580" cy="140" r="5" opacity="0.55" />
            <circle cx="620" cy="300" r="4" opacity="0.6" />
            <circle cx="250" cy="150" r="3.5" opacity="0.6" />
          </g>
        </svg>
      </div>

      <!-- 右侧登录卡 -->
      <div class="login-card" :class="{ shake: shaking }">
        <div class="card-head">
          <span class="shield-badge" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M12 2.5 20 5.5v6c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10v-6L12 2.5Z" fill="#1677ff" />
              <path d="m8.6 12.1 2.3 2.3 4.5-4.8" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
          <h1 class="card-title">现场抽奖管理控制台</h1>
        </div>

        <div class="login-tabs" role="tablist" aria-label="登录方式">
          <span class="tab active" role="tab" aria-selected="true">密钥登录</span>
          <el-tooltip content="暂未开放" placement="top">
            <span class="tab disabled" role="tab" aria-selected="false" aria-disabled="true">证书登录</span>
          </el-tooltip>
        </div>

        <div class="notice">
          <el-icon class="notice-icon"><InfoFilled /></el-icon>
          <span>本系统为独立管理端，请输入管理员密钥后进入；密钥由服务端校验。</span>
        </div>

        <el-form class="login-form" @submit.prevent="submit">
          <label class="field-label" for="access-key">密钥</label>
          <el-form-item :error="error">
            <el-input
              id="access-key"
              ref="inputRef"
              v-model="key"
              type="password"
              show-password
              size="large"
              placeholder="请输入密钥"
              autocomplete="current-password"
              :prefix-icon="Lock"
              @keyup.enter="submit"
            />
          </el-form-item>
          <el-button
            type="primary"
            size="large"
            class="login-btn"
            :loading="loading"
            @click="submit"
          >
            登录
          </el-button>
        </el-form>

        <div class="card-foot">
          <a class="official-link" href="../" rel="noopener">返回官网</a>
          <span class="foot-note">登录状态保留 7 天</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login-view {
  position: relative;
  min-height: 100vh;
  min-height: 100dvh;
  box-sizing: border-box;
  overflow: hidden;
  background:
    linear-gradient(115deg, #eef4fc 0%, #f7faff 42%, #eef2f8 78%, #e8eef7 100%);
  font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
}
/* 背景斜切面 */
.login-view::before,
.login-view::after {
  content: "";
  position: absolute;
  pointer-events: none;
}
.login-view::before {
  inset: 0 auto auto 0;
  width: 62%;
  height: 46%;
  background: linear-gradient(120deg, rgba(191, 219, 254, 0.35), rgba(219, 234, 254, 0));
  clip-path: polygon(0 0, 100% 0, 72% 100%, 0 78%);
}
.login-view::after {
  right: 0;
  bottom: 0;
  width: 46%;
  height: 52%;
  background: linear-gradient(300deg, rgba(203, 220, 240, 0.4), rgba(226, 236, 248, 0));
  clip-path: polygon(38% 0, 100% 22%, 100% 100%, 0 100%);
}
.login-brandbar {
  position: absolute;
  top: 26px;
  left: 40px;
  z-index: 2;
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.brand-mark {
  width: 26px;
  height: 26px;
  align-self: center;
}
.brand-name {
  font-size: 19px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #1f2a3d;
}
.brand-sub {
  font-size: 9px;
  letter-spacing: 0.22em;
  color: #8fa3ba;
}
.login-layout {
  position: relative;
  z-index: 1;
  max-width: 1260px;
  min-height: 100vh;
  min-height: 100dvh;
  margin: 0 auto;
  padding: 72px 40px 40px;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) 420px;
  align-items: center;
  gap: 24px;
}
.login-art svg {
  display: block;
  width: 100%;
  height: auto;
  max-height: calc(100dvh - 130px);
}
.login-card {
  width: 100%;
  box-sizing: border-box;
  background: #fff;
  border-radius: 10px;
  padding: 34px 36px 26px;
  box-shadow: 0 24px 64px -24px rgba(45, 92, 160, 0.35), 0 4px 18px rgba(45, 92, 160, 0.08);
}
.card-head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.shield-badge {
  flex: none;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
}
.shield-badge svg {
  width: 30px;
  height: 30px;
}
.card-title {
  margin: 0;
  font-size: 21px;
  font-weight: 700;
  color: #1f2a3d;
  letter-spacing: 0.02em;
}
.login-tabs {
  display: flex;
  gap: 44px;
  margin-top: 26px;
  padding: 0 8px;
  border-bottom: 1px solid #e8edf4;
}
.tab {
  position: relative;
  padding: 0 2px 12px;
  font-size: 15px;
  color: #5b6b80;
}
.tab.active {
  color: #1677ff;
  font-weight: 600;
}
.tab.active::after {
  content: "";
  position: absolute;
  left: -6px;
  right: -6px;
  bottom: -1px;
  height: 2px;
  background: #1677ff;
  border-radius: 2px;
}
.tab.disabled {
  color: #b6c2d2;
  cursor: not-allowed;
}
.notice {
  display: flex;
  gap: 8px;
  margin-top: 20px;
  padding: 11px 13px;
  border-radius: 6px;
  background: #eef5ff;
  color: #5b7ba6;
  font-size: 12.5px;
  line-height: 1.65;
}
.notice-icon {
  flex: none;
  margin-top: 2px;
  color: #7aa7d9;
}
.login-form {
  margin-top: 22px;
}
.field-label {
  display: block;
  margin-bottom: 8px;
  font-size: 13.5px;
  color: #33445c;
}
.login-form :deep(.el-input__wrapper) {
  border-radius: 5px;
  box-shadow: 0 0 0 1px #d9e2ee inset;
  padding: 2px 14px;
}
.login-form :deep(.el-input__wrapper.is-focus) {
  box-shadow: 0 0 0 1px #1677ff inset;
}
.login-btn {
  width: 100%;
  height: 46px;
  margin-top: 8px;
  border: none;
  border-radius: 5px;
  background: #1677ff;
  font-size: 16px;
  letter-spacing: 0.35em;
  text-indent: 0.35em;
}
.login-btn:hover,
.login-btn:focus {
  background: #4096ff;
}
.card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 22px;
  font-size: 12.5px;
}
.official-link {
  color: #5b6b80;
  text-decoration: none;
}
.official-link:hover {
  color: #1677ff;
}
.foot-note {
  color: #a9b8ca;
}
.shake {
  animation: login-shake 0.45s ease;
}
@keyframes login-shake {
  0%, 100% { transform: translateX(0); }
  20% { transform: translateX(-9px); }
  40% { transform: translateX(8px); }
  60% { transform: translateX(-5px); }
  80% { transform: translateX(4px); }
}
@media (max-width: 900px) {
  .login-brandbar {
    top: 18px;
    left: 20px;
  }
  .login-layout {
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 0;
    padding: 64px 18px 28px;
  }
  .login-art {
    max-width: 520px;
    width: 100%;
    margin: 0 auto -8px;
  }
  .login-art svg {
    max-height: 230px;
  }
  .login-card {
    max-width: 440px;
    margin: 0 auto;
    padding: 28px 24px 22px;
  }
  .card-title {
    font-size: 19px;
  }
  .login-tabs {
    gap: 34px;
  }
}
</style>
