<script setup>
/* LoadoutView — 战备值差价（复刻自 moligod「战备值差价」）
   数据：public/market/loadout.json（server/market/tradehouse.mjs 落盘，上游
   moligod preparedness-valuation，免登录、小时级）。口径：
     · system = 游戏内系统折算价（物品带入对局按此价计「战备值」）
     · diff = system − current：市场现价低于战备折算价的部分——买入手赚
   上游已过滤只回 diff > 0 的条目（实测 100 项）；页面按差价/收益率排序浏览。
   数据小时级，走轮询不吃 SSE。 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import SkeletonView from '../components/SkeletonView.vue'
import { imgReady, hideImg } from '../composables/imgReady'
import { useSnapshotFeed } from '../composables/useSnapshotFeed'
import { fmt, pct, fmtSigned, gradeVar } from '../utils/format.js'
import { picThumb } from '@shared/js/marketMeta.js'

let prevTitle = ''

const {
  market, loadState, loadError, refreshing,
  load,
} = useSnapshotFeed(`${import.meta.env.BASE_URL}market/loadout.json`, {
  syntaxError: '战备差价数据格式异常，请稍后重试',
  successTip: false,
})

const items = computed(() => market.value?.items || [])
/* 收益率 = diff / current（每 1 哈夫币现价能换回的战备价差） */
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
  return [...items.value].sort(sorters[sortV.value] || sorters.diff)
})

const updatedLabel = computed(() => {
  const v = String(market.value?.version || '')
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
        {{ market.stats.total }} 项 · 差价合计 {{ fmt(market.stats.diffSum) }} · 更新于 {{ updatedLabel }}
      </p>
    </header>

    <p class="state-tip">
      口径：<code>战备价</code> = 游戏内系统折算价（带入对局按此计战备值），<code>差价 = 战备价 − 现价</code>。
      正差价 = 现价低于战备折算价——按战备价口径「买入手赚」。上游只回正差价条目；价格为小时级。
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
        <div class="tbl-scroll">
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
              <tr v-for="it in sorted" :key="it.objectId + it.name">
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
                      <span class="it-sub dim">{{ it.categoryCn || it.category }}<template v-if="it.subcategory"> · {{ it.subcategory }}</template><span class="sub-diff up">{{ fmtSigned(it.diff) }}</span></span>
                    </span>
                  </span>
                </td>
                <td class="num"><span class="grade-dot" :style="{ color: gradeVar(it.grade) }">{{ it.grade ?? '—' }}</span></td>
                <td class="num">{{ fmt(it.current) }}</td>
                <td class="num dim">{{ fmt(it.system) }}</td>
                <td class="num strong up">{{ fmtSigned(it.diff) }}</td>
                <td class="num up">{{ pct(yieldOf(it)) }}</td>
                <td class="num dim">{{ (it.lastUpdate || '').slice(5) || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="dim foot-note">
          战备价与差价为上游（moligod preparedness-valuation）小时级透传；「收益率」为本站派生
          （差价 / 现价）。战备值口径以游戏内实际结算为准，本表仅供参考，不构成任何建议。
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
.it-sub { font-size: var(--fs-2xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 手机端行内主指标：720px 宽表在窄屏必然横滚，差价/战备价/收益率/更新四列折叠区外，
   页名主打的「差价」首屏零可见——副行尾内嵌差价徽值（ok 绿 + mono，fmtSigned 带
   + 号）兜底，扫行名即得主指标，不必来回横滚。断点与渐隐块同为 789：横滚必然区
   才露出；宽屏表格完整展开、差价列在场，行内副本隐藏不重复 */
.sub-diff { display: none; font-family: var(--mono); margin-left: 6px; }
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
@media (prefers-reduced-motion: reduce) {
  .ic { transition: none; }
  /* 重试钮的 hover 变色/按压缩放一并关闭（口径同 AmmoDetailView 的 reduce 兜底） */
  .retry { transition: none; }
  .retry:active { transform: none; }
}
</style>
