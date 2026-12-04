<script setup>
/* QuartermasterView — 军需处兑换排行（差价高 = 值得换）
   数据：public/market/quartermaster.json（server/market/quartermaster.mjs 落盘，
   上游云马库 ammo-exchange 全量配方 ~155 条，账目为上游按交易行现价折算的
   成品：材料成本 + 13% 手续费 vs 产出市价 → estimatedProfit / profitRate）。
   页面口径：默认按利润率降序 + 默认只看正利润（「适合兑换的排行」的题眼），
   部门 / 产出类型 / 搜索可筛；点行展开材料明细（拿什么换）。 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import SkeletonView from '../components/SkeletonView.vue'
import { imgReady, hideImg } from '../composables/imgReady'
import { useSnapshotFeed } from '../composables/useSnapshotFeed'
import { fmt, fmtSigned, gradeVar } from '../utils/format.js'
import { picThumb } from '@shared/js/marketMeta.js'

const {
  market, loadState, loadError, refreshing,
  load,
} = useSnapshotFeed(`${import.meta.env.BASE_URL}market/quartermaster.json`, {
  events: ['quartermaster'],
  syntaxError: '军需处数据格式异常，请稍后重试',
  successTip: false,
})

let prevTitle = ''

const items = computed(() => market.value?.items || [])

/* ---------- 筛选 / 排序 ---------- */
const SORTS = [
  { v: 'profitRate', label: '利润率', dir: 'desc' },
  { v: 'estimatedProfit', label: '净利润', dir: 'desc' },
  { v: 'outputValue', label: '产出价值', dir: 'desc' },
  { v: 'materialCost', label: '材料成本', dir: 'asc' },
]
const state = reactive({ dept: 'all', type: 'all', profitOnly: true, q: '', sort: 'profitRate', dir: 'desc' })
const expanded = ref(new Set()) // 展开材料明细的行（recipe.id）

/* 部门 seg 与类型 chips 从数据聚合（上游新增部门/类型免改前端） */
const depts = computed(() => {
  const m = new Map()
  for (const it of items.value) {
    const d = it.department || '—'
    m.set(d, (m.get(d) || 0) + 1)
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => ({ v, n }))
})
const types = computed(() => {
  const m = new Map()
  for (const it of items.value) {
    const t = it.mainType || '—'
    m.set(t, (m.get(t) || 0) + 1)
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => ({ v, n }))
})

function setDept(d) { state.dept = d }
function setType(t) { state.type = state.type === t ? 'all' : t }
function onSort(v) {
  const def = SORTS.find((s) => s.v === v)
  if (state.sort !== v) {
    state.sort = v
    state.dir = def.dir
  } else {
    state.dir = state.dir === 'asc' ? 'desc' : 'asc'
  }
}
const ariaSort = (v) => (state.sort === v ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none')
const sortArrow = (v) => (state.sort === v ? (state.dir === 'asc' ? '↑' : '↓') : '')

const filtered = computed(() => {
  let list = items.value
  if (state.dept !== 'all') list = list.filter((i) => (i.department || '—') === state.dept)
  if (state.type !== 'all') list = list.filter((i) => (i.mainType || '—') === state.type)
  if (state.profitOnly) list = list.filter((i) => i.estimatedProfit != null && i.estimatedProfit > 0)
  const q = state.q.trim().toLowerCase()
  if (q) list = list.filter((i) => i.output.name.toLowerCase().includes(q) || (i.materials || []).some((m) => m.name.toLowerCase().includes(q)))
  const num = (x) => (Number.isFinite(x) ? x : state.dir === 'asc' ? Infinity : -Infinity)
  const m = state.dir === 'asc' ? 1 : -1
  const sorters = {
    profitRate: (a, b) => (num(a.profitRate) - num(b.profitRate)) * m,
    estimatedProfit: (a, b) => (num(a.estimatedProfit) - num(b.estimatedProfit)) * m,
    outputValue: (a, b) => (num(a.outputValue) - num(b.outputValue)) * m,
    materialCost: (a, b) => (num(a.materialCost) - num(b.materialCost)) * m,
  }
  return [...list].sort(sorters[state.sort] || sorters.profitRate)
})

function toggleExpand(id) {
  const next = new Set(expanded.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expanded.value = next
}
/* 一键清筛选（空态行入口，对齐 TradeHouse / CraftView） */
function clearFilters() {
  state.dept = 'all'
  state.type = 'all'
  state.profitOnly = false
  state.q = ''
}

/* 账目明细：净利 = 产出价值 − 手续费 − 材料成本（上游口径的原样展开） */
const profitCls = (r) => (r.estimatedProfit == null ? 'dim' : r.estimatedProfit > 0 ? 'up' : r.estimatedProfit < 0 ? 'down' : 'dim')
const updatedLabel = computed(() => {
  const v = String(market.value?.version || '')
  return v.length === 12 ? `${v.slice(4, 6)}-${v.slice(6, 8)} ${v.slice(8, 10)}:${v.slice(10, 12)}` : ''
})
const feeLabel = computed(() => {
  const f = market.value?.exchangeFeeRate
  return Number.isFinite(f) ? `${Math.round(f * 100)}%` : '—'
})

/* 展开行 / 空态行 colspan 按视口给 8（桌面）或 5（窄屏隐藏 3 列后）：
   fixed 布局里 display:none 的单元格会让后续单元格列对位跳位（390 视口实测
   净利润/利润率列全 0 宽叠印），colspan 必须与「有盒单元格数」一致才稳 */
const nCols = ref(8)
let nColsMq = null
const syncNCols = () => { nCols.value = nColsMq?.matches ? 5 : 8 }

onMounted(() => {
  prevTitle = document.title
  document.title = '三角洲行动 · 军需兑换'
  nColsMq = window.matchMedia('(max-width: 680px)')
  syncNCols()
  nColsMq.addEventListener('change', syncNCols)
})
onBeforeUnmount(() => {
  document.title = prevTitle
  nColsMq?.removeEventListener('change', syncNCols)
})
</script>

<template>
  <div class="wrap page">
    <header class="compact-head">
      <h1>军需处兑换排行</h1>
      <p v-if="market" class="meta" :title="`数据版本 ${market.version}`">
        {{ market.stats.total }} 条配方 · 正利润 {{ market.stats.profitable }} 条 · 兑换手续费 {{ feeLabel }} · 更新于 {{ updatedLabel }}
      </p>
    </header>

    <Transition name="swap" mode="out-in">
      <div v-if="loadState === 'loading'" key="loading" class="state-root sk-hold">
        <SkeletonView variant="table" :rows="10" />
      </div>
      <div v-else-if="loadState === 'empty'" key="empty" class="state-root">
        <div class="state-card">
          <p>还没有军需处配方数据。</p>
          <p class="dim">快照正在准备中，稍后再来看看。</p>
          <button class="retry" :disabled="refreshing" @click="load()">重试</button>
        </div>
      </div>
      <div v-else-if="loadState === 'error'" key="error" class="state-root">
        <div class="state-card">
          <p>军需处数据加载失败：{{ loadError }}</p>
          <button class="retry" :disabled="refreshing" @click="load()">重试</button>
        </div>
      </div>
      <div v-else key="ready" class="state-root">
        <p v-if="market.stale" class="stale-tip">上游标注数据已过期，账目可能失真，兑换前先在游戏内核对。</p>

        <!-- 筛选条：部门 seg + 产出类型 chips + 只看正利润 + 搜索 -->
        <div class="ctl-bar" role="group" aria-label="筛选">
          <div class="seg" role="tablist" aria-label="部门">
            <button
              type="button" role="tab" class="seg-btn" :class="{ on: state.dept === 'all' }"
              :aria-selected="state.dept === 'all'" @click="setDept('all')"
            >全部部门</button>
            <button
              v-for="d in depts" :key="d.v" type="button" role="tab"
              class="seg-btn" :class="{ on: state.dept === d.v }"
              :aria-selected="state.dept === d.v" @click="setDept(d.v)"
            >{{ d.v }} <span class="chip-n">{{ d.n }}</span></button>
          </div>
          <div class="ctl-row">
            <div class="sub-chips" role="group" aria-label="产出类型">
              <button class="chip press" :class="{ on: state.type === 'all' }" type="button" @click="setType('all')">全部类型</button>
              <button
                v-for="t in types" :key="t.v" type="button"
                class="chip press" :class="{ on: state.type === t.v }"
                @click="setType(t.v)"
              >{{ t.v }} <span class="chip-n">{{ t.n }}</span></button>
            </div>
          </div>
          <div class="ctl-row">
            <button class="chip press" :class="{ on: state.profitOnly }" type="button" @click="state.profitOnly = !state.profitOnly">只看正利润</button>
            <input v-model="state.q" class="search" type="search" placeholder="搜索产出 / 材料名…" aria-label="搜索产出或材料名">
            <span class="dim count">命中 {{ filtered.length }} 条</span>
          </div>
        </div>

        <!-- 排行榜：默认利润率降序；点行展开材料明细 -->
        <div class="tbl-scroll">
          <table class="tbl">
            <thead>
              <tr>
                <th class="rank-h">#</th>
                <th>产出物品</th>
                <th class="num">材料成本</th>
                <th class="num">手续费</th>
                <th class="num">产出价值</th>
                <th
                  class="num sortable" tabindex="0" :aria-sort="ariaSort('estimatedProfit')"
                  @click="onSort('estimatedProfit')" @keydown.enter.prevent="onSort('estimatedProfit')" @keydown.space.prevent="onSort('estimatedProfit')"
                >净利润 <span aria-hidden="true">{{ sortArrow('estimatedProfit') }}</span></th>
                <th
                  class="num sortable" tabindex="0" :aria-sort="ariaSort('profitRate')"
                  @click="onSort('profitRate')" @keydown.enter.prevent="onSort('profitRate')" @keydown.space.prevent="onSort('profitRate')"
                >利润率 <span aria-hidden="true">{{ sortArrow('profitRate') }}</span></th>
                <th class="mat-h">材料</th>
              </tr>
            </thead>
            <tbody>
              <!-- 配方行 + 材料明细展开行必须同在一个 template v-for：拆成两个循环
                   会让展开行整体落到 tbody 末尾而不是紧跟对应行（首版实测踩过） -->
              <template v-for="(r, i) in filtered" :key="r.id ?? `${r.output.objectId}-${i}`">
                <tr
                  class="row" :class="{ open: expanded.has(r.id) }"
                  :aria-expanded="expanded.has(r.id)"
                  @click="toggleExpand(r.id)"
                >
                  <td class="num rank" :class="{ top3: i < 3 }">{{ i + 1 }}</td>
                  <td>
                    <span class="it-cell">
                      <span class="icw" :style="{ '--gd': gradeVar(r.output.grade) }">
                        <span class="ic-fb" aria-hidden="true">{{ r.output.name.slice(0, 1) }}</span>
                        <img v-if="r.output.pic" class="ic" :src="picThumb(r.output.pic, 96)" alt="" loading="lazy" decoding="async" @load="imgReady" @error="hideImg">
                      </span>
                      <span class="it-name">
                        <span class="it-title">{{ r.output.name }}<span v-if="r.outputCount > 1" class="dim"> ×{{ r.outputCount }}</span></span>
                        <span class="it-sub dim">{{ r.department || '—' }} · {{ r.mainType || '—' }}</span>
                      </span>
                    </span>
                  </td>
                  <td class="num dim">{{ fmt(r.materialCost) }}</td>
                  <td class="num dim">{{ fmt(r.exchangeFee) }}</td>
                  <td class="num">{{ fmt(r.outputValue) }}</td>
                  <td class="num strong" :class="profitCls(r)">{{ fmtSigned(r.estimatedProfit) }}</td>
                  <td class="num rate" :class="profitCls(r)">{{ r.profitRate == null ? '—' : `${r.profitRate > 0 ? '+' : ''}${r.profitRate.toFixed(1)}%` }}</td>
                  <td class="num mat-toggle dim" aria-hidden="true">{{ expanded.has(r.id) ? '收起' : `${r.materials.length} 种 ▾` }}</td>
                </tr>
                <tr v-if="expanded.has(r.id)" class="materials-row">
                  <td :colspan="nCols">
                    <div class="mat-line">
                      <span class="mat-eq dim">拿什么换：</span>
                      <span v-for="(m, mi) in r.materials" :key="m.objectId + mi" class="mat-chip">
                        <span class="icw sm" :style="{ '--gd': gradeVar(m.grade) }">
                          <span class="ic-fb" aria-hidden="true">{{ m.name.slice(0, 1) }}</span>
                          <img v-if="m.pic" class="ic" :src="picThumb(m.pic, 64)" alt="" loading="lazy" decoding="async" @load="imgReady" @error="hideImg">
                        </span>
                        <span class="mat-name">{{ m.name }}</span>
                        <span class="mat-cost dim">×{{ m.count ?? '—' }} · {{ fmt(m.unitPrice) }}/件</span>
                      </span>
                      <span v-if="!r.materials.length" class="dim">材料清单缺失（上游未提供）</span>
                    </div>
                  </td>
                </tr>
              </template>
              <tr v-if="!filtered.length">
                <td :colspan="nCols" class="empty-cell">
                  没有符合当前筛选的配方　<button class="retry" @click="clearFilters">清除筛选（含正利润）</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p class="dim foot-note">
          账目为上游（云马库军需处兑换）按交易行现价折算透传：净利润 = 产出价值 − 手续费（{{ feeLabel }}） − 材料成本，本页不二次计算；军需处兑换有刷新周期与限购，看到高差价先确认档位还在。
        </p>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* ---------- 空 / 错态卡片：规格拷自 TradeHouseView（accent 底 + accent-dim 描边 +
   虚线卡片面），与全站空错态同语汇 ---------- */
.state-root { margin: var(--sp-5) 0 var(--sp-4); }
.state-card {
  background: var(--card); border: 1px dashed var(--line2); border-radius: var(--radius);
  padding: var(--sp-6); color: var(--tx); margin: var(--sp-4) 0;
}
.state-card .dim { color: var(--faint); font-size: var(--fs-sm); }
.retry {
  background: var(--accent-bg); color: var(--accent); border: 1px solid var(--accent-dim);
  border-radius: var(--radius); padding: 6px 18px; cursor: pointer; font-size: var(--fs-sm);
  transition: background-color var(--t-med) var(--ease), transform var(--t-fast) var(--ease);
}
.retry:hover { background: var(--accent-soft); }
.retry:active { background: var(--accent-soft); transform: scale(.98); }
.retry:disabled { opacity: .45; cursor: default; }
.empty-cell { text-align: center; color: var(--dim); padding: var(--sp-6) 0; }

/* 上游过期旗标提示行 */
.stale-tip {
  margin: 0 0 var(--sp-3); padding: 8px 14px; border-radius: var(--radius);
  background: var(--accent-bg); border: 1px solid var(--accent-dim);
  color: var(--accent); font-size: var(--fs-sm);
}

.ctl-bar { display: flex; flex-direction: column; gap: var(--sp-3); margin-bottom: var(--sp-4); }
.seg { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.seg-btn {
  padding: 6px 14px; min-height: 36px; background: var(--card); border: 1px solid var(--line);
  border-radius: 999px; color: var(--dim); font-size: var(--fs-sm); cursor: pointer;
  transition: color var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease);
}
.seg-btn:hover { color: var(--tx); border-color: var(--line-hover); }
.seg-btn.on { color: var(--accent); border-color: var(--accent); }
.chip-n { color: var(--faint); font-family: var(--mono); font-size: var(--fs-2xs); }
.seg-btn.on .chip-n { color: var(--accent); opacity: .7; }
.sub-chips { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.chip {
  display: inline-flex; align-items: center; gap: 6px;
  background: var(--card); border: 1px solid var(--line); border-radius: var(--radius-pill);
  color: var(--dim); font-size: var(--fs-xs); padding: 4px 12px; cursor: pointer;
  transition: color var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease),
    background-color var(--t-fast) var(--ease), transform var(--t-fast) var(--ease);
}
.chip:hover,
.chip:active { color: var(--tx); border-color: var(--line-hover); }
.chip.on { color: var(--accent); border-color: var(--accent-dim); background: var(--accent-bg); }
@media (pointer: coarse) {
  .chip { padding: 8px 14px; }
}
.ctl-row { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; }
.search {
  background: var(--card); border: 1px solid var(--line); border-radius: var(--radius);
  color: var(--tx); padding: 7px 10px; font-size: var(--fs-sm);
  flex: 1; min-width: 160px; max-width: 280px;
}
.count { font-size: var(--fs-xs); margin-left: auto; }

.tbl-scroll {
  overflow-x: auto;
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

/* 配方行整行可点（展开材料明细）：hover 提示可点、展开态高亮左边 */
.row { cursor: pointer; }
.row:hover .it-title { color: var(--accent); }
.row.open td { background: color-mix(in srgb, var(--accent-bg) 45%, transparent); }
.rank { font-family: var(--mono); color: var(--faint); width: 40px; }
.rank.top3 { color: var(--accent); font-weight: 700; }
.mat-h, .mat-toggle { white-space: nowrap; }
.rate { font-family: var(--mono); font-weight: 600; }

/* 材料明细展开行：横排材料 chips，窄屏可换行 */
.materials-row td { background: var(--bg2); }
.materials-row { cursor: default; }
.mat-line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-3); padding: var(--sp-2) 0; }
.mat-eq { font-size: var(--fs-sm); }
.mat-chip { display: inline-flex; align-items: center; gap: 8px; }
.mat-name { font-size: var(--fs-sm); color: var(--tx); }
.mat-cost { font-size: var(--fs-xs); }

/* 移动端窄屏（≤680，全站 --bp-mobile 同断点）：8 列 min-content 超手机视口——
   隐藏账目考古 3 列（材料成本 / 手续费 / 产出价值），决策必需的
   排名 / 物品 / 净利润 / 利润率 / 材料开关全保留；fixed 布局 + 数字列定宽
   （列宽口径与 TradeHouseView 同源），物品列吃掉剩余，360–430 窄屏零横向
   滚动。colspan 用 nCols(5) 与隐藏列数联动（见 script 注） */
@media (max-width: 680px) {
  .tbl { table-layout: fixed; }
  .tbl th:nth-child(3), .tbl td:nth-child(3),
  .tbl th:nth-child(4), .tbl td:nth-child(4),
  .tbl th:nth-child(5), .tbl td:nth-child(5) { display: none; }
  .tbl th, .tbl td { padding-inline: 6px; }
  .tbl th:nth-child(1) { width: 28px; }
  .tbl th:nth-child(6) { width: 70px; }
  .tbl th:nth-child(7) { width: 62px; }
  .tbl th:nth-child(8) { width: 40px; }
  .icw { width: 32px; height: 32px; }
  .ic { max-width: 24px; max-height: 24px; }
  .it-cell { gap: 8px; }
  .mat-toggle { font-size: var(--fs-xs); }
}

.it-cell { display: flex; align-items: center; gap: 10px; min-width: 0; }
.icw {
  flex: none; position: relative; width: 40px; height: 40px; border-radius: var(--radius-sm);
  background: var(--bg2); border: 1px solid color-mix(in srgb, var(--gd, var(--line)) 35%, transparent);
  display: inline-flex; align-items: center; justify-content: center;
}
.icw.sm { width: 28px; height: 28px; }
.ic-fb {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  color: var(--dim); font-size: var(--fs-lg); font-weight: 600; user-select: none;
}
.icw.sm .ic-fb { font-size: var(--fs-sm); }
.ic { position: absolute; inset: 0; margin: auto; max-width: 32px; max-height: 32px; opacity: 0; transition: opacity var(--t-med) var(--ease); }
.icw.sm .ic { max-width: 22px; max-height: 22px; }
.ic.ld { opacity: 1; }
.it-name { display: flex; flex-direction: column; min-width: 0; }
.it-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tx); }
.it-sub { font-size: var(--fs-2xs); }
.strong { color: var(--tx-strong); font-weight: 600; }
.up { color: var(--ok); }
.down { color: var(--danger); }
.dim { color: var(--faint); }

.pager { display: flex; align-items: center; justify-content: center; gap: var(--sp-4); padding: var(--sp-4) 0; }
.foot-note { font-size: var(--fs-xs); margin: var(--sp-3) 0 0; }
.sortable { cursor: pointer; user-select: none; }
.sortable:hover { color: var(--tx); }
.sortable:focus { color: var(--tx); }

@media (prefers-reduced-motion: reduce) {
  .seg-btn, .chip, .ic, .retry { transition: none; }
}
</style>
