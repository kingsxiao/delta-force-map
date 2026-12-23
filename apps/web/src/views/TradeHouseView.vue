<script setup>
/* TradeHouseView — 交易行全览（复刻自 moligod「交易行」）
   数据：public/market/tradehouse.json（server/market/tradehouse.mjs 落盘，
   上游 moligod trade-house-snapshot，AES-256-GCM 公开传输编码在服务端解码）。
   全市场 ~1750 件的现价 / 昨日均价 / 7 日区间浏览：品类 segmented +
   子品类 chips + 品级筛选 + 只看有价开关 + 搜索 + 排序 + 分页（120/页，避免 1700+ 行 DOM）。
   24h% = 现价 / 昨日均价 − 1（昨日均价是滚动窗口均值，作涨跌参照）。 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import SkeletonView from '../components/SkeletonView.vue'
import { imgReady, hideImg } from '../composables/imgReady'
import { useSnapshotFeed } from '../composables/useSnapshotFeed'
import { fmt, pct, gradeVar } from '../utils/format.js'
import { picThumb } from '@shared/js/marketMeta.js'

const rootEl = ref(null)
let prevTitle = ''

const {
  market, loadState, loadError, refreshing,
  load,
} = useSnapshotFeed(`${import.meta.env.BASE_URL}market/tradehouse.json`, {
  events: ['tradehouse'],
  syntaxError: '交易行数据格式异常，请稍后重试',
  successTip: false,
})

const items = computed(() => market.value?.items || [])

/* ---------- 筛选 / 排序 / 分页 ---------- */
const PAGE_SIZE = 120
const CATS = [
  { v: 'all', label: '全部' },
  { v: 'ammo', label: '子弹' },
  { v: 'acc', label: '配件' },
  { v: 'gun', label: '枪械' },
  { v: 'props', label: '物品' },
  { v: 'protect', label: '防具' },
]
const SORTS = [
  { v: 'current', label: '现价', dir: 'desc' },
  { v: 'chg24h', label: '24h 涨跌', dir: 'desc' },
  { v: 'sevenLow', label: '7日低位', dir: 'asc' },
  { v: 'grade', label: '品级', dir: 'desc' },
]
/* grade 取 -1 表示「全部」，0 专表示「无品级」（枪械本体等）；pricedOnly 是筛选条的「只看有价」开关 */
const state = reactive({ cat: 'all', sub: 'all', grade: -1, q: '', sort: 'current', dir: 'desc', page: 0, pricedOnly: false })
const pageRef = ref(0)

/* 子类 chip（验收 V3）：slug→中文直接取数据自带的 categoryCn——快照里它与
   subcategory 一一对应（collection→收集品、accBarrel→枪管、mandel→曼德尔砖），
   不必手维护映射表；口径类名（5.45x39mm 等）保留原文即通。缺 cn 回退显 slug */
const subs = computed(() => {
  const m = new Map()
  for (const it of items.value) {
    if (state.cat !== 'all' && it.category !== state.cat) continue
    const s = it.subcategory
    if (!s || s === '-') continue
    const e = m.get(s)
    if (e) e.n++
    else m.set(s, { v: s, n: 1, cn: it.categoryCn || '' })
  }
  return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 24)
})

function setCat(c) {
  state.cat = c
  state.sub = 'all'
  state.page = 0
}
function onSort(v) {
  const def = SORTS.find((s) => s.v === v)
  if (state.sort !== v) {
    state.sort = v
    state.dir = def.dir
  } else {
    state.dir = state.dir === 'asc' ? 'desc' : 'asc'
  }
  state.page = 0
}
/* 排序表头（th tabindex+keydown，web-trade-3）：方向语义交给 aria-sort 承载，
   ↓/↑ 是裸文本字符、读屏播报不稳定，只作视觉装饰（模板里 aria-hidden 包裹） */
const ariaSort = (v) => (state.sort === v ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none')
const sortArrow = (v) => (state.sort === v ? (state.dir === 'asc' ? '↑' : '↓') : '')

const chgOf = (it) =>
  it.current > 0 && it.yesterdayAvg > 0 ? it.current / it.yesterdayAvg - 1 : null

/* 有效价：只有大于 0 的有限数才是价格，上游回的 0 与缺失值一律归一成 null；
   交给排序里的 num 后落到方向感知的哨兵上，升序降序都排在队尾 */
const priceOf = (x) => (Number.isFinite(x) && x > 0 ? x : null)

const filtered = computed(() => {
  let list = items.value
  if (state.cat !== 'all') list = list.filter((i) => i.category === state.cat)
  if (state.sub !== 'all') list = list.filter((i) => i.subcategory === state.sub)
  if (state.grade >= 0) list = list.filter((i) => i.grade === state.grade)
  if (state.pricedOnly) list = list.filter((i) => i.current > 0)
  const q = state.q.trim().toLowerCase()
  if (q) list = list.filter((i) => i.name.toLowerCase().includes(q) || (i.alias || '').toLowerCase().includes(q))
  const num = (x) => (Number.isFinite(x) ? x : state.dir === 'asc' ? Infinity : -Infinity)
  const m = state.dir === 'asc' ? 1 : -1
  const sorters = {
    current: (a, b) => (num(priceOf(a.current)) - num(priceOf(b.current))) * m,
    chg24h: (a, b) => (num(chgOf(a)) - num(chgOf(b))) * m,
    sevenLow: (a, b) => (num(priceOf(a.sevenDayLow)) - num(priceOf(b.sevenDayLow))) * m,
    grade: (a, b) => (num(a.grade) - num(b.grade)) * m,
  }
  return [...list].sort(sorters[state.sort] || sorters.current)
})
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / PAGE_SIZE)))
const pageItems = computed(() => {
  const p = Math.min(state.page, pageCount.value - 1)
  return filtered.value.slice(p * PAGE_SIZE, p * PAGE_SIZE + PAGE_SIZE)
})
function goPage(d) {
  state.page = Math.min(pageCount.value - 1, Math.max(0, state.page + d))
}
/* 一键清筛选（空态行入口，对齐 CraftView）：筛掉所有过滤条件回全量视图，分页同步归零 */
function clearFilters() {
  state.cat = 'all'
  state.sub = 'all'
  state.grade = -1
  state.pricedOnly = false
  state.q = ''
  state.page = 0
}

const chgCls = (c) => (c == null ? 'dim' : c > 0 ? 'up' : c < 0 ? 'down' : 'dim')
/* 7 日区间位置（0=贴低 1=贴高）：现价在 [7dLow, 7dHigh] 的分位 */
const rangePos = (it) => {
  if (!(it.current > 0) || !(it.sevenDayHigh > it.sevenDayLow)) return null
  return Math.min(1, Math.max(0, (it.current - it.sevenDayLow) / (it.sevenDayHigh - it.sevenDayLow)))
}

const updatedLabel = computed(() => {
  const v = String(market.value?.version || '')
  return v.length === 12 ? `${v.slice(4, 6)}-${v.slice(6, 8)} ${v.slice(8, 10)}:${v.slice(10, 12)}` : ''
})

/* 本页无级联入场：120/页分页换行会让新 .reveal 行卡在透明态（IO 批次不随
   分页重挂），页级淡入已由路由过渡承担 */

onMounted(() => {
  prevTitle = document.title
  document.title = '三角洲行动 · 交易行全览'
})
onBeforeUnmount(() => {
  document.title = prevTitle
})
</script>

<template>
  <div ref="rootEl" class="wrap page">
    <header class="compact-head">
      <h1>交易行全览</h1>
      <p v-if="market" class="meta" :title="`数据版本 ${market.version}`">
        全市场 {{ market.stats.total }} 件（有价 {{ market.stats.priced }}） · 更新于 {{ updatedLabel }}
      </p>
    </header>

    <Transition name="swap" mode="out-in">
      <div v-if="loadState === 'loading'" key="loading" class="state-root sk-hold">
        <SkeletonView variant="table" :rows="10" />
      </div>
      <div v-else-if="loadState === 'empty'" key="empty" class="state-root">
        <div class="state-card">
          <p>还没有交易行数据。</p>
          <p class="dim">快照正在准备中，稍后再来看看。</p>
          <button class="retry" :disabled="refreshing" @click="load()">重试</button>
        </div>
      </div>
      <div v-else-if="loadState === 'error'" key="error" class="state-root">
        <div class="state-card">
          <p>交易行数据加载失败：{{ loadError }}</p>
          <button class="retry" :disabled="refreshing" @click="load()">重试</button>
        </div>
      </div>
      <div v-else key="ready" class="state-root">
        <!-- 筛选条：品类 segmented + 子品类 chips + 品级 + 只看有价 + 搜索 -->
        <div class="ctl-bar" role="group" aria-label="筛选">
          <div class="seg" role="tablist" aria-label="品类">
            <button
              v-for="c in CATS" :key="c.v" type="button" role="tab"
              class="seg-btn" :class="{ on: state.cat === c.v }"
              :aria-selected="state.cat === c.v"
              @click="setCat(c.v)"
            >{{ c.label }}</button>
          </div>
          <div v-if="subs.length" class="sub-chips" role="group" aria-label="子品类">
            <button class="chip press" :class="{ on: state.sub === 'all' }" type="button" @click="state.sub = 'all'; state.page = 0">全部子类</button>
            <button
              v-for="e in subs" :key="e.v" type="button"
              class="chip press" :class="{ on: state.sub === e.v }"
              @click="state.sub = state.sub === e.v ? 'all' : e.v; state.page = 0"
            >{{ e.cn || e.v }} <span class="chip-n">{{ e.n }}</span></button>
          </div>
          <div class="ctl-row">
            <label class="grade-sel">
              品级
              <select v-model.number="state.grade" @change="state.page = 0">
                <option :value="-1">全部</option>
                <option v-for="g in [7, 6, 5, 4, 3, 2, 1]" :key="g" :value="g">{{ g }} 级</option>
                <option :value="0">无品级</option>
              </select>
            </label>
            <button class="chip press" :class="{ on: state.pricedOnly }" type="button" :aria-pressed="state.pricedOnly" @click="state.pricedOnly = !state.pricedOnly; state.page = 0">只看有价</button>
            <input v-model="state.q" class="search" type="search" placeholder="搜索物品名…" aria-label="搜索物品名" @input="state.page = 0">
            <span class="dim count">命中 {{ filtered.length }} 件</span>
          </div>
        </div>

        <!-- 榜单 -->
        <div class="tbl-scroll">
          <table class="tbl">
            <thead>
              <tr>
                <th>物品</th>
                <!-- 可排序 th 键盘可达（web-trade-3）：th 原生不进 Tab 序，补 tabindex +
                     enter/space 两个激活键（space 需 .prevent 防页滚动）；激活方向由
                     aria-sort 播报，↓/↑ 箭头仅视觉装饰（aria-hidden） -->
                <th
                  class="num sortable" tabindex="0" :aria-sort="ariaSort('grade')"
                  @click="onSort('grade')" @keydown.enter.prevent="onSort('grade')" @keydown.space.prevent="onSort('grade')"
                >品级</th>
                <th
                  class="num sortable" tabindex="0" :aria-sort="ariaSort('current')"
                  @click="onSort('current')" @keydown.enter.prevent="onSort('current')" @keydown.space.prevent="onSort('current')"
                >现价 <span aria-hidden="true">{{ sortArrow('current') }}</span></th>
                <th class="num">昨日均价</th>
                <th
                  class="num sortable" tabindex="0" :aria-sort="ariaSort('chg24h')"
                  @click="onSort('chg24h')" @keydown.enter.prevent="onSort('chg24h')" @keydown.space.prevent="onSort('chg24h')"
                >24h <span aria-hidden="true">{{ sortArrow('chg24h') }}</span></th>
                <th class="num">7 日区间位置</th>
                <th
                  class="num sortable" tabindex="0" :aria-sort="ariaSort('sevenLow')"
                  @click="onSort('sevenLow')" @keydown.enter.prevent="onSort('sevenLow')" @keydown.space.prevent="onSort('sevenLow')"
                >7日低 <span aria-hidden="true">{{ sortArrow('sevenLow') }}</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="it in pageItems" :key="it.objectId + it.name">
                <td>
                  <span class="it-cell">
                    <span class="icw" :style="{ '--gd': gradeVar(it.grade) }">
                      <!-- 首字占位常驻底层（验收 V2）：图床加载失败（hideImg 隐藏 img）
                           或加载中（未淡入）都露出它，替代品级色空框；图到位后淡入覆盖 -->
                      <span class="ic-fb" aria-hidden="true">{{ it.name.slice(0, 1) }}</span>
                      <img v-if="it.pic" class="ic" :src="picThumb(it.pic, 96)" alt="" loading="lazy" decoding="async" @load="imgReady" @error="hideImg">
                    </span>
                    <span class="it-name">
                      <span class="it-title">{{ it.name }}</span>
                      <!-- 只显 categoryCn（子类级中文词）：尾缀英文 slug 与中文重复且
                           会让窄屏类别行折成两行、行高不齐（验收 V4） -->
                      <span class="it-sub dim">{{ it.categoryCn || it.category }}</span>
                    </span>
                  </span>
                </td>
                <!-- 0 级（无品级）与缺失一样显示「—」，与品级下拉里的「无品级」档同一口径 -->
                <td class="num"><span class="grade-dot" :style="{ color: gradeVar(it.grade) }">{{ it.grade > 0 ? it.grade : '—' }}</span></td>
                <!-- 现价为 0 表示上游没有给出价格，不是 0 元的物品：归一到 fmt 的「—」分支，
                     与同行昨日均价、7 日低两列的口径一致（排序同样把 0 当作无价排在队尾） -->
                <td class="num strong">{{ fmt(it.current > 0 ? it.current : null) }}</td>
                <!-- 0 不是有效价（无快照）：归一到 fmt 的「—」分支，与同行 24h/区间列口径拉齐（验收 V3） -->
                <td class="num dim">{{ fmt(it.yesterdayAvg > 0 ? it.yesterdayAvg : null) }}</td>
                <td class="num" :class="chgCls(chgOf(it))">{{ pct(chgOf(it)) }}</td>
                <td class="num">
                  <span v-if="rangePos(it) != null" class="range" :title="`7日 ${fmt(it.sevenDayLow)} ~ ${fmt(it.sevenDayHigh)}`">
                    <span class="range-bar"><span class="range-dot" :style="{ left: `${(rangePos(it) * 100).toFixed(0)}%` }"></span></span>
                  </span>
                  <span v-else class="dim">—</span>
                </td>
                <td class="num dim">{{ fmt(it.sevenDayLow > 0 ? it.sevenDayLow : null) }}</td>
              </tr>
              <!-- 筛选/搜索无命中占位（web-trade-4）：否则只剩孤表头，唯一线索是
                   筛选条角落的「命中 0 件」；给占位文案 + 一键清除入口（对齐 CraftView） -->
              <tr v-if="!filtered.length">
                <td colspan="7" class="empty-cell">没有符合当前筛选的物品　<button class="retry" @click="clearFilters">清除全部筛选</button></td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- 分页 -->
        <div class="pager" v-if="pageCount > 1">
          <button class="pg-btn" type="button" :disabled="state.page === 0" @click="goPage(-1)">‹ 上一页</button>
          <span class="dim pg-label">第 {{ state.page + 1 }} / {{ pageCount }} 页</span>
          <button class="pg-btn" type="button" :disabled="state.page >= pageCount - 1" @click="goPage(1)">下一页 ›</button>
        </div>

        <p class="dim foot-note">价格与区间为上游（moligod 交易行快照）分钟级透传；「昨日均价」是滚动 24h 窗口，作涨跌参照而非整日均价。</p>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* ---------- 空 / 错态卡片（web-trade-1）：模板引用 .state-card/.retry 但本页 scoped
   一直漏定义，scoped 隔离使姊妹页同名规则帮不上忙——加载失败时文案裸排页面底色、
   重试是浏览器默认按钮。规格拷自 MarketRadarView（accent 底 + accent-dim 描边 +
   虚线卡片面），与全站空错态同语汇；.state-root 外距与 loading 骨架 .sk-hold 同节奏，
   ready 切换时垂直位置稳定 ---------- */
.state-root { margin: var(--sp-5) 0 var(--sp-4); }
.state-card {
  background: var(--card); border: 1px dashed var(--line2); border-radius: var(--radius);
  padding: var(--sp-6); color: var(--tx); margin: var(--sp-4) 0;
}
/* 空态副文案降级：两行等权重渲染会主次塌掉（同雷达/制造页口径） */
.state-card .dim { color: var(--faint); font-size: var(--fs-sm); }
.retry {
  background: var(--accent-bg); color: var(--accent); border: 1px solid var(--accent-dim);
  border-radius: var(--radius); padding: 6px 18px; cursor: pointer; font-size: var(--fs-sm);
  transition: background-color var(--t-med) var(--ease), transform var(--t-fast) var(--ease);
}
.retry:hover { background: var(--accent-soft); }
.retry:active { background: var(--accent-soft); transform: scale(.98); }
/* 重试进行中（refreshing）：禁用 + 变淡——点下去要有「已受理」回声，防连点空转 */
.retry:disabled { opacity: .45; cursor: default; }
/* 筛选无命中占位行（web-trade-4，对齐 CraftView） */
.empty-cell { text-align: center; color: var(--dim); padding: var(--sp-6) 0; }

.ctl-bar { display: flex; flex-direction: column; gap: var(--sp-3); margin-bottom: var(--sp-4); }
.seg { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.seg-btn {
  padding: 6px 14px; min-height: 36px; background: var(--card); border: 1px solid var(--line);
  border-radius: 999px; color: var(--dim); font-size: var(--fs-sm); cursor: pointer;
  transition: color var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease);
}
.seg-btn:hover { color: var(--tx); border-color: var(--line-hover); }
.seg-btn.on { color: var(--accent); border-color: var(--accent); }
.sub-chips { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
/* 子类 chip 对齐全站规格（web-trade-2）：--card 底 + 胶囊 + hover/active 反馈 +
   过渡含 transform（配合模板挂的 .press 按压回声，motion.css 约定调用方自带
   transition 且列表含 transform）；4px 12px 的内距把触屏命中从 23px 抬过 24px
   基线，下方 coarse 再增高 */
.chip {
  display: inline-flex; align-items: center; gap: 6px;
  background: var(--card); border: 1px solid var(--line); border-radius: var(--radius-pill);
  color: var(--dim); font-size: var(--fs-xs); padding: 4px 12px; cursor: pointer;
  transition: color var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease),
    background-color var(--t-fast) var(--ease), transform var(--t-fast) var(--ease);
}
/* 按下同 hover（置于 .on 之前——选中项按下保持选中观感） */
.chip:hover,
.chip:active { color: var(--tx); border-color: var(--line-hover); }
.chip.on { color: var(--accent); border-color: var(--accent-dim); background: var(--accent-bg); }
.chip-n { color: var(--faint); font-family: var(--mono); font-size: var(--fs-2xs); }
/* 触屏（粗指针）chip 增高：真实内距而非负 inset 垫层——chips 间 gap 仅 8px，
   垫层会互相叠命中区；~32px 跨过 WCAG 24px 基线，桌面密度不变（对齐弹药页） */
@media (pointer: coarse) {
  .chip { padding: 8px 14px; }
}
.ctl-row { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; }
.grade-sel { display: inline-flex; align-items: center; gap: 6px; color: var(--dim); font-size: var(--fs-sm); }
.grade-sel select, .search {
  background: var(--card); border: 1px solid var(--line); border-radius: var(--radius);
  color: var(--tx); padding: 7px 10px; font-size: var(--fs-sm);
}
.search { flex: 1; min-width: 160px; max-width: 280px; }
.count { font-size: var(--fs-xs); margin-left: auto; }

/* 榜单表横向滚动容器（trade#1）：表 min-content ~740px，手机 360–430px 视口必溢出，
   姊妹页（radar/craft/ammo）各在 scoped 定义了本类、本页此前漏拷——把整页撑出横向
   滚动。边框/圆角与三页表框一并对齐，窄屏滚动范围收在这只容器内 */
.tbl-scroll {
  overflow-x: auto;
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

/* 移动端窄屏（≤680，全站 --bp-mobile 同断点）：7 列表 min-content ~740px 远超
   手机视口，横滚时现价列被右缘裁掉末位、右 4 列整列在视口外（视觉验收 V2）——
   隐藏价格考古 3 列（昨日均价 / 7 日区间 / 7 日低），只留决策必需的
   物品 / 品级 / 现价 / 24h；fixed 布局 + 数字列定宽让物品名走 ellipsis 收缩，
   表宽恒等于容器宽，360–430 窄屏零横向滚动、现价永远完整 */
@media (max-width: 680px) {
  .tbl { table-layout: fixed; }
  .tbl th:nth-child(4), .tbl td:nth-child(4),
  .tbl th:nth-child(6), .tbl td:nth-child(6),
  .tbl th:nth-child(7), .tbl td:nth-child(7) { display: none; }
  /* 列宽再分配（验收 V4）：内距 10→6 + 数字列收紧——现价 88 / 24h 64 配 6px 内距，
     内容区与上轮 96 / 72 配 10px 等宽（76 / 52px，实测容纳最大值不裁位），
     省出的宽全给物品列：名称文本区 ~114px ≈ 8 个汉字，常见全名不再触发省略号 */
  .tbl th, .tbl td { padding-inline: 6px; }
  .tbl th:nth-child(2) { width: 38px; }
  .tbl th:nth-child(3) { width: 88px; }
  .tbl th:nth-child(5) { width: 64px; }
  /* 图标同步缩 32：名称列再多让 8px，与品级列同重不喧宾 */
  .icw { width: 32px; height: 32px; }
  .ic { max-width: 24px; max-height: 24px; }
  .it-cell { gap: 8px; }
}

.it-cell { display: flex; align-items: center; gap: 10px; min-width: 0; }
.icw {
  flex: none; position: relative; width: 40px; height: 40px; border-radius: var(--radius-sm);
  background: var(--bg2); border: 1px solid color-mix(in srgb, var(--gd, var(--line)) 35%, transparent);
  display: inline-flex; align-items: center; justify-content: center;
}
/* 缺图占位（验收 V2）：常驻底层的首字块，与品级描边框组合——快照 pic 字段全有值，
   空框的真来源是图床加载失败（hideImg 把 img display:none）与加载中（opacity 0），
   两种态都会露出首字；load 成功后图片淡入覆盖。img 改绝对定位让占位沉底 */
.ic-fb {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  color: var(--dim); font-size: var(--fs-lg); font-weight: 600; user-select: none;
}
.ic { position: absolute; inset: 0; margin: auto; max-width: 32px; max-height: 32px; opacity: 0; transition: opacity var(--t-med) var(--ease); }
.ic.ld { opacity: 1; }
.it-name { display: flex; flex-direction: column; min-width: 0; }
.it-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tx); }
.it-sub { font-size: var(--fs-2xs); }
.strong { color: var(--tx-strong); font-weight: 600; }
.up { color: var(--ok); }
.down { color: var(--danger); }
.dim { color: var(--faint); }
.grade-dot { font-family: var(--mono); font-weight: 700; }

/* 7 日区间条：轨道 + 当前位置圆点 */
.range { display: inline-block; width: 96px; }
.range-bar { position: relative; display: block; height: 4px; border-radius: 2px; background: var(--bg2); border: 1px solid var(--line); }
.range-dot {
  position: absolute; top: 50%; width: 8px; height: 8px; border-radius: 50%;
  background: var(--accent); transform: translate(-50%, -50%); box-shadow: 0 0 6px var(--accent-dim);
}

.pager { display: flex; align-items: center; justify-content: center; gap: var(--sp-4); padding: var(--sp-4) 0; }
.pg-btn {
  padding: 8px 14px; background: var(--card); border: 1px solid var(--line); border-radius: var(--radius);
  color: var(--dim); cursor: pointer; font-size: var(--fs-sm);
}
.pg-btn:disabled { opacity: .4; cursor: default; }
.pg-btn:not(:disabled):hover { color: var(--tx); border-color: var(--line-hover); }
.pg-label { font-size: var(--fs-xs); }
.foot-note { font-size: var(--fs-xs); margin: var(--sp-3) 0 0; }
.sortable { cursor: pointer; user-select: none; }
.sortable:hover { color: var(--tx); }
/* th 可聚焦后（tabindex，web-trade-3）：键盘焦点态文字与 hover 态对齐，
   焦点环由全局 :focus-visible 提供 */
.sortable:focus { color: var(--tx); }

@media (prefers-reduced-motion: reduce) {
  .seg-btn, .chip, .pg-btn, .ic, .retry { transition: none; }
}
</style>
