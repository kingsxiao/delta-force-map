<script setup>
/* LoadoutView — 战备值差价（复刻自 moligod「战备值差价」）
   数据：public/market/loadout.json（server/market/tradehouse.mjs 落盘，上游
   moligod preparedness-valuation，免登录、小时级）。口径：
     · system = 游戏内系统折算价（物品带入对局按此价计「战备值」）
     · diff = system − current：市场现价低于战备折算价的部分——买入手赚
   上游已过滤只回 diff > 0 的条目（实测 100 项）；页面按差价/收益率排序浏览。
   数据小时级，走轮询不吃 SSE。
   现价复核：同一条流水落盘的 tradehouse.json 里的现价更鲜（分钟级更新），
   页面按 objectId 关联、在交易行条目更新时间更晚时用其现价重算现价、差价
   与收益率（utils/loadoutRecheck.js），重算后不再为正差价的条目收进默认
   收起的「已不再倒挂」分组。 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import SkeletonView from '../components/SkeletonView.vue'
import CollapseCol from '../components/CollapseCol.vue'
import { imgReady, hideImg } from '../composables/imgReady'
import { peekSnapshot, storeSnapshot } from '../composables/snapshotCache.js'
import { useSnapshotFeed } from '../composables/useSnapshotFeed'
import { fmt, pct, fmtSigned, gradeVar } from '../utils/format.js'
import { recheckLoadout, isGone, sumPositiveDiff } from '../utils/loadoutRecheck.js'
import { picThumb } from '@shared/js/marketMeta.js'

let prevTitle = ''
/* 交易行快照的一次性拉取并发挡板（模块级：setup 每次挂载重跑，挡板要跨挂载生效） */
let thFetching = false

/* 交易行快照 URL：字面量与 TradeHouseView.vue 的 useSnapshotFeed 入参保持一致，
   两页才会在 snapshotCache 里命中同一份会话缓存 */
const TRADEHOUSE_URL = `${import.meta.env.BASE_URL}market/tradehouse.json`
/* 现价复核用的交易行快照：会话缓存命中（/trade 已拉过）直接复用；未拉过为
   null，等战备表就绪后由 syncTradehouse 补拉一次（失败静默，整页保留上游数值） */
const tradehouse = shallowRef(peekSnapshot(TRADEHOUSE_URL))

const {
  market, loadState, loadError, refreshing,
  load,
} = useSnapshotFeed(`${import.meta.env.BASE_URL}market/loadout.json`, {
  syntaxError: '战备差价数据格式异常，请稍后重试',
  successTip: false,
  /* 战备快照每次加载完成都重新关联一次交易行缓存；缓存为空时的那次拉取
     也发生在战备表就绪之后，不在挂载时与首屏请求抢带宽 */
  onLoaded: syncTradehouse,
})

/* ---------- 交易行快照关联 ---------- */

/** 重读会话缓存并同步到本页；缓存仍为空时补拉一次（本页不订阅 SSE、不轮询，
    停留期间的保鲜有限，页头「现价复核至」如实标注复核时间） */
function syncTradehouse() {
  const cached = peekSnapshot(TRADEHOUSE_URL)
  if (cached) {
    if (cached !== tradehouse.value) tradehouse.value = cached
  } else {
    fetchTradehouseOnce()
  }
}

/** 缓存为空时的一次性拉取：并发请求只发一次；失败静默吞掉、不碰 loadState，
    下次战备快照加载完成时经 syncTradehouse 再试。no-store 与
    useSnapshotFeed 一致，避免浏览器 HTTP 缓存里的旧副本被种进会话缓存 */
async function fetchTradehouseOnce() {
  if (thFetching) return
  thFetching = true
  try {
    const res = await fetch(TRADEHOUSE_URL, { cache: 'no-store' })
    if (!res.ok) return
    const json = await res.json()
    if (json && Array.isArray(json.items)) {
      /* 写回前再读一次缓存：拉取期间用户可能已访交易行页种入新副本，
         以缓存里那份为准，不覆盖 */
      if (!peekSnapshot(TRADEHOUSE_URL)) storeSnapshot(TRADEHOUSE_URL, json)
      tradehouse.value = peekSnapshot(TRADEHOUSE_URL)
    }
  } catch {
    /* 拉取失败维持上游数值展示，无提示（见方案风险二），后续加载再试 */
  } finally {
    thFetching = false
  }
}

/* 派生：逐条现价复核后的行。复核规则与护栏见 utils/loadoutRecheck.js：
   只有交易行条目存在、现价为正、更新时间齐全且严格更晚才采用，否则原样透传 */
const rows = computed(() => recheckLoadout(market.value?.items || [], tradehouse.value))
/* 收益率 = diff / current（每 1 哈夫币现价能换回的战备价差）；复核行读到的
   已是按交易行现价重算的值 */
const yieldOf = (it) => (it.diff != null && it.current > 0 ? it.diff / it.current : null)

const SORTS = [
  { v: 'diff', label: '差价' },
  { v: 'yield', label: '收益率' },
  { v: 'current', label: '现价' },
]
const sortV = ref('diff')
const sortDir = ref('desc')
function onSort(v) {
  if (sortV.value === v) sortDir.value = sortDir.value === 'desc' ? 'asc' : 'desc'
  else {
    sortV.value = v
    sortDir.value = v === 'current' ? 'asc' : 'desc'
  }
}
/* th 的 aria-sort 只收 ascending/descending/none（非激活列不可写 down/up 简写）；
   排序热区是 th 内的按钮，方向语义挂在 th 上供读屏器播报 */
function ariaSort(v) {
  if (sortV.value !== v) return 'none'
  return sortDir.value === 'asc' ? 'ascending' : 'descending'
}
const sorted = computed(() => {
  const m = sortDir.value === 'asc' ? 1 : -1
  const num = (x) => (Number.isFinite(x) ? x : sortDir.value === 'asc' ? Infinity : -Infinity)
  const sorters = {
    diff: (a, b) => (num(a.diff) - num(b.diff)) * m,
    yield: (a, b) => (num(yieldOf(a)) - num(yieldOf(b))) * m,
    current: (a, b) => (num(a.current) - num(b.current)) * m,
  }
  return [...rows.value].sort(sorters[sortV.value] || sorters.diff)
})

/* 主表与「已不再倒挂」分组：复核后差价不再为正的行移出主表、默认收起 */
const mainRows = computed(() => sorted.value.filter((it) => !isGone(it)))
const goneRows = computed(() => sorted.value.filter((it) => isGone(it)))
const goneOpen = ref(false)
/* 页头差价合计：复核后的正差价之和，与 loadout.json stats.diffSum 同口径 */
const diffSum = computed(() => sumPositiveDiff(rows.value))
const anyRechecked = computed(() => rows.value.some((it) => it.rechecked))

/* 「现价已变动」行的悬浮提示：上游与交易行各三项原值，供核对两份快照 */
function changedTip(it) {
  if (!it.rechecked || !it.upstream) return ''
  return `上游现价 ${fmt(it.upstream.current)} · 上游差价 ${fmtSigned(it.upstream.diff)} · 上游更新于 ${it.upstream.lastUpdate || '—'}；交易行现价 ${fmt(it.current)} · 交易行更新于 ${it.thLastUpdate || '—'}`
}

const updatedLabel = computed(() => {
  const v = String(market.value?.version || '')
  return v.length === 12 ? `${v.slice(4, 6)}-${v.slice(6, 8)} ${v.slice(8, 10)}:${v.slice(10, 12)}` : ''
})
/* 交易行快照 version（取条目 last_update 最大值）的展示口径与 updatedLabel 相同 */
const thUpdatedLabel = computed(() => {
  const v = String(tradehouse.value?.version || '')
  return v.length === 12 ? `${v.slice(4, 6)}-${v.slice(6, 8)} ${v.slice(8, 10)}:${v.slice(10, 12)}` : ''
})

onMounted(() => {
  prevTitle = document.title
  document.title = '三角洲行动 · 战备值差价'
})
onBeforeUnmount(() => {
  document.title = prevTitle
})
</script>

<template>
  <div class="wrap page">
    <header class="compact-head">
      <h1>战备值差价</h1>
      <p v-if="market" class="meta" :title="`数据版本 ${market.version}`">
        {{ market.stats.total }} 项 · 差价合计 {{ fmt(diffSum) }} · 战备价更新于 {{ updatedLabel }}<template v-if="anyRechecked && thUpdatedLabel"> · 现价复核至 {{ thUpdatedLabel }}</template>
      </p>
    </header>

    <p class="state-tip">
      口径：<code>战备价</code> = 游戏内系统折算价（带入对局按此计战备值），<code>差价 = 战备价 − 现价</code>。
      正差价 = 现价低于战备折算价——按战备价口径「买入手赚」。上游只回正差价条目；价格为小时级。
      战备价取自上游战备差价快照（小时级，只回正差价条目）；现价取自交易行快照，同一物品在交易行的更新时间更晚时，
      现价、差价与收益率按交易行现价重算，标「现价已变动」的行两份快照现价不一致，悬浮可见上游原值。
    </p>

    <Transition name="swap" mode="out-in">
      <div v-if="loadState === 'loading'" key="loading" class="state-root sk-hold">
        <SkeletonView variant="table" :rows="10" />
      </div>
      <div v-else-if="loadState === 'empty'" key="empty" class="state-root">
        <div class="state-card">
          <p>还没有战备差价数据。</p>
          <p class="dim">快照正在准备中，稍后再来看看。</p>
          <button class="retry" :disabled="refreshing" @click="load()">重试</button>
        </div>
      </div>
      <div v-else-if="loadState === 'error'" key="error" class="state-root">
        <div class="state-card">
          <p>战备差价加载失败：{{ loadError }}</p>
          <button class="retry" :disabled="refreshing" @click="load()">重试</button>
        </div>
      </div>
      <div v-else key="ready" class="state-root">
        <div v-if="mainRows.length" class="tbl-scroll">
          <table class="tbl">
            <thead>
              <tr>
                <th>物品</th>
                <th class="num">品级</th>
                <th class="num" :aria-sort="ariaSort('current')"><button class="sort-btn" @click="onSort('current')">现价 {{ sortV === 'current' ? (sortDir === 'asc' ? '↑' : '↓') : '' }}</button></th>
                <th class="num">战备价</th>
                <th class="num" :aria-sort="ariaSort('diff')"><button class="sort-btn" @click="onSort('diff')">差价 {{ sortV === 'diff' ? (sortDir === 'desc' ? '↓' : '↑') : '' }}</button></th>
                <th class="num" :aria-sort="ariaSort('yield')"><button class="sort-btn" @click="onSort('yield')">收益率 {{ sortV === 'yield' ? (sortDir === 'desc' ? '↓' : '↑') : '' }}</button></th>
                <th class="num">更新</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="it in mainRows" :key="it.objectId + it.name">
                <td>
                  <span class="it-cell">
                    <span class="icw" :style="{ '--gd': gradeVar(it.grade) }">
                      <!-- 无图占位（类别首字）：远端图标 404/未加载时框内不再是空描边；
                           aria-hidden——类别全名已在 it-sub 行，避免读屏器重复播报单字 -->
                      <span class="ic-ph" aria-hidden="true">{{ (it.categoryCn || it.category || '—').slice(0, 1) }}</span>
                      <img v-if="it.pic" class="ic" :src="picThumb(it.pic, 96)" alt="" loading="lazy" decoding="async" @load="imgReady" @error="hideImg">
                    </span>
                    <span class="it-name">
                      <span class="it-title">{{ it.name }}</span>
                      <span class="it-sub dim">
                        <span class="sub-cat">{{ it.categoryCn || it.category }}<template v-if="it.subcategory"> · {{ it.subcategory }}</template></span>
                        <span v-if="it.changed" class="chg-flag" :title="changedTip(it)">现价已变动</span>
                        <span class="sub-diff up">{{ fmtSigned(it.diff) }}</span>
                      </span>
                    </span>
                  </span>
                </td>
                <td class="num"><span class="grade-dot" :style="{ color: gradeVar(it.grade) }">{{ it.grade ?? '—' }}</span></td>
                <td class="num" :title="changedTip(it)">{{ fmt(it.current) }}</td>
                <td class="num dim">{{ fmt(it.system) }}</td>
                <td class="num strong up">{{ fmtSigned(it.diff) }}</td>
                <td class="num up">{{ pct(yieldOf(it)) }}</td>
                <td class="num dim">{{ ((it.rechecked ? it.thLastUpdate : it.lastUpdate) || '').slice(5) || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <!-- 主表全空（复核后全部翻负）：layout-lint 与 smoke 的就绪判定要求
             表行或状态卡至少有其一，此分支由状态卡承接，不放重试钮 -->
        <div v-else class="state-card">
          <p>按交易行现价复核后，当前没有正差价的物品。</p>
          <p class="dim">上游条目已全部归入下方「已不再倒挂」分组。</p>
        </div>

        <!-- 已不再倒挂分组：复核翻负的条目默认收起。表格必须落在 .tbl-scroll 里，
             CollapseCol 的折叠体是 overflow:hidden，直接放表格会在窄屏被裁掉且滚不到 -->
        <div v-if="goneRows.length" class="gone-wrap">
          <CollapseCol :open="goneOpen" label="已不再倒挂" :note="`${goneRows.length} 项 · 按交易行现价复核，差价已不为正`" @toggle="goneOpen = !goneOpen">
            <div class="gone-body">
              <div class="tbl-scroll">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th>物品</th>
                      <th class="num">品级</th>
                      <th class="num">现价</th>
                      <th class="num">战备价</th>
                      <th class="num">差价</th>
                      <th class="num">收益率</th>
                      <th class="num">更新</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="it in goneRows" :key="it.objectId + it.name" class="gone-row">
                      <td>
                        <span class="it-cell">
                          <span class="icw" :style="{ '--gd': gradeVar(it.grade) }">
                            <span class="ic-ph" aria-hidden="true">{{ (it.categoryCn || it.category || '—').slice(0, 1) }}</span>
                            <img v-if="it.pic" class="ic" :src="picThumb(it.pic, 96)" alt="" loading="lazy" decoding="async" @load="imgReady" @error="hideImg">
                          </span>
                          <span class="it-name">
                            <span class="it-title">{{ it.name }}</span>
                            <span class="it-sub dim">
                              <span class="sub-cat">{{ it.categoryCn || it.category }}<template v-if="it.subcategory"> · {{ it.subcategory }}</template></span>
                              <span v-if="it.changed" class="chg-flag" :title="changedTip(it)">现价已变动</span>
                              <span class="sub-diff">{{ fmtSigned(it.diff) }}</span>
                            </span>
                          </span>
                        </span>
                      </td>
                      <td class="num"><span class="grade-dot" :style="{ color: gradeVar(it.grade) }">{{ it.grade ?? '—' }}</span></td>
                      <td class="num" :title="changedTip(it)">{{ fmt(it.current) }}</td>
                      <td class="num dim">{{ fmt(it.system) }}</td>
                      <td class="num strong">{{ fmtSigned(it.diff) }}</td>
                      <td class="num">{{ pct(yieldOf(it)) }}</td>
                      <td class="num dim">{{ ((it.rechecked ? it.thLastUpdate : it.lastUpdate) || '').slice(5) || '—' }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </CollapseCol>
        </div>

        <p class="dim foot-note">
          战备价与上游差价为 moligod preparedness-valuation 小时级透传；现价、差价与收益率在交易行
          快照（moligod trade-house-snapshot）的现价更新后按其重算，「收益率」为本站派生（差价 / 现价）。
          战备值口径以游戏内实际结算为准，本表仅供参考，不构成任何建议。
        </p>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* 口径说明段：base.css 通配重置把外距清零，需自补上下距；code 术语按站内惯例走
   mono + 主色（与 radar/craft/ammo 各页 .state-tip 同款两条） */
.state-tip { color: var(--dim); font-size: var(--fs-md); padding: var(--sp-6) 0; }
.state-tip code { font-family: var(--mono); color: var(--accent); }

/* 空态/错误态卡与重试钮（口径同 AmmoDetailView/雷达页）：无底色面板在深色页上
   层级塌掉、重试钮走 UA 默认亮灰刺眼——卡片靠 --card 面差 + 虚线描边成立；
   副文案降一档字号对齐其他视图的主次层级 */
.state-card {
  background: var(--card); border: 1px dashed var(--line); border-radius: var(--radius);
  padding: var(--sp-6); color: var(--tx); margin: var(--sp-4) 0;
}
.state-card .dim { color: var(--faint); font-size: var(--fs-sm); }
.retry {
  background: var(--accent-bg); color: var(--accent); border: 1px solid var(--accent-dim);
  border-radius: var(--radius); padding: 6px 18px; cursor: pointer; font-size: var(--fs-sm);
  transition: background-color var(--t-med) var(--ease), transform var(--t-fast) var(--ease);
}
.retry:hover { background: var(--accent-soft); }
.retry:active { transform: scale(.98); }
.retry:disabled { opacity: .45; cursor: default; }

/* 榜单表滚动容器：7 列自然宽约 690px，窄屏下 width:100% 的 auto 布局把数字列压到
   换行、「更新」日期逐词折行——给足 min-width 让容器横向滚动，形态同 radar/craft
   （overflow 容器 + line 描边 + radius 圆角，全部既有 token） */
.tbl-scroll {
  overflow-x: auto;
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.tbl-scroll .tbl { min-width: 720px; }
/* 「更新」日期含空格（MM-DD HH:mm），压缩布局下逐词折行、行高翻倍——表头本有
   nowrap（.tbl th 全局规则），数据列需单独声明 */
.tbl-scroll td:last-child { white-space: nowrap; }
/* 窄屏横滚提示：右缘 12px 渐隐——mask 固定于滚动视口、内容从其下滚过，给出「还有
   内容」的可见信号。带宽刻意收窄到 12px：本表静止态右缘是首屏唯一可见数值列「现价」
   （radar 页 32px 先例压的是低频展开列，本页 32px 会把现价末 1–2 位淡到不可读），
   12px ≈ 一个半数字字位，只擦过末位边缘、仍能辨认整值；同步 padding-right 造等宽
   空槽，滚到最右时渐隐落在空槽上、不压「更新」列数字。阈值 789 = 表 720 + 槽 12 +
   wrap 水槽 56 + 边框 2 再减 1，此宽度以下必然横滚（≤680px 档水槽减半更窄，同样
   横滚；media 与可滚保持一致，宽屏无痕） */
@media (max-width: 789px) {
  .tbl-scroll {
    padding-right: 12px;
    -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 12px), transparent);
    mask-image: linear-gradient(to right, #000 calc(100% - 12px), transparent);
  }
  /* 静止态现价完整入清晰区：压缩水平列距（垂直不动、行高不变）——390px 视口下
     现价列右缘左移约 24px（物品/品级/现价三列各收 8px），远超 12px 渐隐带需求，
     末位不再擦边；物品名列自带省略号，列距收紧不吃内容 */
  .tbl-scroll th,
  .tbl-scroll td {
    padding-left: 6px;
    padding-right: 6px;
  }
}

.it-cell { display: flex; align-items: center; gap: 10px; min-width: 0; }
.icw {
  position: relative; flex: none; width: 40px; height: 40px; border-radius: var(--radius-sm);
  background: var(--bg2); border: 1px solid color-mix(in srgb, var(--gd, var(--line)) 35%, transparent);
  display: inline-flex; align-items: center; justify-content: center;
}
.ic { max-width: 32px; max-height: 32px; opacity: 0; transition: opacity var(--t-med) var(--ease); }
/* 成功图标自带不透明底：图标多为透明 PNG，底色挡住正下层的占位字（字形与图标同心，
   常规比例下完全落在图标盒内），避免透明区透出重复文字；框底同为 --bg2，观感不变 */
.ic.ld { opacity: 1; background: var(--bg2); }
/* 无图占位（类别首字）：hideImg 隐藏失败 img 后框内只剩描边，读作素材缺失——
   露出底层字形给出「此类有物、暂无图」的语义位；--faint 达 AA 不与真实内容争权重 */
.ic-ph {
  position: absolute; inset: 0;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: var(--fs-xs); color: var(--faint);
}
.it-name { display: flex; flex-direction: column; min-width: 0; }
.it-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tx); }
/* 副行改弹性布局（原为整体省略号）：要塞下品类文字、「现价已变动」标记与差价
   徽值三段——品类占满剩余宽度自行截短，标记与徽值恒定宽不压缩 */
.it-sub { font-size: var(--fs-2xs); display: flex; align-items: center; gap: 6px; min-width: 0; }
.sub-cat { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 「现价已变动」标记：两份快照现价不一致时出现，悬浮（与现价单元格同 tip）
   可见上游原值；warn 色与 mono 字谱系同站内警示徽值 */
.chg-flag { flex: none; font-family: var(--mono); color: var(--warn); }
/* 手机端行内主指标：720px 宽表在窄屏必然横滚，差价/战备价/收益率/更新四列折叠区外，
   页名主打的「差价」首屏零可见——副行尾内嵌差价徽值（ok 绿 + mono，fmtSigned 带
   + 号）兜底，扫行名即得主指标，不必来回横滚。断点与渐隐块同为 789：横滚必然区
   才露出；宽屏表格完整展开、差价列在场，行内副本隐藏不重复 */
.sub-diff { display: none; font-family: var(--mono); flex: none; }
@media (max-width: 789px) {
  .sub-diff { display: inline; }
}
.up { color: var(--ok); }
.dim { color: var(--faint); }
.strong { color: var(--tx-strong); }
/* 差价列同时挂 strong+up：同为正收益语义，绿色应胜出（TradeHouseView 把 .up 声明在
   .strong 后、SignalCard 显式 .strong.up 同一意图）；高特异性声明不依赖源码顺序，
   重排也不会回退。字重 600 仍由全局 .tbl .strong 提供 */
.strong.up { color: var(--ok); }
.grade-dot { font-family: var(--mono); font-weight: 700; }
/* 排序热区：th 本身不可聚焦（键盘用户进不来、全局 :focus-visible 永不出现），包一层
   原生 button 承接点击——天然可聚焦、回车/空格触发，焦点环由全局规则自动生效；
   字体/颜色继承表头 mono 小字谱系，视觉与改动前的 th 文本一致 */
.sort-btn {
  background: none; border: 0; color: inherit; font: inherit;
  cursor: pointer; padding: 0; user-select: none;
}
.sort-btn:hover { color: var(--tx); }
.foot-note { font-size: var(--fs-xs); margin: var(--sp-3) 0 0; }
/* 已不再倒挂折叠分组：滚动与裁切全部交给已有的 .tbl-scroll 规则（CollapseCol
   折叠体 overflow:hidden，槽内不套滚动容器表格会被裁掉），此处只管外距与内衬 */
.gone-wrap { margin-top: var(--sp-3); }
.gone-body { padding: var(--sp-3) var(--sp-2) var(--sp-4); }
/* 分组内条目整体降为参考信息（差价已不为正）；品级点走行内 style 的品级色，
   「现价已变动」标记维持 warn 色，二者不受此规则影响 */
.gone-row td, .gone-row .it-title { color: var(--faint); }
@media (prefers-reduced-motion: reduce) {
  .ic { transition: none; }
  /* 重试钮的 hover 变色/按压缩放一并关闭（口径同 AmmoDetailView 的 reduce 兜底） */
  .retry { transition: none; }
  .retry:active { transform: none; }
}
</style>
