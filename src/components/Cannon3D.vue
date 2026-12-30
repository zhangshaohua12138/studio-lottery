<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

/* 礼花炮 3D 程序化模型：枪口朝左的卡通礼花枪，机身右部为真圆柱转轮滚筒。
   全部用几何体 + 材质搭建，不加载任何外部模型；WebGL 初始化失败时通知父组件回退 SVG。 */
const props = defineProps({
  phase: { type: String, default: 'idle' },
  names: { type: Array, default: () => [] },
  prizeName: { type: String, default: '幸运奖' },
  targetName: { type: String, default: '' },
  locked: { type: Boolean, default: false },
})
const emit = defineEmits(['fallback'])

const host = ref(null)
const TONES = ['#ff6fa9', '#ffc233', '#2bcbb7', '#ff9430']
const ROLL_MS = 3700

let renderer = null
let scene = null
let camera = null
let pmrem = null
let envTex = null
let ro = null
let raf = 0
let startT = 0
let lastT = 0
let drumAngle = 0
let activeNames = []
let gearAngle = 0
let needleAngle = 0
let spin = null
let settleAt = -1
let frameNo = 0
let burstAt = -1
let inhaleAt = -1
let disposed = false

const refs = {}

function mat(color, metalness = 0.15, roughness = 0.42, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra })
}

function makeCanvasTexture(w, h, draw) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  draw(ctx, w, h)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.lineTo(x + w - rr, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr)
  ctx.lineTo(x + w, y + h - rr)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h)
  ctx.lineTo(x + rr, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr)
  ctx.lineTo(x, y + rr)
  ctx.quadraticCurveTo(x, y, x + rr, y)
  ctx.closePath()
}

function cleanNames(list) {
  const arr = (list || []).map((n) => String(n || '').trim()).filter(Boolean)
  const uniq = []
  arr.forEach((n) => { if (!uniq.includes(n)) uniq.push(n) })
  return uniq.length ? uniq.slice(0, 16) : ['待开炮', '幸运星', 'LUCKY']
}

/* ---------- 转轮滚筒纹理：环向 u、轴向 v，胶囊与姓名（横向读） ---------- */
function ensureDrumHas(name) {
  if (!name || activeNames.includes(name)) return
  activeNames = [...activeNames.slice(0, Math.max(1, activeNames.length - 1)), name]
  if (refs.drum) {
    const tex = paintDrumTexture(activeNames)
    if (refs.drum.material.map) refs.drum.material.map.dispose()
    refs.drum.material.map = tex
    refs.drum.material.needsUpdate = true
  }
}

function paintDrumTexture(names) {
  const N = names.length
  const W0 = Math.max(1024, N * 72)
  return makeCanvasTexture(W0, 512, (ctx, W, H) => {
    const bg = ctx.createLinearGradient(0, 0, 0, H)
    bg.addColorStop(0, '#2b303b')
    bg.addColorStop(0.5, '#3a4150')
    bg.addColorStop(1, '#242933')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)
    const cell = W / N
    for (let i = 0; i < N; i++) {
      const cx = (i + 0.5) * cell
      const name = names[i]
      const tone = TONES[i % TONES.length]
      const capW = cell * 0.7
      const capH = H * 0.62
      const x0 = cx - capW / 2
      const y0 = (H - capH) / 2
      const grad = ctx.createLinearGradient(x0, 0, x0 + capW, 0)
      grad.addColorStop(0, '#ffffff')
      grad.addColorStop(0.12, tone)
      grad.addColorStop(0.62, tone)
      grad.addColorStop(1, 'rgba(255,255,255,0.82)')
      ctx.save()
      roundRect(ctx, x0, y0, capW, capH, capW * 0.42)
      ctx.fillStyle = grad
      ctx.fill()
      ctx.lineWidth = 7
      ctx.strokeStyle = 'rgba(255,255,255,0.92)'
      ctx.stroke()
      ctx.restore()
      const fs = Math.max(20, Math.min(capW * 0.42, (capH * 0.72) / Math.max(2, name.length) * 1.55))
      ctx.save()
      ctx.translate(cx, H / 2)
      ctx.rotate(Math.PI / 2)
      ctx.font = `900 ${fs}px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#171a20'
      ctx.fillText(name, 0, 1)
      ctx.restore()
    }
    // 分隔细线 + 两端胶片齿孔
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.lineWidth = 3
    for (let i = 0; i <= N; i++) {
      const x = i * cell
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, H)
      ctx.stroke()
    }
    ctx.fillStyle = 'rgba(238,243,248,0.78)'
    for (let i = 0; i < N * 4; i++) {
      const x = (i + 0.5) * (W / (N * 4))
      roundRect(ctx, x - 9, 10, 18, 22, 5)
      ctx.fill()
      roundRect(ctx, x - 9, H - 32, 18, 22, 5)
      ctx.fill()
    }
  })
}

function slotAngle(idx, count) {
  return ((idx + 0.5) / Math.max(1, count)) * Math.PI * 2
}

function rebuildDrum(names) {
  activeNames = cleanNames(names)
  const tex = paintDrumTexture(activeNames)
  if (refs.drum) {
    if (refs.drum.material.map) refs.drum.material.map.dispose()
    refs.drum.material.map = tex
    refs.drum.material.needsUpdate = true
  }
  const hold = props.locked || props.phase === 'roll' || props.phase === 'burst' || props.phase === 'reveal'
  if (!hold && refs.drumGroup) {
    drumAngle = slotAngle(0, activeNames.length)
    refs.drumGroup.rotation.x = drumAngle
  }
  if (host.value && !hold) {
    host.value.dataset.frontName = activeNames[0]
  }
}

function paintPrizeStrip(text) {
  return makeCanvasTexture(768, 112, (ctx, W, H) => {
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = '#5b6673'
    ctx.font = '800 54px "Microsoft YaHei", "PingFang SC", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    let label = String(text || '幸运奖')
    if (label.length > 8) label = label.slice(0, 7) + '…'
    ctx.fillText(label, W / 2, H / 2 + 2)
  })
}

function gearGeometry(outer, inner, teeth, depth, holeR) {
  const shape = new THREE.Shape()
  const steps = teeth * 8
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    const r = (i % 8) < 4 ? inner : outer
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) shape.moveTo(x, y)
    else shape.lineTo(x, y)
  }
  shape.closePath()
  if (holeR > 0) {
    const hole = new THREE.Path()
    hole.absarc(0, 0, holeR, 0, Math.PI * 2, true)
    shape.holes.push(hole)
  }
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 2,
    curveSegments: 10,
  })
  geo.translate(0, 0, -depth / 2)
  return geo
}

function buildScene() {
  const canvas = host.value
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' })
  renderer.setClearColor(0x000000, 0)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.02

  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(26, 1200 / 860, 0.1, 80)
  camera.position.set(-5.6, 1.9, 15.6)
  camera.lookAt(0.05, -0.35, 0.2)

  pmrem = new THREE.PMREMGenerator(renderer)
  envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environment = envTex
  scene.environmentIntensity = 0.68

  const hemi = new THREE.HemisphereLight(0xffffff, 0xa8e2d8, 0.85)
  scene.add(hemi)
  const key = new THREE.DirectionalLight(0xffffff, 2.0)
  key.position.set(-4.5, 7.5, 9)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.camera.left = -9
  key.shadow.camera.right = 9
  key.shadow.camera.top = 8
  key.shadow.camera.bottom = -8
  key.shadow.camera.near = 1
  key.shadow.camera.far = 32
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.025
  scene.add(key)
  const fill = new THREE.DirectionalLight(0xffe6f0, 0.75)
  fill.position.set(7, 2.4, 6)
  scene.add(fill)
  const rim = new THREE.DirectionalLight(0xc4f7ef, 0.7)
  rim.position.set(3, 5.5, -8)
  scene.add(rim)

  const M = {
    metal: mat(0xdde4ec, 0.55, 0.32),
    metalDeep: mat(0xaeb9c6, 0.62, 0.3),
    pink: mat(0xffb8d3, 0.1, 0.46),
    pinkLight: mat(0xffd8e9, 0.08, 0.5),
    rose: mat(0xff4d8f, 0.12, 0.36),
    orange: mat(0xff9418, 0.12, 0.38),
    yellow: mat(0xffc126, 0.1, 0.42),
    teal: mat(0x1fc2ac, 0.12, 0.4),
    dark: mat(0x2b303a, 0.35, 0.52),
    white: mat(0xffffff, 0.04, 0.42),
    line: mat(0x5a6573, 0.3, 0.5),
    slat: mat(0x8f99a6, 0.4, 0.45),
  }

  const gun = new THREE.Group()
  scene.add(gun)
  refs.gun = gun

  const add = (mesh, x = 0, y = 0, z = 0, parent = gun) => {
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
  const rbox = (w, h, d, r, m, seg = 4) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, r), m)
  const discX = (radius, len, seg = 48) => {
    const g = new THREE.CylinderGeometry(radius, radius, len, seg)
    g.rotateZ(Math.PI / 2)
    return g
  }

  /* ---------- 枪管（横置圆筒，炮口朝左） ---------- */
  add(new THREE.Mesh(discX(0.78, 2.75, 56), M.metal), -3.32, 0.45, 0)
  add(new THREE.Mesh(discX(0.86, 0.16, 56), M.metalDeep), -3.9, 0.45, 0)
  add(new THREE.Mesh(discX(0.87, 0.18, 56), M.rose), -2.34, 0.45, 0)
  // 管身散热孔环
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.2), M.dark)
    slot.position.set(-3.2, 0.45 + Math.cos(a) * 0.76, Math.sin(a) * 0.76)
    slot.rotation.x = a
    gun.add(slot)
  }
  // 炮口：玫粉加粗口环 + 橙色唇环 + 深色内腔
  const muzzle = new THREE.Group()
  muzzle.position.set(-4.62, 0.45, 0)
  gun.add(muzzle)
  refs.muzzle = muzzle
  const sleeveGeo = new THREE.CylinderGeometry(1.0, 1.0, 0.46, 56, 1, true)
  sleeveGeo.rotateZ(Math.PI / 2)
  add(new THREE.Mesh(sleeveGeo, mat(0xff4d8f, 0.12, 0.36, { side: THREE.DoubleSide })), 0, 0, 0, muzzle)
  const ringFace = new THREE.Mesh(new THREE.RingGeometry(0.66, 1.0, 56), mat(0xff5f9d, 0.12, 0.4, { side: THREE.DoubleSide }))
  ringFace.rotation.y = -Math.PI / 2
  add(ringFace, -0.24, 0, 0, muzzle)
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.98, 0.1, 16, 56), M.orange)
  lip.rotation.y = Math.PI / 2
  add(lip, -0.24, 0, 0, muzzle)
  const cavityMat = mat(0x232833, 0.35, 0.6, { side: THREE.BackSide })
  const cavity = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 1.05, 40, 1, true), cavityMat)
  cavity.geometry.rotateZ(Math.PI / 2)
  add(cavity, 0.25, 0, 0, muzzle)
  const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.05, 12, 48), M.dark)
  innerRing.rotation.y = Math.PI / 2
  add(innerRing, -0.24, 0, 0, muzzle)
  const backDisc = new THREE.Mesh(new THREE.CircleGeometry(0.68, 40), mat(0x2b303a, 0.2, 0.6))
  backDisc.rotation.y = -Math.PI / 2
  add(backDisc, 0.72, 0, 0, muzzle)
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffa8d0, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false })
  const glowDisc = new THREE.Mesh(new THREE.CircleGeometry(0.62, 40), glowMat)
  glowDisc.rotation.y = -Math.PI / 2
  add(glowDisc, 0.62, 0, 0, muzzle)
  refs.glowMat = glowMat
  refs.glowDisc = glowDisc

  /* ---------- 主机身 + 下腹 ---------- */
  add(rbox(6.3, 4.3, 1.5, 0.42, M.metal, 5), 0.9, 0.4, 0)
  add(rbox(3.75, 1.35, 1.34, 0.34, M.metal, 4), 0.92, -1.95, 0)
  // 机身顶部高光条
  add(rbox(5.3, 0.1, 0.34, 0.05, M.white, 2), 0.9, 2.52, 0.4)

  /* ---------- 左侧浅粉面板（略凸出机身） ---------- */
  add(rbox(3.35, 3.3, 0.2, 0.16, M.pink, 4), -0.3, 0.55, 0.84)

  // 点阵区
  add(rbox(1.26, 0.96, 0.1, 0.1, M.pinkLight, 3), -1.4, -0.32, 0.95)
  const dotsTex = makeCanvasTexture(320, 236, (ctx, W, H) => {
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = '#e05a8a'
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 9; c++) {
        ctx.beginPath()
        ctx.arc(24 + c * 34, 28 + r * 45, 7, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  })
  const dots = new THREE.Mesh(new THREE.PlaneGeometry(1.14, 0.84), new THREE.MeshBasicMaterial({ map: dotsTex, transparent: true }))
  add(dots, -1.4, -0.32, 1.01)
  refs.dotsTex = dotsTex

  // 仪表
  const gaugeBase = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.1, 40), M.white)
  gaugeBase.geometry.rotateX(Math.PI / 2)
  add(gaugeBase, -0.78, 1.42, 0.95)
  const gaugeRim = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.05, 12, 40), M.metalDeep)
  add(gaugeRim, -0.78, 1.42, 1.01)
  const gaugeTex = makeCanvasTexture(256, 256, (ctx, W, H) => {
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(W / 2, H / 2, 118, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#e2e7ed'
    ctx.lineWidth = 6
    ctx.beginPath()
    ctx.arc(W / 2, H / 2, 92, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = '#8b95a1'
    ctx.lineWidth = 8
    ctx.lineCap = 'round'
    for (let i = 0; i < 9; i++) {
      const a = Math.PI * 0.8 + (i / 8) * Math.PI * 1.4
      const r1 = 100
      const r2 = 118
      ctx.beginPath()
      ctx.moveTo(W / 2 + Math.cos(a) * r1, H / 2 + Math.sin(a) * r1)
      ctx.lineTo(W / 2 + Math.cos(a) * r2, H / 2 + Math.sin(a) * r2)
      ctx.stroke()
    }
  })
  const gaugeFace = new THREE.Mesh(new THREE.CircleGeometry(0.33, 40), new THREE.MeshBasicMaterial({ map: gaugeTex, transparent: true }))
  add(gaugeFace, -0.78, 1.42, 1.015)
  const needle = new THREE.Group()
  needle.position.set(-0.78, 1.42, 1.03)
  const needleMesh = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.3, 0.03), mat(0x333b46, 0.2, 0.4))
  needleMesh.position.y = 0.1
  needle.add(needleMesh)
  const needleHub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 20), mat(0x333b46, 0.2, 0.4))
  needleHub.rotation.x = Math.PI / 2
  needle.add(needleHub)
  gun.add(needle)
  refs.needle = needle
  refs.gaugeTex = gaugeTex

  // 立体齿轮：青绿大齿轮 + 黄色小齿轮（真转动）
  const gearBig = new THREE.Group()
  gearBig.position.set(0.62, 1.5, 0.97)
  const gearBigMesh = new THREE.Mesh(gearGeometry(0.44, 0.33, 10, 0.14, 0.11), M.teal)
  gearBigMesh.castShadow = true
  gearBig.add(gearBigMesh)
  const gearBigHub = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.18, 24), M.pinkLight)
  gearBigHub.rotation.x = Math.PI / 2
  gearBigHub.position.z = 0.02
  gearBig.add(gearBigHub)
  gun.add(gearBig)
  refs.gearBig = gearBig

  const gearSmall = new THREE.Group()
  gearSmall.position.set(1.16, 1.2, 0.97)
  const gearSmallMesh = new THREE.Mesh(gearGeometry(0.28, 0.19, 8, 0.13, 0.07), M.yellow)
  gearSmallMesh.castShadow = true
  gearSmall.add(gearSmallMesh)
  const gearSmallHub = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.17, 20), M.orange)
  gearSmallHub.rotation.x = Math.PI / 2
  gearSmallHub.position.z = 0.02
  gearSmall.add(gearSmallHub)
  gun.add(gearSmall)
  refs.gearSmall = gearSmall

  // 橙黄散热竖条
  for (let i = 0; i < 7; i++) {
    add(rbox(0.075, 0.62, 0.09, 0.035, M.orange, 2), 0.02 + i * 0.115, 0.48, 0.95)
  }
  // 右侧玫粉竖条 + 橙条
  add(rbox(0.16, 0.95, 0.1, 0.08, M.orange, 2), 0.98, -0.28, 0.95)
  add(rbox(0.14, 0.62, 0.09, 0.07, M.rose, 2), 0.75, -0.42, 0.95)

  // 下沿白条：当前奖项名
  add(rbox(3.02, 0.44, 0.12, 0.15, M.white, 3), -0.3, -0.92, 0.96)
  let prizeTex = paintPrizeStrip(props.prizeName)
  const prizePlane = new THREE.Mesh(new THREE.PlaneGeometry(2.85, 0.38), new THREE.MeshBasicMaterial({ map: prizeTex, transparent: true }))
  add(prizePlane, -0.3, -0.92, 1.03)
  refs.prizePlane = prizePlane

  /* ---------- 转轮：真圆柱滚筒（轴线横置）+ 玫粉端盖 + 橙色小钮 ---------- */
  const drumGroup = new THREE.Group()
  drumGroup.position.set(2.78, 0.62, 1.0)
  gun.add(drumGroup)
  refs.drumGroup = drumGroup
  const drumGeo = new THREE.CylinderGeometry(1.16, 1.16, 1.85, 72, 1, false)
  drumGeo.rotateZ(Math.PI / 2)
  const drumMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.08, roughness: 0.52 })
  const drum = new THREE.Mesh(drumGeo, drumMat)
  drum.castShadow = true
  drum.receiveShadow = true
  drumGroup.add(drum)
  refs.drum = drum
  // 端盖与橙钮
  const capL = new THREE.Mesh(discX(1.24, 0.16, 56), M.rose)
  capL.position.set(-0.98, 0, 0)
  capL.castShadow = true
  drumGroup.add(capL)
  const capR = new THREE.Mesh(discX(1.24, 0.16, 56), M.rose)
  capR.position.set(0.98, 0, 0)
  capR.castShadow = true
  drumGroup.add(capR)
  const knobL = new THREE.Mesh(discX(0.3, 0.22, 32), M.orange)
  knobL.position.set(-1.16, 0, 0)
  knobL.castShadow = true
  drumGroup.add(knobL)
  const knobR = new THREE.Mesh(discX(0.3, 0.22, 32), M.orange)
  knobR.position.set(1.16, 0, 0)
  knobR.castShadow = true
  drumGroup.add(knobR)
  const knobL2 = new THREE.Mesh(discX(0.12, 0.26, 20), M.white)
  knobL2.position.set(-1.17, 0, 0)
  drumGroup.add(knobL2)
  const knobR2 = new THREE.Mesh(discX(0.12, 0.26, 20), M.white)
  knobR2.position.set(1.17, 0, 0)
  drumGroup.add(knobR2)
  // 滚筒银色底座（与机身相连）
  add(rbox(2.3, 2.72, 0.3, 0.2, M.metalDeep, 4), 2.78, 0.62, 0.66)

  // 机身右缘玫粉竖条 + 双橙钮 + 白色刷新钮
  add(rbox(0.22, 2.0, 0.14, 0.1, M.rose, 2), 3.86, 0.5, 0.85)
  add(rbox(0.17, 0.17, 0.1, 0.05, M.orange, 2), 3.87, 0.86, 0.95)
  add(rbox(0.17, 0.17, 0.1, 0.05, M.orange, 2), 3.87, 0.5, 0.95)
  const refresh = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.14, 32), M.white)
  refresh.geometry.rotateX(Math.PI / 2)
  add(refresh, 3.62, -1.32, 0.85)

  // 十字螺丝
  const screwSpots = [[-2.02, 2.3, 0.84], [3.82, 2.3, 0.84], [-2.02, -1.5, 0.84], [0.55, 2.3, 0.84]]
  screwSpots.forEach(([x, y, z]) => {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.1, 24), M.metalDeep)
    s.geometry.rotateX(Math.PI / 2)
    add(s, x, y, z)
    add(rbox(0.2, 0.045, 0.03, 0.015, M.line, 1), x, y, z + 0.065)
    add(rbox(0.045, 0.2, 0.03, 0.015, M.line, 1), x, y, z + 0.065)
  })

  /* ---------- 下腹：橙色长按钮 / 粉色圆钮 / 滑槽滑块 / 黄色灯点 ---------- */
  add(rbox(1.55, 0.42, 0.24, 0.2, M.orange, 3), -0.42, -1.94, 0.68)
  add(rbox(1.16, 0.075, 0.05, 0.03, M.white, 2), -0.42, -1.85, 0.81)
  for (let i = 0; i < 3; i++) add(rbox(0.075, 0.36, 0.1, 0.03, M.orange, 2), 0.52 + i * 0.15, -1.94, 0.69)
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.24, 32), M.rose)
  knob.geometry.rotateX(Math.PI / 2)
  add(knob, 1.42, -1.94, 0.72)
  const knobCap = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.26, 24), M.white)
  knobCap.geometry.rotateX(Math.PI / 2)
  add(knobCap, 1.42, -1.94, 0.74)
  const leds = []
  for (let i = 0; i < 4; i++) {
    const m = new THREE.MeshStandardMaterial({
      color: i === 3 ? 0xe3e8ee : 0xffd166,
      emissive: i === 3 ? 0x000000 : 0xffb300,
      emissiveIntensity: i === 3 ? 0 : 0.7,
      metalness: 0.1,
      roughness: 0.35,
    })
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.08, 20, 16), m)
    add(led, 1.88 + i * 0.22, -1.94, 0.68)
    if (i < 3) leds.push(m)
  }
  refs.leds = leds
  add(rbox(2.05, 0.16, 0.14, 0.08, M.metalDeep, 2), 0.05, -2.4, 0.67)
  add(rbox(0.44, 0.24, 0.18, 0.1, M.teal, 2), -0.38, -2.4, 0.72)
  for (let i = 0; i < 4; i++) add(rbox(0.06, 0.2, 0.07, 0.03, M.slat, 1), 2.85 + i * 0.11, -1.95, 0.68)

  /* ---------- 扳机 + 护圈 ---------- */
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.1, 14, 48, Math.PI), M.line)
  guard.rotation.z = Math.PI
  add(guard, 1.55, -2.28, 0.16)
  const trigger = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.095, 12, 32, 1.7), M.orange)
  trigger.rotation.z = 2.25
  add(trigger, 1.92, -2.68, 0.34)
  const trigPin = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.22, 20), M.orange)
  trigPin.geometry.rotateX(Math.PI / 2)
  add(trigPin, 1.58, -2.42, 0.34)

  /* ---------- 握把（斜伸连体，粉白双色，LUCKY） ---------- */
  const grip = new THREE.Group()
  grip.position.set(3.32, -2.62, 0)
  grip.rotation.z = 0.3
  gun.add(grip)
  const gripMain = rbox(1.12, 2.55, 0.94, 0.36, M.pinkLight, 5)
  gripMain.castShadow = true
  gripMain.receiveShadow = true
  grip.add(gripMain)
  const gripPanel = rbox(0.84, 2.12, 0.2, 0.22, M.pink, 4)
  gripPanel.position.set(0, 0, 0.4)
  grip.add(gripPanel)
  const gripWhite = rbox(0.62, 1.86, 0.12, 0.16, M.white, 3)
  gripWhite.position.set(0, 0, 0.5)
  grip.add(gripWhite)
  const luckyTex = makeCanvasTexture(256, 512, (ctx, W, H) => {
    ctx.clearRect(0, 0, W, H)
    ctx.save()
    ctx.translate(W / 2, H / 2)
    ctx.rotate(Math.PI / 2)
    ctx.fillStyle = '#b06a86'
    ctx.font = '900 96px "Arial Black", "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('LUCKY', 0, 4)
    ctx.restore()
  })
  const luckyPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 1.5), new THREE.MeshBasicMaterial({ map: luckyTex, transparent: true }))
  luckyPlane.position.set(0, 0, 0.57)
  grip.add(luckyPlane)
  refs.luckyTex = luckyTex

  /* ---------- 顶部散热栅提柄 ---------- */
  add(rbox(1.45, 0.36, 0.62, 0.16, M.metalDeep, 3), 2.58, 2.78, 0)
  for (let i = 0; i < 6; i++) add(rbox(0.08, 0.22, 0.06, 0.03, M.slat, 1), 2.05 + i * 0.16, 2.78, 0.32)
  add(rbox(0.32, 0.46, 0.5, 0.14, M.metalDeep, 3), 3.42, 2.76, 0)

  /* ---------- 地面阴影 ---------- */
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 15),
    new THREE.ShadowMaterial({ opacity: 0.24, color: 0x1e6f63 })
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -4.06
  ground.receiveShadow = true
  scene.add(ground)

  /* ---------- 炮口闪光 ---------- */
  const flashTex = makeCanvasTexture(256, 256, (ctx, W, H) => {
    ctx.clearRect(0, 0, W, H)
    const g = ctx.createRadialGradient(W / 2, H / 2, 4, W / 2, H / 2, W / 2)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.25, 'rgba(255,214,236,0.95)')
    g.addColorStop(0.55, 'rgba(255,120,178,0.55)')
    g.addColorStop(1, 'rgba(255,120,178,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'
    ctx.lineWidth = 10
    ctx.lineCap = 'round'
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2
      ctx.beginPath()
      ctx.moveTo(W / 2 + Math.cos(a) * 42, H / 2 + Math.sin(a) * 42)
      ctx.lineTo(W / 2 + Math.cos(a) * 118, H / 2 + Math.sin(a) * 118)
      ctx.stroke()
    }
  })
  const flashMat = new THREE.SpriteMaterial({ map: flashTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 })
  const flash = new THREE.Sprite(flashMat)
  flash.position.set(-5.15, 0.45, 0.35)
  flash.scale.setScalar(0.01)
  gun.add(flash)
  refs.flash = flash
  refs.flashMat = flashMat
  refs.flashTex = flashTex
  const muzzleLight = new THREE.PointLight(0xff9fc6, 0, 12, 2)
  muzzleLight.position.set(-5.4, 0.45, 1.0)
  gun.add(muzzleLight)
  refs.muzzleLight = muzzleLight

  refs.prizePlane.material.map = prizeTex
  rebuildDrum(props.names)
}

function resize() {
  if (!renderer || !host.value) return
  const w = Math.max(1, host.value.clientWidth)
  const h = Math.max(1, host.value.clientHeight)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}

function beginRoll() {
  ensureDrumHas(props.targetName)
  const names = activeNames.length ? activeNames : cleanNames(props.names)
  let idx = names.indexOf(props.targetName)
  if (idx < 0) idx = Math.floor(Math.random() * names.length)
  const target = slotAngle(idx, names.length)
  let delta = ((target - drumAngle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)
  delta += Math.PI * 2 * 4
  spin = { from: drumAngle, delta, start: performance.now(), dur: ROLL_MS }
  spinName = names[idx]
}
let spinName = ''

function snapToWinner() {
  const want = props.targetName
  if (!want) return
  ensureDrumHas(want)
  const names = activeNames.length ? activeNames : cleanNames(props.names)
  const idx = names.indexOf(want)
  if (idx < 0) return
  const TAU = Math.PI * 2
  const target = slotAngle(idx, names.length)
  const cur = ((drumAngle % TAU) + TAU) % TAU
  const delta = ((target - cur + Math.PI) % TAU + TAU) % TAU - Math.PI
  if (Math.abs(delta) > 0.01) drumAngle += delta
  if (refs.drumGroup) refs.drumGroup.rotation.x = drumAngle
  spinName = want
  if (host.value) host.value.dataset.frontName = want
}

function frame(now) {
  if (disposed) return
  raf = requestAnimationFrame(frame)
  const dt = Math.min(0.05, (now - lastT) / 1000)
  lastT = now
  const t = (now - startT) / 1000
  const phase = props.phase

  // 转轮：高速旋转 → 先快后慢 → 末段轻微回弹咔哒，停在中奖人胶囊正对观众
  if (spin) {
    const p = Math.min(1, (now - spin.start) / spin.dur)
    const e = 1 - Math.pow(1 - p, 3)
    drumAngle = spin.from + spin.delta * e
    refs.drumGroup.rotation.x = drumAngle
    if (p >= 1) {
      spin = null
      settleAt = now
      if (host.value) host.value.dataset.frontName = spinName || activeNames[0]
    }
  } else if (settleAt > 0) {
    const st = (now - settleAt) / 1000
    const wobble = Math.exp(-st * 9) * Math.sin(st * 40) * 0.02
    refs.drumGroup.rotation.x = drumAngle + wobble
    if (st > 0.6) settleAt = -1
  }

  // 齿轮 / 仪表 / 灯点
  const gspeed = phase === 'roll' ? 7.5 : phase === 'burst' ? 2.2 : 0.55
  gearAngle += gspeed * dt
  refs.gearBig.rotation.z = gearAngle
  refs.gearSmall.rotation.z = -gearAngle * (10 / 8) + 0.25
  if (phase === 'roll') {
    needleAngle = Math.sin(now * 0.024) * 0.85 + Math.sin(now * 0.06) * 0.35
  } else {
    needleAngle += (Math.sin(t * 1.1) * 0.12 - needleAngle) * Math.min(1, dt * 3)
  }
  refs.needle.rotation.z = -needleAngle
  refs.leds.forEach((m, i) => {
    if (phase === 'roll') m.emissiveIntensity = (Math.floor(now / 160 + i) % 2 ? 1.9 : 0.15)
    else m.emissiveIntensity = 0.6 + 0.25 * Math.sin(t * 2.4 + i)
  })

  // 炮口吸气 / 发光
  const glowTarget = phase === 'suck' ? 0.9 : phase === 'roll' ? 0.6 : phase === 'burst' ? 1 : 0.34
  refs.glowMat.opacity += (glowTarget - refs.glowMat.opacity) * Math.min(1, dt * 8)
  let inhaleScale = 1
  if (phase === 'suck') {
    inhaleScale = 1 + 0.05 * Math.sin((now - inhaleAt) * 0.018)
    inhaleScale += 0.03
  }
  refs.muzzle.scale.setScalar(inhaleScale + 0.02 * Math.sin(t * 2))

  // 后坐力
  let recoil = 0
  if (burstAt > 0) {
    const bt = (now - burstAt) / 1000
    recoil = Math.exp(-bt * 6.5) * Math.sin(Math.min(bt * 20, Math.PI))
    if (bt > 1.1) burstAt = -1
  }

  // 炮口闪光
  if (burstAt > 0) {
    const bt = (now - burstAt) / 1000
    const fp = Math.min(1, bt / 0.42)
    refs.flashMat.opacity = Math.max(0, 1 - fp) * 0.95
    refs.flash.scale.setScalar(0.8 + fp * 4.2)
    refs.muzzleLight.intensity = Math.max(0, 1 - fp) * 9
  } else {
    refs.flashMat.opacity = 0
    refs.flash.scale.setScalar(0.01)
    refs.muzzleLight.intensity = 0
  }

  // 固定正面：不左右摆、不改变朝向，只保留轻微上下浮动；后坐力整枪后移回弹不旋转
  const floatY = Math.sin(t * 1.2) * 0.055
  refs.gun.position.set(recoil * 0.62, floatY + recoil * 0.06, 0)
  refs.gun.rotation.set(0, 0, 0)
  if ((frameNo++ % 20) === 0 && host.value) {
    host.value.dataset.gunPose = `0.000,${refs.gun.rotation.y.toFixed(3)},${refs.gun.rotation.z.toFixed(3)}`
  }

  renderer.render(scene, camera)
}

function disposeScene() {
  if (!scene) return
  scene.traverse((o) => {
    if (o.geometry) o.geometry.dispose()
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material]
      mats.forEach((m) => {
        Object.values(m).forEach((v) => {
          if (v && v.isTexture) v.dispose()
        })
        m.dispose()
      })
    }
  })
  if (envTex) envTex.dispose()
  if (pmrem) pmrem.dispose()
}

onMounted(() => {
  try {
    buildScene()
  } catch (e) {
    emit('fallback')
    return
  }
  resize()
  ro = new ResizeObserver(resize)
  ro.observe(host.value)
  startT = performance.now()
  lastT = startT
  raf = requestAnimationFrame(frame)
})

onBeforeUnmount(() => {
  disposed = true
  cancelAnimationFrame(raf)
  if (ro) ro.disconnect()
  disposeScene()
  if (renderer) {
    renderer.dispose()
    try { renderer.forceContextLoss() } catch (e) { /* ignore */ }
  }
  renderer = null
  scene = null
  camera = null
})

watch(() => props.names, (list) => {
  if (!scene) return
  rebuildDrum(list)
}, { deep: true })

watch(() => props.prizeName, (name) => {
  if (!refs.prizePlane) return
  const old = refs.prizePlane.material.map
  const tex = paintPrizeStrip(name)
  refs.prizePlane.material.map = tex
  refs.prizePlane.material.needsUpdate = true
  if (old) old.dispose()
})

watch(() => props.phase, (p) => {
  if (!scene) return
  if (p === 'roll') {
    beginRoll()
  } else if (p === 'suck') {
    inhaleAt = performance.now()
  } else if (p === 'burst') {
    burstAt = performance.now()
    snapToWinner()
  } else if (p === 'reveal') {
    snapToWinner()
  }
})
</script>

<template>
  <canvas ref="host" class="cannon-3d-canvas" aria-hidden="true"></canvas>
</template>

<style scoped>
.cannon-3d-canvas {
  width: 100%;
  height: 100%;
  display: block;
  outline: none;
}
</style>
