<script setup>
/* KeycardSpotsView — 刷卡点：房卡作为物资的刷新位置（零号大坝 / 长弓溪谷 / 巴克什 /
   航天基地 / 潮汐监狱 / AZ3）
   数据：../data/keycards.js（静态点位，随构建打包，不走接口）；底图 public/keycards/<slug>.jpg，
   点位 x/y 为相对底图宽高的归一化值。
   布局：桌面端左侧地图吸顶、右侧点位清单与详情；窄屏单列，地图在上。
   查看器：拖拽平移、以光标为中心的滚轮缩放、双击与双击屏幕放大、双指捏合、键盘 + - 0 与方向键。
   交互数学移植自旧地图查看器（useViewer），只保留单图单图层需要的部分。
   「已完成」是纯本机状态（localStorage）：换设备不同步，也不进账号。
   路由 query ?map=<slug> 记录当前地图，便于分享与刷新后回到同一张图；同页只改 query，
   App.vue 的回顶守卫不会触发。 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { KEYCARD_MAPS, KEYCARD_SPOTS, gamerskyUrl, shotFile, shotSource } from '../data/keycards'
import { imgReady } from '../composables/imgReady'
import { useReveal } from '../composables/useReveal'

const route = useRoute()
const router = useRouter()
const rootEl = ref(null)
const { observeRoot } = useReveal()
let prevTitle = ''

const slugOk = (s) => KEYCARD_MAPS.some((m) => m.slug === s)
const cur = ref(slugOk(route.query.map) ? route.query.map : KEYCARD_MAPS[0].slug)
const curMap = computed(() => KEYCARD_MAPS.find((m) => m.slug === cur.value))
const total = computed(() => KEYCARD_MAPS.reduce((n, m) => n + KEYCARD_SPOTS[m.slug].length, 0))

/* 模板表达式不能出现 import.meta，收进 script */
const imgSrc = (m) => `${import.meta.env.BASE_URL}keycards/${m.slug}.jpg`

/* 当前图的点位行：id 用「地图序号」拼，数据文件里不重复写 */
const rows = computed(() => (KEYCARD_SPOTS[cur.value] || []).map((sp, i) => ({ ...sp, id: `${cur.value}-${i + 1}`, n: i + 1 })))

/* ---------- 已完成 ---------- */
const DONE_KEY = 'df:keycards-done'
function loadDone() {
  try {
    const a = JSON.parse(localStorage.getItem(DONE_KEY) || '[]')
    return new Set(Array.isArray(a) ? a.filter((v) => typeof v === 'string') : [])
  } catch {
    return new Set()
  }
}
const done = ref(loadDone())
const isDone = (id) => done.value.has(id)
function toggleDone(id) {
  const n = new Set(done.value)
  if (n.has(id)) n.delete(id)
  else n.add(id)
  done.value = n
  try {
    localStorage.setItem(DONE_KEY, JSON.stringify([...n]))
  } catch {
    /* 隐私模式等场景写入失败：本次会话内仍然生效 */
  }
}
const doneCount = (slug) => KEYCARD_SPOTS[slug].filter((s, i) => done.value.has(`${slug}-${i + 1}`)).length
const doneN = computed(() => doneCount(cur.value))

/* ---------- 筛选与选中 ---------- */
const filter = ref('all')
const FILTERS = [
  { k: 'all', label: '全部' },
  { k: 'todo', label: '未完成' },
  { k: 'done', label: '已完成' },
]
const shown = computed(() => rows.value.filter((r) => (filter.value === 'all' ? true : filter.value === 'done' ? isDone(r.id) : !isDone(r.id))))
const active = ref(null)
const activeSpot = computed(() => rows.value.find((r) => r.id === active.value) || null)

/* 当前点位的截图：{ src, label, url }；没有截图的点位是空数组 */
const shots = computed(() => {
  const sp = activeSpot.value
  if (!sp || !sp.shots) return []
  return Array.from({ length: sp.shots }, (_, k) => {
    const [label, url] = shotSource(cur.value, sp, k)
    return { src: `${import.meta.env.BASE_URL}${shotFile(cur.value, sp.n, k + 1)}`, label, url }
  })
})

/* ---------- 截图放大 ----------
   原生 dialog + showModal（范式同站内快捷跳转面板）：进 top-layer，不被吸顶的地图遮挡；
   Esc 关闭、焦点圈闭、关闭后焦点还给触发它的缩略图，都是 dialog 的原生能力。 */
const lbDlg = ref(null)
const lbX = ref(null)
const lbIdx = ref(0)
const lbShot = computed(() => shots.value[lbIdx.value] || null)
/* 大图的显示尺寸：小图适度放大（最多 1.6 倍）再按视口收进去；w 为 0 表示图还没加载出来 */
const lbBox = reactive({ w: 0, h: 0, iw: 0, ih: 0 })
function fitLb() {
  if (!lbBox.iw) return
  const k = Math.min(1.6, (window.innerWidth * 0.92) / lbBox.iw, (window.innerHeight - 124) / lbBox.ih)
  lbBox.w = Math.round(lbBox.iw * k)
  lbBox.h = Math.round(lbBox.ih * k)
}
function onLbLoad(e) {
  e.target.classList.add('ld')
  lbBox.iw = e.target.naturalWidth
  lbBox.ih = e.target.naturalHeight
  fitLb()
}
watch(lbIdx, () => {
  lbBox.w = 0
  lbBox.h = 0
  lbBox.iw = 0
  lbBox.ih = 0
})
/* showModal 挡交互不挡滚动：灯箱里方向键用来翻页，不锁的话页面会在背幕后面跟着滚 */
let prevOverflow = null
/* 打开大图的那张缩略图，关闭后把焦点还给它。dialog 原生也会还，但只认「打开前的焦点元素」，
   读屏软件、触屏这类不落焦点的激活方式关掉之后焦点会丢 */
let lbTrigger = null
function openLb(i, ev) {
  lbIdx.value = i
  lbTrigger = ev?.currentTarget || null
  if (!lbDlg.value || lbDlg.value.open) return
  lbDlg.value.showModal()
  /* 焦点放到关闭按钮：不干预的话落在出处链接上，回车会直接跳去原站 */
  nextTick(() => lbX.value?.focus())
  prevOverflow = document.documentElement.style.overflow
  document.documentElement.style.overflow = 'hidden'
}
const closeLb = () => lbDlg.value?.close()
function onLbClose() {
  if (prevOverflow === null) return
  document.documentElement.style.overflow = prevOverflow
  prevOverflow = null
  /* 支持离散过渡的引擎里，关闭后 dialog 要播完淡出才退出 top-layer，这期间页面其余部分
     仍是 inert、聚焦不进去，所以等过渡时长（--t-panel .25s）过去再还焦点 */
  const t = lbTrigger
  lbTrigger = null
  setTimeout(() => t?.focus?.(), 320)
}
function lbStep(d) {
  const n = shots.value.length
  if (n > 1) lbIdx.value = (lbIdx.value + d + n) % n
}
function onLbKey(e) {
  if (e.key === 'ArrowLeft') {
    lbStep(-1)
    e.preventDefault()
  } else if (e.key === 'ArrowRight') {
    lbStep(1)
    e.preventDefault()
  }
}

const detailEl = ref(null)
function select(sp, fromList) {
  active.value = sp ? sp.id : null
  if (!sp) return
  focusSpot(sp)
  /* 等 DOM 更新后再量：首次选中时详情卡这时才渲染出来 */
  if (fromList) nextTick(revealDetail)
}

/* 从清单选中时，详情卡不在视野里就把它带回视野：窄屏它在地图与清单之间，桌面端清单滚远后
   它会落到视口上方。位置按布局量（offsetTop 逐级累加），不读 getBoundingClientRect——
   卡片入场过渡带着位移，按变换后的盒子算落点会偏 */
function revealDetail() {
  const el = detailEl.value
  if (!el) return
  let top = 0
  for (let n = el; n; n = n.offsetParent) top += n.offsetTop
  const y = window.scrollY
  if (top >= y && top + el.offsetHeight <= y + window.innerHeight) return
  const rm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({ top: Math.max(0, top - 16), behavior: rm ? 'auto' : 'smooth' })
}

function switchMap(slug) {
  if (slug === cur.value) return
  cur.value = slug
  active.value = null
  resetView(true)
  router.replace({ query: { ...route.query, map: slug } })
}
/* 前进 / 后退或外部改了 ?map：跟随，不走 replace。参数被去掉或不认识时回到第一张图 */
watch(
  () => route.query.map,
  (m) => {
    const to = slugOk(m) ? m : KEYCARD_MAPS[0].slug
    if (to !== cur.value) {
      cur.value = to
      active.value = null
      resetView(false)
    }
  },
)

/* ---------- 查看器 ---------- */
const vpEl = ref(null)
const planeEl = ref(null)
const MIN = 1
const MAX = 5
/* s 缩放倍数；tx/ty 平移；zoomed 控制是否显示点位名称（未放大时名称会互相压盖） */
const v = reactive({ s: 1, tx: 0, ty: 0, anim: false, dragging: false, zoomed: false })
/* 视口（fw/fh）与图层（pw/ph）的像素尺寸，fit 写入；做成响应式是为了点位的错开量在改窗口大小后跟着重算 */
const sz = reactive({ fw: 1, fh: 1, pw: 1, ph: 1 })
/* --inv 是点位按钮的反向缩放（1/s），底图放大多少倍按钮就缩回多少，屏幕上大小恒定 */
const planeStyle = computed(() => ({ transform: `translate(${v.tx}px, ${v.ty}px) scale(${v.s})`, '--inv': (1 / v.s).toFixed(4) }))

/* 底图在视口内按比例适配（竖图受高度约束、横图受宽度约束），元素由 grid 居中 */
function fit() {
  const vp = vpEl.value
  const pl = planeEl.value
  if (!vp || !pl) return
  sz.fw = vp.clientWidth || 1
  sz.fh = vp.clientHeight || 1
  const m = curMap.value
  sz.pw = Math.min(sz.fw, (sz.fh * m.w) / m.h)
  sz.ph = (sz.pw * m.h) / m.w
  pl.style.width = sz.pw + 'px'
  pl.style.height = sz.ph + 'px'
  clampT()
}
/* 限制平移范围，图层始终铺满视口。图层未缩放时由 grid 居中、缩放原点在左上角，
   所以「缩放后仍然居中」对应的平移量是 pw·(1−s)/2 而不是 0：以它为基准，向两侧最多再移
   (pw·s−fw)/2。基准写错的话，高倍放大时靠右下的区域会拖不进视野 */
function clampT() {
  const cx = (sz.pw * (1 - v.s)) / 2
  const cy = (sz.ph * (1 - v.s)) / 2
  const maxX = Math.max(0, (sz.pw * v.s - sz.fw) / 2)
  const maxY = Math.max(0, (sz.ph * v.s - sz.fh) / 2)
  v.tx = Math.min(cx + maxX, Math.max(cx - maxX, v.tx))
  v.ty = Math.min(cy + maxY, Math.max(cy - maxY, v.ty))
}
let animTimer = 0
function apply(anim) {
  clearTimeout(animTimer)
  v.anim = !!anim
  v.zoomed = v.s >= 1.5
  /* 过渡不一定触发 transitionend（复位时本来就没放大、系统开了「减少动效」），到点把动画态收掉，
     否则下一次滚轮缩放会被当成动画来过渡 */
  if (anim) animTimer = setTimeout(() => (v.anim = false), 340)
}
/* 以视口内 (cx, cy) 为锚点缩放到 ns：锚点下的图像内容保持不动 */
function zoomAt(cx, cy, ns, anim) {
  ns = Math.min(MAX, Math.max(MIN, ns))
  if (ns === v.s) return
  const ox = (sz.fw - sz.pw) / 2
  const oy = (sz.fh - sz.ph) / 2
  const px = (cx - ox - v.tx) / v.s
  const py = (cy - oy - v.ty) / v.s
  v.s = ns
  v.tx = cx - ox - px * ns
  v.ty = cy - oy - py * ns
  if (v.s <= MIN + 0.001) {
    v.s = MIN
    v.tx = 0
    v.ty = 0
  }
  clampT()
  apply(anim)
}
function resetView(anim) {
  v.s = MIN
  v.tx = 0
  v.ty = 0
  apply(anim)
}
function nextLevel(cx, cy) {
  if (v.s < 1.05) zoomAt(cx, cy, 2, true)
  else if (v.s * 1.6 > MAX) resetView(true)
  else zoomAt(cx, cy, v.s * 1.6, true)
}
const zoomIn = () => zoomAt(sz.fw / 2, sz.fh / 2, v.s * 1.45, true)
const zoomOut = () => zoomAt(sz.fw / 2, sz.fh / 2, v.s / 1.45, true)

/* 选中点位时若已放大，把它平移到视口中央（未放大时全部点位本就在视野内） */
function focusSpot(sp) {
  if (v.s <= 1.02) return
  const ox = (sz.fw - sz.pw) / 2
  const oy = (sz.fh - sz.ph) / 2
  v.tx = sz.fw / 2 - ox - sp.x * sz.pw * v.s
  v.ty = sz.fh / 2 - oy - sp.y * sz.ph * v.s
  clampT()
  apply(true)
}

/* 整图视图下互相压盖的点位（多是同一栋楼的不同楼层）在屏幕上错开：两两距离不足 SPREAD 就沿连线
   各退一半，几乎重合的上下错开。放大后它们自然分开，错开量随之归零，点位回到真实坐标。
   三个以上挨在一起时一遍推不开，所以按当前错开位置反复推几遍 */
const SPREAD = 26
const offsets = computed(() => {
  const sx = sz.pw * v.s
  const sy = sz.ph * v.s
  const list = rows.value.map((r, i) => ({ i, x: r.x * sx, y: r.y * sy, dx: 0, dy: 0 }))
  for (let pass = 0; pass < 8; pass++) {
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        const p = list[a]
        const q = list[b]
        const dx = q.x + q.dx - p.x - p.dx
        const dy = q.y + q.dy - p.y - p.dy
        const d = Math.hypot(dx, dy)
        if (d >= SPREAD) continue
        const push = (SPREAD - d) / 2
        const ux = d < 1 ? 0 : dx / d
        const uy = d < 1 ? -1 : dy / d
        p.dx -= ux * push
        p.dy -= uy * push
        q.dx += ux * push
        q.dy += uy * push
      }
    }
  }
  const o = {}
  for (const p of list) o[rows.value[p.i].id] = { dx: Math.round(p.dx * 10) / 10, dy: Math.round(p.dy * 10) / 10 }
  return o
})
const off = (id) => offsets.value[id] || { dx: 0, dy: 0 }

const local = (e) => {
  const r = vpEl.value.getBoundingClientRect()
  return { x: e.clientX - r.left, y: e.clientY - r.top }
}

/* 指针：单指拖拽 / 双指捏合；位移小于 8px 视为点按——落在点位上即选中，落在空白处取消选中 */
const ptrs = new Map()
let pinch = null
let moved = 0
let downOn = null
let lastTap = 0
let tapPos = null
let lastTapZoom = 0
function onDown(e) {
  try {
    vpEl.value.setPointerCapture(e.pointerId)
  } catch {
    /* 部分引擎对已释放的指针抛错，忽略 */
  }
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY })
  moved = 0
  downOn = e.target
  v.anim = false
  if (ptrs.size === 1) v.dragging = true
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()]
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: v.s }
  }
  e.preventDefault()
}
function onMove(e) {
  if (!ptrs.has(e.pointerId)) return
  const p = ptrs.get(e.pointerId)
  const dx = e.clientX - p.x
  const dy = e.clientY - p.y
  p.x = e.clientX
  p.y = e.clientY
  moved += Math.abs(dx) + Math.abs(dy)
  if (ptrs.size === 1) {
    v.tx += dx
    v.ty += dy
    clampT()
  } else if (ptrs.size === 2 && pinch) {
    const [a, b] = [...ptrs.values()]
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1
    const r = vpEl.value.getBoundingClientRect()
    zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, (pinch.s * d) / pinch.d, false)
  }
}
function onUp(e) {
  if (!ptrs.has(e.pointerId)) return
  ptrs.delete(e.pointerId)
  if (ptrs.size < 2) pinch = null
  if (ptrs.size !== 0) return
  v.dragging = false
  if (moved < 8) {
    const mk = downOn && downOn.closest ? downOn.closest('.kc-mk') : null
    if (mk) {
      select(rows.value.find((r) => r.id === mk.dataset.id))
    } else {
      active.value = null
      const now = Date.now()
      const pt = local(e)
      if (now - lastTap < 350 && tapPos && Math.hypot(pt.x - tapPos.x, pt.y - tapPos.y) < 40) {
        nextLevel(pt.x, pt.y)
        lastTap = 0
        lastTapZoom = now
      } else {
        lastTap = now
        tapPos = pt
      }
    }
  }
  downOn = null
}
function onWheel(e) {
  e.preventDefault()
  const pt = local(e)
  zoomAt(pt.x, pt.y, v.s * Math.exp(-e.deltaY * 0.0016), false)
}
function onDbl(e) {
  if (e.target.closest('.kc-mk')) return
  if (Date.now() - lastTapZoom < 500) return /* 双击屏幕刚放大过一次，原生 dblclick 去重 */
  const pt = local(e)
  nextLevel(pt.x, pt.y)
}
/* 键盘：指针按下时已 preventDefault，点位按钮的鼠标 click 不会触发；detail === 0 是键盘触发的 click */
function onMkClick(e, sp) {
  if (e.detail === 0) select(sp)
}
function onKey(e) {
  const k = e.key
  if (k === '+' || k === '=') {
    zoomIn()
    e.preventDefault()
  } else if (k === '-') {
    zoomOut()
    e.preventDefault()
  } else if (k === '0') {
    resetView(true)
    e.preventDefault()
  } else if (k.indexOf('Arrow') === 0 && v.s > 1.02) {
    if (k === 'ArrowLeft') v.tx += 60
    if (k === 'ArrowRight') v.tx -= 60
    if (k === 'ArrowUp') v.ty += 60
    if (k === 'ArrowDown') v.ty -= 60
    clampT()
    apply(true)
    e.preventDefault()
  }
}

let ro = null
onMounted(() => {
  prevTitle = document.title
  document.title = '三角洲行动 · 刷卡点'
  observeRoot(rootEl.value)
  const vp = vpEl.value
  vp.addEventListener('pointerdown', onDown)
  vp.addEventListener('pointermove', onMove)
  vp.addEventListener('pointerup', onUp)
  vp.addEventListener('pointercancel', onUp)
  vp.addEventListener('wheel', onWheel, { passive: false })
  vp.addEventListener('dblclick', onDbl)
  window.addEventListener('resize', fit)
  window.addEventListener('resize', fitLb)
  ro = new ResizeObserver(fit)
  ro.observe(vp)
  nextTick(fit)
})
onBeforeUnmount(() => {
  document.title = prevTitle
  clearTimeout(animTimer)
  if (lbDlg.value?.open) lbDlg.value.close()
  onLbClose()
  const vp = vpEl.value
  if (vp) {
    vp.removeEventListener('pointerdown', onDown)
    vp.removeEventListener('pointermove', onMove)
    vp.removeEventListener('pointerup', onUp)
    vp.removeEventListener('pointercancel', onUp)
    vp.removeEventListener('wheel', onWheel)
    vp.removeEventListener('dblclick', onDbl)
  }
  window.removeEventListener('resize', fit)
  window.removeEventListener('resize', fitLb)
  if (ro) ro.disconnect()
})
/* 换图后底图比例变了：重新适配（缩放已在 switchMap / query 守卫里复位） */
watch(cur, () => nextTick(fit))
</script>

<template>
  <div ref="rootEl" class="wrap page kc" data-testid="kc-page">
    <header class="compact-head">
      <h1>刷卡点</h1>
      <p class="meta">{{ KEYCARD_MAPS.length }} 张图 · {{ total }} 个点位 · 房卡作为物资的刷新位置</p>
    </header>

    <div class="kc-tabs" role="group" aria-label="选择地图">
      <button
        v-for="m in KEYCARD_MAPS" :key="m.slug" type="button" class="kc-tab"
        :class="{ on: m.slug === cur }" :aria-pressed="m.slug === cur"
        @click="switchMap(m.slug)"
      >
        <span>{{ m.name }}</span>
        <span class="kc-tab-n">{{ KEYCARD_SPOTS[m.slug].length }}</span>
        <span v-if="doneCount(m.slug)" class="kc-tab-done">{{ doneCount(m.slug) }}/{{ KEYCARD_SPOTS[m.slug].length }}</span>
      </button>
    </div>

    <div class="kc-body">
      <section class="kc-map-col">
        <figure class="kc-frame">
          <div
            ref="vpEl" class="kc-vp" :class="{ dragging: v.dragging, zoomed: v.zoomed }"
            :style="{ aspectRatio: `${curMap.w} / ${curMap.h}` }"
            tabindex="0" role="application"
            aria-label="地图：滚轮或双指缩放，拖拽平移；方向键平移，加减号缩放，0 复位"
            @keydown="onKey"
          >
            <div ref="planeEl" class="kc-plane" :class="{ anim: v.anim }" :style="planeStyle">
              <img
                :key="cur" class="kc-img" :src="imgSrc(curMap)" :alt="`${curMap.name}刷卡点位置图`"
                decoding="async" draggable="false" @load="imgReady"
              >
              <button
                v-for="r in rows" :key="r.id" type="button" class="kc-mk"
                :class="{ on: active === r.id, done: isDone(r.id), hide: !shown.some((s) => s.id === r.id), flip: r.x > 0.62 }"
                :style="{ left: r.x * 100 + '%', top: r.y * 100 + '%', '--dx': off(r.id).dx + 'px', '--dy': off(r.id).dy + 'px' }"
                :data-id="r.id" :aria-pressed="active === r.id"
                :aria-label="`第 ${r.n} 个点位：${r.area} ${r.spot}${isDone(r.id) ? '（已完成）' : ''}`"
                @click="onMkClick($event, r)"
              >
                <span class="kc-mk-dot" aria-hidden="true">{{ isDone(r.id) ? '✓' : r.n }}</span>
                <span class="kc-mk-lb">{{ r.area }} · {{ r.spot }}</span>
              </button>
            </div>
          </div>
          <figcaption class="kc-cap">
            <span class="kc-cap-note">{{ curMap.note || '点位为概率刷新，以游戏内实际情况为准' }}</span>
            <span class="kc-cap-op">滚轮缩放 · 拖拽平移 · 双击放大</span>
            <div class="kc-ctrl">
              <button type="button" aria-label="放大" title="放大" @click="zoomIn">+</button>
              <button type="button" aria-label="缩小" title="缩小" @click="zoomOut">−</button>
              <button type="button" class="rst" aria-label="复位视图" :disabled="v.s <= 1.001" @click="resetView(true)">复位</button>
            </div>
          </figcaption>
        </figure>
      </section>

      <aside class="kc-side">
        <div class="kc-side-top">
          <div class="kc-prog" role="status">
            <span>已完成 {{ doneN }} / {{ rows.length }}</span>
            <span class="kc-bar" aria-hidden="true"><i :style="{ width: (rows.length ? (doneN / rows.length) * 100 : 0) + '%' }"></i></span>
          </div>
          <div class="seg" role="group" aria-label="筛选点位">
            <button
              v-for="f in FILTERS" :key="f.k" type="button" :class="{ on: filter === f.k }"
              :aria-pressed="filter === f.k" @click="filter = f.k"
            >{{ f.label }}</button>
          </div>
        </div>

        <Transition name="swap">
          <article v-if="activeSpot" ref="detailEl" class="kc-detail" :aria-label="`点位详情：${activeSpot.area} ${activeSpot.spot}`">
            <p class="kc-kicker">第 {{ activeSpot.n }} 个点位 · {{ activeSpot.area }}</p>
            <h2 class="kc-title">{{ activeSpot.spot }}</h2>
            <p class="kc-desc-full">{{ activeSpot.desc }}</p>
            <div v-if="activeSpot.req || activeSpot.approx" class="kc-tags">
              <span v-if="activeSpot.req" class="kc-tag req">{{ activeSpot.req }}</span>
              <span v-if="activeSpot.approx" class="kc-tag">位置标到所在建筑，具体以描述为准</span>
            </div>
            <figure v-if="shots.length" class="kc-shots">
              <div class="kc-shot-grid" :class="`n${shots.length}`">
                <button
                  v-for="(s, i) in shots" :key="s.src" type="button" class="kc-shot"
                  :aria-label="`放大查看第 ${i + 1} 张截图`" @click="openLb(i, $event)"
                >
                  <img
                    :src="s.src" :alt="`${activeSpot.spot}的第 ${i + 1} 张游戏内截图`"
                    loading="lazy" decoding="async" @load="imgReady"
                  >
                </button>
              </div>
              <figcaption class="kc-shot-cap">
                <span>{{ activeSpot.shotNote || `游戏内截图${shots.length > 1 ? `，共 ${shots.length} 张` : ''}，点击放大` }}</span>
                <a v-if="shots[0].url" :href="shots[0].url" target="_blank" rel="noopener noreferrer">{{ shots[0].label }}</a>
              </figcaption>
            </figure>
            <div class="kc-actions">
              <button type="button" class="kc-btn" :class="{ primary: !isDone(activeSpot.id) }" @click="toggleDone(activeSpot.id)">
                {{ isDone(activeSpot.id) ? '取消完成' : '标记为已完成' }}
              </button>
              <a
                v-if="gamerskyUrl(cur, activeSpot.gs)" class="kc-btn ghost"
                :href="gamerskyUrl(cur, activeSpot.gs)" target="_blank" rel="noopener noreferrer"
              >在游民地图中查看</a>
            </div>
          </article>
        </Transition>

        <ul class="kc-list reveal-group" aria-label="刷卡点清单">
          <li v-for="r in shown" :key="r.id" class="kc-row" :class="{ active: active === r.id, done: isDone(r.id) }" :style="{ '--ri': r.n - 1 }">
            <button type="button" class="kc-row-main" :aria-pressed="active === r.id" @click="select(r, true)">
              <span class="kc-num" aria-hidden="true">{{ isDone(r.id) ? '✓' : r.n }}</span>
              <span class="kc-row-body">
                <span class="kc-row-t">
                  <span class="kc-spot">{{ r.spot }}</span>
                  <span class="kc-area">{{ r.area }}</span>
                </span>
                <span class="kc-desc">{{ r.desc }}</span>
                <span v-if="r.req || r.approx" class="kc-tags">
                  <span v-if="r.req" class="kc-tag req">{{ r.req }}</span>
                  <span v-if="r.approx" class="kc-tag">位置为大概范围</span>
                </span>
              </span>
            </button>
            <button
              type="button" class="kc-done" :class="{ on: isDone(r.id) }"
              :aria-label="isDone(r.id) ? `取消完成：${r.spot}` : `标记为已完成：${r.spot}`"
              :aria-pressed="isDone(r.id)" @click="toggleDone(r.id)"
            >{{ isDone(r.id) ? '已✓' : '完成' }}</button>
          </li>
          <li v-if="!shown.length" class="kc-empty">
            <template v-if="filter === 'done'">这张图还没有标记已完成的点位。</template>
            <template v-else>这张图的点位已全部标记完成。</template>
          </li>
        </ul>

        <footer class="kc-foot">
          <p v-if="curMap.sources">点位来源：<template v-for="([label, url], i) in curMap.sources" :key="url"><a :href="url" target="_blank" rel="noopener noreferrer">{{ label }}</a><span v-if="i < curMap.sources.length - 1">、</span></template>。截图取自其中的攻略文章，每一张的出处写在截图下方。</p>
          <p v-else>点位整理自游民星空互动地图的「露天房卡」图层，截图是该地图上各点位由玩家投稿的游戏内画面，出处写在截图下方。</p>
          <p>底图取自官方地图工具（2026 年 12 月），坐标先换算到官方整图再落到本站底图。「已完成」只保存在本机浏览器里。</p>
        </footer>
      </aside>
    </div>

    <dialog ref="lbDlg" class="kc-lb" aria-label="点位截图大图" @click.self="closeLb" @keydown="onLbKey" @close="onLbClose">
      <template v-if="lbShot">
        <img
          :key="lbShot.src" class="kc-lb-img" :src="lbShot.src"
          :alt="`${curMap.name}${activeSpot.area}${activeSpot.spot}的游戏内截图`"
          :style="lbBox.w ? { width: lbBox.w + 'px', height: lbBox.h + 'px' } : null"
          decoding="async" @load="onLbLoad"
        >
        <div class="kc-lb-bar">
          <span class="kc-lb-t">{{ activeSpot.area }} · {{ activeSpot.spot }}</span>
          <span v-if="shots.length > 1" class="kc-lb-n">{{ lbIdx + 1 }} / {{ shots.length }}</span>
          <a v-if="lbShot.url" class="kc-lb-src" :href="lbShot.url" target="_blank" rel="noopener noreferrer">截图出处：{{ lbShot.label }}</a>
        </div>
        <button v-if="shots.length > 1" type="button" class="kc-lb-nav prev" aria-label="上一张" @click="lbStep(-1)">
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button v-if="shots.length > 1" type="button" class="kc-lb-nav next" aria-label="下一张" @click="lbStep(1)">
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      </template>
      <button ref="lbX" type="button" class="kc-lb-x" aria-label="关闭大图" @click="closeLb">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3.5 3.5 9 9m0-9-9 9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
      </button>
    </dialog>
  </div>
</template>

<style scoped>
/* ---- 地图切换 ---- */
.kc-tabs {
  display: flex;
  gap: var(--sp-2);
  margin: var(--sp-4) 0;
  overflow-x: auto;
  scroll-snap-type: x proximity;
  scrollbar-width: none;
  padding-bottom: 2px;
}
.kc-tabs::-webkit-scrollbar { display: none; }
.kc-tab {
  flex: none;
  scroll-snap-align: start;
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  min-height: 40px;
  padding: 8px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-pill);
  background: var(--card);
  color: var(--dim);
  font-size: var(--fs-sm);
  cursor: pointer;
  white-space: nowrap;
  transition: color var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease), background var(--t-fast) var(--ease);
}
.kc-tab:hover { border-color: var(--line-hover); color: var(--tx); }
.kc-tab.on { border-color: var(--accent); color: var(--accent); background: var(--accent-bg); }
.kc-tab-n,
.kc-tab-done { font-family: var(--mono); font-size: var(--fs-2xs); }
.kc-tab-n { color: var(--faint); }
.kc-tab.on .kc-tab-n { color: var(--accent); }
.kc-tab-done { color: var(--ok); }

/* ---- 两栏：窄屏单列（地图在上），≥900px 左地图吸顶 + 右清单 ---- */
.kc-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
@media (min-width: 900px) {
  .kc-body { grid-template-columns: minmax(0, 1fr) 380px; }
  .kc-map-col { position: sticky; top: var(--sp-4); }
}

/* ---- 地图图框与查看器 ---- */
.kc-frame {
  margin: 0;
  background: var(--deep);
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  overflow: hidden;
}
.kc-vp {
  position: relative;
  display: grid;
  place-items: center;
  /* 高度跟着当前地图的宽高比走（行内 aspect-ratio），整图视图上下不留黑边；过矮或过高由 min / max 兜底。
     宽高比会把 min-height / max-height 换算成对宽度的约束（横图被撑宽、竖图被压窄），显式写死宽度才不会 */
  width: 100%;
  min-width: 0;
  max-width: 100%;
  min-height: 320px;
  max-height: 56vh;
  overflow: hidden;
  touch-action: none; /* 地图区域的手势全部交给查看器：单指拖拽是平移而不是滚页 */
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
}
@media (min-width: 900px) {
  /* 桌面端地图吸顶，视口可以高一些：竖版地图少留黑边，横版地图铺满栏宽 */
  .kc-vp { min-height: 360px; max-height: clamp(360px, 72vh, 680px); }
}
.kc-vp.dragging { cursor: grabbing; }
.kc-vp:focus-visible { outline-offset: -3px; }
.kc-plane { position: relative; transform-origin: 0 0; will-change: transform; }
.kc-plane.anim { transition: transform .3s var(--ease); }
.kc-img {
  display: block;
  width: 100%;
  height: 100%;
  opacity: 0;
  transition: opacity var(--t-slow) var(--ease);
  -webkit-user-drag: none;
}
.kc-img.ld { opacity: 1; }
.kc-cap {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: 6px 6px 6px 12px;
  border-top: 1px solid var(--line2);
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.kc-cap-note { flex: 1; min-width: 0; }
.kc-cap-op { flex: none; font-family: var(--mono); }
/* 触屏没有滚轮和双击，窄窗口也放不下：操作提示只在桌面宽度的鼠标环境显示 */
@media (max-width: 899px), (hover: none) and (pointer: coarse) {
  .kc-cap-op { display: none; }
}

/* 点位按钮：锚在 (x, y) 上的零尺寸盒子，圆点与名称从锚点绝对定位——圆点圆心恒在坐标点上
   （名称长短不参与定位）；整盒跟着底图缩放，再用 --inv 反向缩放，屏幕上大小恒定。
   --dx/--dy 是压盖时的错开量（屏幕像素），同样先乘 --inv 抵消底图的缩放 */
.kc-mk {
  position: absolute;
  width: 0;
  height: 0;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
  transform: translate(calc(var(--dx, 0px) * var(--inv, 1)), calc(var(--dy, 0px) * var(--inv, 1))) scale(var(--inv, 1));
  transform-origin: 0 0;
  color: var(--lv5);
  transition: opacity var(--t-fast) var(--ease);
}
.kc-mk.hide { opacity: .16; pointer-events: none; }
/* 选中的点位压在最上层，不被相邻点位盖住 */
.kc-mk.on { z-index: 2; }
/* 图层做缩放动画时，反向缩放与错开量沿同一条曲线过渡，点位在屏幕上的大小和位置才不会先跳一下 */
.kc-plane.anim .kc-mk { transition: transform .3s var(--ease), opacity var(--t-fast) var(--ease); }
/* 零尺寸盒子画不出焦点环，环画在圆点上 */
.kc-mk:focus-visible { outline: none; }
.kc-mk-dot {
  position: absolute;
  left: -11px;
  top: -11px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--lv5);
  color: #1a1408;
  font: 700 12px/1 var(--mono);
  box-shadow: 0 0 0 2px var(--bg), 0 2px 8px rgba(0, 0, 0, .6);
  transition: transform var(--t-fast) var(--ease), box-shadow var(--t-fast) var(--ease), background var(--t-fast) var(--ease);
}
.kc-mk:focus-visible .kc-mk-dot { outline: 2px solid var(--accent); outline-offset: 2px; }
.kc-mk:hover .kc-mk-dot { transform: scale(1.18); }
.kc-mk.on .kc-mk-dot {
  transform: scale(1.25);
  box-shadow: 0 0 0 3px var(--bg), 0 0 0 5px var(--lv5), 0 0 18px rgba(227, 178, 94, .65);
}
.kc-mk.done .kc-mk-dot { background: var(--card2); color: var(--ok); box-shadow: 0 0 0 2px var(--bg), inset 0 0 0 1.5px var(--lv2); }
.kc-mk.done.on .kc-mk-dot { box-shadow: 0 0 0 3px var(--bg), 0 0 0 5px var(--lv2), inset 0 0 0 1.5px var(--lv2); }
.kc-mk-lb {
  position: absolute;
  left: 15px;
  top: 0;
  transform: translateY(-50%);
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  background: var(--scrim);
  color: var(--tx-strong);
  font-size: var(--fs-xs);
  line-height: 1.5;
  white-space: nowrap;
  opacity: 0;
  transition: opacity var(--t-fast) var(--ease);
  pointer-events: none;
}
/* 靠右的点位名称放到圆点左侧，否则整图视图下名称会被图框右缘裁掉 */
.kc-mk.flip .kc-mk-lb { left: auto; right: 15px; }
.kc-vp.zoomed .kc-mk-lb,
.kc-mk.on .kc-mk-lb,
.kc-mk:hover .kc-mk-lb { opacity: 1; }
.kc-mk.hide .kc-mk-lb { display: none; }

/* 缩放按钮放在图框底栏：叠在图上会挡住靠边角的点位 */
.kc-ctrl {
  flex: none;
  display: flex;
  gap: 2px;
  padding: 2px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.kc-ctrl button {
  min-width: 28px;
  height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--tx);
  font: 500 16px/1 var(--mono);
  cursor: pointer;
  transition: background var(--t-fast) var(--ease), opacity var(--t-fast) var(--ease);
}
.kc-ctrl button:hover { background: var(--lift); }
.kc-ctrl button:disabled { opacity: .4; cursor: default; background: transparent; }
.kc-ctrl .rst { font-family: var(--sans); font-size: var(--fs-xs); padding: 0 8px; }

/* ---- 右栏：进度 + 筛选 ---- */
.kc-side-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-2) var(--sp-3);
  margin-bottom: var(--sp-3);
}
.kc-prog { display: flex; align-items: center; gap: var(--sp-2); font-family: var(--mono); font-size: var(--fs-xs); color: var(--dim); }
.kc-bar { flex: none; width: 72px; height: 4px; border-radius: 2px; background: var(--line); overflow: hidden; }
.kc-bar i { display: block; height: 100%; background: var(--ok); transition: width var(--t-med) var(--ease); }
.seg {
  display: inline-flex;
  padding: 2px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.seg button {
  min-height: 32px;
  padding: 4px 12px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--dim);
  font-size: var(--fs-sm);
  cursor: pointer;
  transition: background var(--t-fast) var(--ease), color var(--t-fast) var(--ease);
}
.seg button:hover { color: var(--tx); }
.seg button.on { background: var(--card2); color: var(--tx-strong); }

/* ---- 详情卡 ---- */
.kc-detail {
  margin-bottom: var(--sp-3);
  padding: var(--sp-4);
  background: var(--card);
  border: 1px solid var(--accent-dim);
  border-radius: var(--radius-lg);
}
.kc-kicker { margin: 0 0 2px; font-family: var(--mono); font-size: var(--fs-2xs); letter-spacing: .06em; color: var(--faint); }
.kc-title { margin: 0 0 var(--sp-2); font-size: var(--fs-lg); color: var(--tx-strong); }
.kc-desc-full { margin: 0; color: var(--tx); }
.kc-actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin-top: var(--sp-4); }
.kc-btn {
  display: inline-flex;
  align-items: center;
  min-height: 40px;
  padding: 6px 16px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--card2);
  color: var(--tx);
  font-size: var(--fs-sm);
  text-decoration: none;
  cursor: pointer;
  transition: background var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease), transform var(--t-fast) var(--ease);
}
.kc-btn:hover { border-color: var(--line-hover); background: var(--lift); }
.kc-btn:active { transform: translateY(1px); }
.kc-btn.primary { border-color: var(--accent-dim); background: var(--accent-bg); color: var(--accent); }
.kc-btn.primary:hover { background: var(--accent-soft); border-color: var(--accent-dim); }

/* ---- 详情卡里的截图：六等分网格，一张占满、两张各半、三张时近景占满一行 ---- */
.kc-shots { margin: var(--sp-4) 0 0; }
.kc-shot-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 6px; }
.kc-shot { grid-column: span 3; }
.kc-shot-grid.n1 .kc-shot { grid-column: span 6; }
.kc-shot-grid.n3 .kc-shot:first-child { grid-column: span 6; }
.kc-shot {
  display: block;
  aspect-ratio: 4 / 3;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--deep);
  cursor: zoom-in;
  transition: border-color var(--t-fast) var(--ease);
}
.kc-shot-grid.n1 .kc-shot,
.kc-shot-grid.n3 .kc-shot:first-child { aspect-ratio: 16 / 10; }
.kc-shot:hover { border-color: var(--accent); }
.kc-shot img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  opacity: 0;
  transition: opacity var(--t-slow) var(--ease);
}
.kc-shot img.ld { opacity: 1; }
.kc-shot-cap {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 2px var(--sp-3);
  margin-top: 6px;
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.kc-shot-cap a { color: var(--dim); text-decoration: underline; text-decoration-color: var(--line-hover); text-underline-offset: 3px; transition: color var(--t-fast) var(--ease); }
.kc-shot-cap a:hover { color: var(--accent); }

/* ---- 截图大图：原生 dialog 铺满视口，点背幕（点击落在 dialog 自身）关闭 ---- */
.kc-lb {
  position: fixed;
  inset: 0;
  width: 100vw;
  max-width: none;
  height: 100vh;
  height: 100dvh;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--tx);
  overflow: hidden;
}
.kc-lb[open] {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-3);
}
.kc-lb::backdrop { background: rgba(6, 8, 11, .93); }
.kc-lb-img {
  display: block;
  max-width: 92vw;
  max-height: calc(100vh - 124px);
  max-height: calc(100dvh - 124px);
  object-fit: contain;
  border-radius: var(--radius-sm);
  background: var(--deep);
  opacity: 0;
  transition: opacity var(--t-slow) var(--ease);
}
.kc-lb-img.ld { opacity: 1; }
.kc-lb-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px var(--sp-3);
  max-width: 92vw;
  padding: 6px 12px;
  border-radius: var(--radius-pill);
  background: var(--scrim);
  color: var(--dim);
  font-size: var(--fs-xs);
}
.kc-lb-t { color: var(--tx-strong); }
.kc-lb-n { font-family: var(--mono); }
.kc-lb-src { color: var(--dim); text-decoration: underline; text-decoration-color: var(--line-hover); text-underline-offset: 3px; }
.kc-lb-src:hover { color: var(--accent); }
.kc-lb-nav,
.kc-lb-x {
  position: absolute;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid var(--glass-line);
  border-radius: 50%;
  background: var(--scrim);
  color: var(--tx);
  cursor: pointer;
  transition: background var(--t-fast) var(--ease), color var(--t-fast) var(--ease);
}
.kc-lb-nav:hover,
.kc-lb-x:hover { background: var(--lift); color: var(--accent); }
.kc-lb-x { top: max(14px, env(safe-area-inset-top)); right: 14px; }
.kc-lb-nav { top: 50%; translate: 0 -50%; }
.kc-lb-nav.prev { left: 10px; }
.kc-lb-nav.next { right: 10px; }
/* 开合过渡（渐进增强），写法同站内快捷跳转面板 */
@supports (transition: opacity 0.25s allow-discrete) {
  .kc-lb,
  .kc-lb::backdrop {
    opacity: 0;
    transition: opacity var(--t-panel) var(--ease), display var(--t-panel) allow-discrete, overlay var(--t-panel) allow-discrete;
  }
  .kc-lb[open],
  .kc-lb[open]::backdrop { opacity: 1; }
  @starting-style {
    .kc-lb[open],
    .kc-lb[open]::backdrop { opacity: 0; }
  }
}

/* ---- 清单 ---- */
.kc-list { list-style: none; display: flex; flex-direction: column; gap: var(--sp-2); }
.kc-row {
  display: flex;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  transition: border-color var(--t-med) var(--ease), opacity var(--t-med) var(--ease);
}
.kc-row:hover { border-color: var(--line-hover); }
.kc-row.active { border-color: var(--accent); }
.kc-row.done { opacity: .72; }
.kc-row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  gap: var(--sp-3);
  padding: 12px 12px 12px 14px;
  border: 0;
  background: none;
  color: inherit;
  text-align: left;
  cursor: pointer;
  align-items: flex-start;
  font-size: var(--fs-md);
  line-height: var(--lh-body);
}
.kc-num {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  margin-top: 2px;
  border-radius: 50%;
  background: var(--lv5);
  color: #1a1408;
  font: 700 12px/1 var(--mono);
}
.kc-row.done .kc-num { background: var(--card2); color: var(--ok); box-shadow: inset 0 0 0 1.5px var(--lv2); }
.kc-row-body { display: flex; flex-direction: column; min-width: 0; }
.kc-row-t { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px var(--sp-2); }
.kc-spot { color: var(--tx-strong); font-weight: 600; }
.kc-area { color: var(--faint); font-size: var(--fs-xs); }
.kc-desc {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin-top: 2px;
  color: var(--dim);
  font-size: var(--fs-sm);
}
.kc-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.kc-tag {
  padding: 1px 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-pill);
  color: var(--faint);
  font-size: var(--fs-2xs);
  line-height: 1.6;
}
.kc-tag.req { color: var(--warn); border-color: rgba(227, 178, 94, .4); }
.kc-done {
  flex: none;
  width: 52px;
  border: 0;
  border-left: 1px solid var(--line2);
  background: none;
  color: var(--faint);
  font-size: var(--fs-xs);
  cursor: pointer;
  transition: background var(--t-fast) var(--ease), color var(--t-fast) var(--ease);
}
.kc-done:hover { background: var(--lift); color: var(--tx); }
.kc-done.on { color: var(--ok); }
.kc-empty {
  padding: var(--sp-6) var(--sp-4);
  border: 1px dashed var(--line);
  border-radius: var(--radius-lg);
  color: var(--dim);
  text-align: center;
}

/* ---- 页脚说明 ---- */
.kc-foot {
  margin-top: var(--sp-5);
  padding-top: var(--sp-4);
  border-top: 1px solid var(--line2);
  color: var(--faint);
  font-size: var(--fs-sm);
}
.kc-foot p { margin: 0 0 var(--sp-2); }
.kc-foot a { color: var(--dim); text-decoration: underline; text-decoration-color: var(--line-hover); text-underline-offset: 3px; transition: color var(--t-fast) var(--ease); }
.kc-foot a:hover { color: var(--accent); }

@media (prefers-reduced-motion: reduce) {
  .kc-tab, .kc-img, .kc-mk, .kc-mk-dot, .kc-mk-lb, .kc-ctrl button, .seg button, .kc-bar i,
  .kc-btn, .kc-row, .kc-done, .kc-foot a,
  .kc-shot, .kc-shot img, .kc-shot-cap a, .kc-lb-img, .kc-lb-nav, .kc-lb-x { transition: none; }
  .kc-lb, .kc-lb::backdrop { transition: none; }
  .kc-plane.anim { transition: none; }
  .kc-plane.anim .kc-mk { transition: none; }
  .kc-btn:active { transform: none; }
}
</style>
