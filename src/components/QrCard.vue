<script setup>
import { onMounted, ref, watch } from 'vue'
import QRCode from 'qrcode'
import { ElMessage } from 'element-plus'
import { CopyDocument, Download, Printer } from '@element-plus/icons-vue'

/* 二维码：前端用 qrcode 库生成，可下载 PNG、可打印大屏版。 */
const props = defineProps({
  url: { type: String, required: true },
  title: { type: String, default: '' },
  subtitle: { type: String, default: '' },
})

const dataUrl = ref('')
const generating = ref(false)

async function generate() {
  generating.value = true
  try {
    dataUrl.value = await QRCode.toDataURL(props.url, {
      width: 1024,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#16324f', light: '#ffffff' },
    })
  } catch {
    ElMessage.error('二维码生成失败')
  } finally {
    generating.value = false
  }
}
onMounted(generate)
watch(() => props.url, generate)

async function copyLink() {
  try {
    await navigator.clipboard.writeText(props.url)
    ElMessage.success('链接已复制')
  } catch {
    ElMessage.warning('复制失败，请长按/选中链接手动复制')
  }
}

function downloadPng() {
  if (!dataUrl.value) return
  const a = document.createElement('a')
  a.href = dataUrl.value
  a.download = `${(props.title || '二维码').replace(/[\\/:*?"<>|]/g, '_')}-二维码.png`
  document.body.appendChild(a)
  a.click()
  a.remove()
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

/** 大屏/海报打印版：新窗口整页大字 + 大二维码，自动调起打印。 */
function printBig() {
  if (!dataUrl.value) return
  const win = window.open('', '_blank')
  if (!win) {
    ElMessage.warning('浏览器拦截了新窗口，请允许弹窗后再点「打印大屏版」，或先下载 PNG')
    return
  }
  const title = escapeHtml(props.title || '现场抽奖')
  const subtitle = escapeHtml(props.subtitle || '请用手机扫码参与')
  win.document.write(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>${title} · 二维码</title>
<style>
  *{box-sizing:border-box} body{margin:0;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;
  background:linear-gradient(165deg,#eaf3ff,#f4f9ff 48%,#e9f2ff);min-height:100vh;display:grid;place-items:center;padding:32px}
  .card{background:#fff;border-radius:28px;box-shadow:0 24px 60px -24px rgba(47,123,255,.35);
  padding:44px 52px;text-align:center;max-width:760px;width:100%}
  .kicker{color:#2f7bff;font-weight:700;letter-spacing:.35em;font-size:15px}
  h1{margin:14px 0 8px;font-size:42px;color:#1d2b3a;line-height:1.25}
  p{margin:0 0 26px;color:#7d90a6;font-size:18px}
  img{width:min(62vw,460px);height:auto}
  .url{margin-top:22px;color:#8fa3ba;font-size:13px;word-break:break-all}
  @media print{body{background:#fff;padding:0}.card{box-shadow:none}}
</style></head><body><div class="card">
<div class="kicker">扫 码 参 与</div><h1>${title}</h1><p>${subtitle}</p>
<img src="${dataUrl.value}" alt="二维码">
<div class="url">${escapeHtml(props.url)}</div>
</div><script>window.onload=function(){setTimeout(function(){window.print()},250)}<\/script>
</body></html>`)
  win.document.close()
}
</script>

<template>
  <div class="qr-card">
    <div class="qr-frame" v-loading="generating">
      <img v-if="dataUrl" :src="dataUrl" alt="二维码" />
    </div>
    <p class="qr-tip">手机扫码即可打开，无需安装应用</p>
    <div class="qr-link">
      <el-input :model-value="url" readonly size="small" />
      <el-button size="small" :icon="CopyDocument" @click="copyLink">复制链接</el-button>
    </div>
    <div class="qr-actions">
      <el-button type="primary" :icon="Download" @click="downloadPng">下载二维码 PNG</el-button>
      <el-button :icon="Printer" @click="printBig">打印大屏版</el-button>
    </div>
  </div>
</template>

<style scoped>
.qr-card { text-align: center; }
.qr-frame {
  width: 264px;
  max-width: 100%;
  aspect-ratio: 1;
  height: auto;
  margin: 0 auto;
  padding: 12px;
  background: #fff;
  border: 1px solid #e3edfb;
  border-radius: 18px;
  box-shadow: 0 10px 30px -12px rgba(47, 123, 255, 0.22);
}
.qr-frame img { width: 100%; height: 100%; display: block; }
.qr-tip { margin: 14px 0 12px; font-size: 13px; color: #7d90a6; }
.qr-link { display: flex; gap: 8px; max-width: 520px; margin: 0 auto; }
.qr-link .el-button { flex: none; white-space: nowrap; }
.qr-actions { margin-top: 14px; display: flex; gap: 10px; justify-content: center; flex-wrap: nowrap; }
.qr-actions .el-button { flex: none; white-space: nowrap; }
@media (max-width: 480px) { .qr-actions { flex-wrap: wrap; } }
</style>
