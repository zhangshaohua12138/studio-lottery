<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/* 幸运大转盘 Canvas：扇区角度按奖品权重（默认=数量）分配；
   结果由服务端判定，spinTo(prizeId) 只负责动画转到对应扇区停下。 */
const props = defineProps({
  prizes: { type: Array, default: () => [] }, // 已过滤为可抽扇区
  size: { type: Number, default: 420 },
  dark: { type: Boolean, default: false },
})

const COLORS = ['#e63946', '#f4a261', '#2a9d8f', '#4361ee', '#e7548c', '#f2c14e', '#7b5ea7', '#00a6a6', '#ef476f', '#118ab2', '#06d6a0', '#ff8fa3']
const canvasRef = ref(null)
const rotation = ref(0) // 当前角度（弧度，累计）
const spinning = ref(false)
let raf = null

const sectors = computed(() => {
  const list = props.prizes.filter((p) => (p.weight || 0) > 0)
  const total = list.reduce((s, p) => s + p.weight, 0) || 1
  let start = -Math.PI / 2
  return list.map((p, i) => {
    const sweep = (p.weight / total) * Math.PI * 2
    const s = { ...p, start, sweep, mid: start + sweep / 2, color: COLORS[i % COLORS.length] }
    start += sweep
    return s
  })
})

function draw() {
  const canvas = canvasRef.value
  if (!canvas) return
  const dpr = window.devicePixelRatio || 1
  const size = props.size
  if (canvas.width !== size * dpr) {
    canvas.width = size * dpr
    canvas.height = size * dpr
  }
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, size, size)
  const cx = size / 2
  const cy = size / 2
  const r = size / 2 - 14
  // 外圈
  ctx.beginPath()
  ctx.arc(cx, cy, r + 8, 0, Math.PI * 2)
  ctx.fillStyle = props.dark ? '#ffd166' : '#e63946'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(cx, cy, r + 2, 0, Math.PI * 2)
  ctx.fillStyle = '#fff7e6'
  ctx.fill()
  // 灯泡点
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + rotation.value * 0.15
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * (r + 5), cy + Math.sin(a) * (r + 5), 3, 0, Math.PI * 2)
    ctx.fillStyle = i % 2 ? '#fff3b0' : '#ffffff'
    ctx.fill()
  }
  if (!sectors.value.length) {
    ctx.fillStyle = '#999'
    ctx.font = '16px "PingFang SC","Microsoft YaHei",sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('暂无奖品扇区', cx, cy)
    return
  }
  for (const s of sectors.value) {
    const a0 = s.start + rotation.value
    const a1 = a0 + s.sweep
    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.arc(cx, cy, r, a0, a1)
    ctx.closePath()
    ctx.fillStyle = s.color
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,.85)'
    ctx.lineWidth = 2
    ctx.stroke()
    // 扇区文字（沿半径方向）
    const mid = s.mid + rotation.value
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(mid)
    ctx.textAlign = 'right'
    ctx.fillStyle = '#fff'
    const label = s.level ? `${s.level} ${s.name}` : s.name
    const fontSize = Math.max(11, Math.min(17, size / 26))
    ctx.font = `bold ${fontSize}px "PingFang SC","Microsoft YaHei",sans-serif`
    ctx.shadowColor = 'rgba(0,0,0,.35)'
    ctx.shadowBlur = 3
    const maxChars = s.sweep < 0.35 ? 4 : 9
    ctx.fillText(label.length > maxChars ? `${label.slice(0, maxChars)}…` : label, r - 14, fontSize / 3)
    ctx.restore()
  }
  // 中心圆
  ctx.beginPath()
  ctx.arc(cx, cy, size * 0.11, 0, Math.PI * 2)
  ctx.fillStyle = '#fff7e6'
  ctx.fill()
  ctx.strokeStyle = '#e63946'
  ctx.lineWidth = 3
  ctx.stroke()
  ctx.fillStyle = '#c1121f'
  ctx.font = `bold ${Math.max(14, size / 24)}px "PingFang SC","Microsoft YaHei",sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(spinning.value ? '…' : '抽奖', cx, cy)
  // 顶部指针
  ctx.beginPath()
  ctx.moveTo(cx - 14, 2)
  ctx.lineTo(cx + 14, 2)
  ctx.lineTo(cx, 34)
  ctx.closePath()
  ctx.fillStyle = '#c1121f'
  ctx.fill()
  ctx.strokeStyle = '#ffd166'
  ctx.lineWidth = 2
  ctx.stroke()
}

/** 动画转到指定奖品扇区（指针在顶部 -90°），返回 Promise，停稳后 resolve */
function spinTo(prizeId, duration = 5200) {
  const target = sectors.value.find((s) => s.id === prizeId)
  if (!target) return Promise.resolve(false)
  // 目标：mid + rotation ≡ -PI/2 (mod 2PI)，且至少多转 5 圈
  const twoPi = Math.PI * 2
  const current = rotation.value
  // 扇区内随机落点（避开边缘 15%），看起来更自然
  const jitter = (Math.random() - 0.5) * target.sweep * 0.7
  let dest = -Math.PI / 2 - target.mid + jitter
  while (dest < current + twoPi * 5) dest += twoPi
  const from = current
  const startAt = performance.now()
  spinning.value = true
  return new Promise((resolve) => {
    const tick = (now) => {
      const t = Math.min(1, (now - startAt) / duration)
      const ease = 1 - Math.pow(1 - t, 4) // easeOutQuart
      rotation.value = from + (dest - from) * ease
      draw()
      if (t < 1) {
        raf = requestAnimationFrame(tick)
      } else {
        spinning.value = false
        draw()
        resolve(true)
      }
    }
    raf = requestAnimationFrame(tick)
  })
}

onMounted(draw)
onBeforeUnmount(() => { if (raf) cancelAnimationFrame(raf) })
watch(() => [props.prizes, props.size, props.dark], draw, { deep: true })

defineExpose({ spinTo, spinning })
</script>

<template>
  <canvas
    ref="canvasRef"
    class="wheel-canvas"
    :style="{ width: `${size}px`, height: `${size}px`, maxWidth: '100%' }"
  />
</template>

<style scoped>
.wheel-canvas { display: block; margin: 0 auto; }
</style>
