<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

/* 红包雨 canvas：红包飘落旋转；clickable 时点中红包 emit('grab', {uid,x,y}) 并让它爆开消失。 */
const props = defineProps({
  active: { type: Boolean, default: false },
  density: { type: Number, default: 26 },
  clickable: { type: Boolean, default: false },
  slow: { type: Boolean, default: false },
})
const emit = defineEmits(['grab'])
const canvasRef = ref(null)
let ctx = null
let raf = 0
let packets = []
let bursts = []
let W = 0
let H = 0
let lastSpawn = 0

function resize() {
  const c = canvasRef.value
  if (!c) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  W = c.clientWidth; H = c.clientHeight
  c.width = W * dpr; c.height = H * dpr
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
}
function spawn(now) {
  const size = 44 + Math.random() * 34
  packets.push({
    uid: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    x: Math.random() * Math.max(W - size, 1),
    y: -size - Math.random() * 60,
    size,
    speed: (props.slow ? 55 : 130) + Math.random() * (props.slow ? 60 : 170),
    sway: Math.random() * Math.PI * 2,
    swaySpeed: 1 + Math.random() * 2,
    rot: (Math.random() - 0.5) * 0.7,
    rotSpeed: (Math.random() - 0.5) * 1.6,
    born: now,
  })
}
function drawPacket(p, now) {
  const w = p.size * 0.78
  const h = p.size
  const x = p.x + Math.sin(p.sway + (now - p.born) / 1000 * p.swaySpeed) * 16
  ctx.save()
  ctx.translate(x + w / 2, p.y + h / 2)
  ctx.rotate(p.rot + Math.sin((now - p.born) / 900) * 0.18)
  const grad = ctx.createLinearGradient(0, -h / 2, 0, h / 2)
  grad.addColorStop(0, '#e63b2e')
  grad.addColorStop(1, '#b81f16')
  ctx.fillStyle = grad
  ctx.shadowColor = 'rgba(120,10,5,.45)'
  ctx.shadowBlur = 12
  ctx.shadowOffsetY = 5
  ctx.beginPath()
  ctx.roundRect(-w / 2, -h / 2, w, h, 8)
  ctx.fill()
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0
  // 封口弧线
  ctx.strokeStyle = 'rgba(255,205,110,.9)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(0, -h / 2, w / 2, 0.15 * Math.PI, 0.85 * Math.PI)
  ctx.stroke()
  // 金色圆章 + 福
  ctx.fillStyle = '#f6c453'
  ctx.beginPath(); ctx.arc(0, -h * 0.08, w * 0.27, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#a3160e'
  ctx.font = `700 ${w * 0.34}px "PingFang SC","Microsoft YaHei",sans-serif`
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  ctx.fillText('福', 0, -h * 0.07)
  ctx.fillStyle = 'rgba(255,220,150,.95)'
  ctx.font = `600 ${w * 0.2}px sans-serif`
  ctx.fillText('¥', 0, h * 0.3)
  ctx.restore()
  p._x = x; p._w = w; p._h = h
}
function frame(now) {
  raf = requestAnimationFrame(frame)
  if (!ctx) return
  ctx.clearRect(0, 0, W, H)
  const target = props.active ? props.density : 0
  if (packets.length < target && now - lastSpawn > 90) { spawn(now); lastSpawn = now }
  const dt = 1 / 60
  packets = packets.filter((p) => p.y < H + p.size)
  for (const p of packets) {
    p.y += p.speed * dt
    p.rot += p.rotSpeed * dt * 0.4
    drawPacket(p, now)
  }
  bursts = bursts.filter((b) => now - b.at < 650)
  for (const b of bursts) {
    const t = (now - b.at) / 650
    ctx.save()
    ctx.globalAlpha = 1 - t
    ctx.strokeStyle = '#ffd873'
    ctx.lineWidth = 3
    ctx.beginPath(); ctx.arc(b.x, b.y, 14 + t * 52, 0, Math.PI * 2); ctx.stroke()
    ctx.fillStyle = '#ffe9a8'
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + t
      ctx.beginPath()
      ctx.arc(b.x + Math.cos(a) * (10 + t * 58), b.y + Math.sin(a) * (10 + t * 58), 3.2 * (1 - t) + 0.6, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
}
function onTap(ev) {
  if (!props.clickable || !props.active) return
  const rect = canvasRef.value.getBoundingClientRect()
  const x = ev.clientX - rect.left
  const y = ev.clientY - rect.top
  // 从最上层（最后画）往前找
  for (let i = packets.length - 1; i >= 0; i--) {
    const p = packets[i]
    if (p._x === undefined) continue
    const pad = 14
    if (x >= p._x - pad && x <= p._x + p._w + pad && y >= p.y - pad && y <= p.y + p._h + pad) {
      packets.splice(i, 1)
      bursts.push({ x, y, at: performance.now() })
      emit('grab', { uid: p.uid, x, y })
      return
    }
  }
}
watch(() => props.active, (v) => { if (!v) packets = [] })
onMounted(() => {
  ctx = canvasRef.value.getContext('2d')
  resize()
  window.addEventListener('resize', resize)
  raf = requestAnimationFrame(frame)
})
onBeforeUnmount(() => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize) })
</script>

<template>
  <canvas ref="canvasRef" class="packet-rain" @pointerdown="onTap" />
</template>

<style scoped>
.packet-rain { position: absolute; inset: 0; width: 100%; height: 100%; display: block; touch-action: manipulation; }
</style>
