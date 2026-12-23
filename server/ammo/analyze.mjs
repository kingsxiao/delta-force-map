/* ============================================================
   analyze.mjs — 子弹行情买卖点分析（纯函数，脚本与前端共用口径）
   ------------------------------------------------------------
   策略 v2（2026-10-26 回测定稿，方法与数据见 server/ammo/backtest.mjs）：
   21 天真实小时曲线 walk-forward 回测，旧口径（rank≤0.25 对 7 天 P75
   挂卖、无趋势过滤）284 笔 / 31% 胜率 / 单笔均 −6.6%——慢性阴跌里
   「贴 7 天低位」恒真而 7 天 P75 是跌前体制的幻影目标，信号专挑接飞刀。
   税负数学决定纪律：15% 税下止损 −5% 价差即净亏 −19.3%，止盈必须
   吃到 ≥ +17.6% 价差才回本——亏一笔要两笔赢单填，入场质量是全部。
   新口径（14 笔 / 79% 胜率 / 单笔均 +9.6%，严选参数 10 笔 / 90%）：
     买入 BUY（全部满足，缺一降级 WATCH）：
       · rank ≤ 0.20（现价处 7 天曲线下 1/5，较旧 0.25 更深一档）
       · 目标挂卖价 = 近 72h P75（体制内目标）：税后净利 ≥ 10%
       · 曲线 ≥ 48 点（≥2 天样本；不足 24 点仍是「数据不足」）
       · 现价 ≥ 7 天低点 × 1.03（离底 ≥3%，不接还贴着地的刀）
       · 7 天低点距今 ≥ 12h（近 12h 无新低 = 止跌确认）
       · 近 48h 回归斜率 ≥ +0.02%/h（体制不向下）
       · 市场体制门槛（全弹 48h 斜率中位 ≥ BUY_MKT_SLOPE_MIN）机制已接但
         默认关闭：2026-10-27 对照回测（backtest.mjs --mkt-min，21 天样本）
         ≥0 反而砍掉 3 笔赢单（14→11 笔、均值 +9.64%→+5.25%），待数据积累
         复验。analyzeMarket 两遍过（先全弹中位再带 ctx 判定）；单弹调用
         无 ctx 时该门槛视为通过，回测 / 单测 / 旧调用方零改动
       · 止损位 stopLoss = max(7天低点×0.97, 现价×0.95)（破位即离场，
         单笔风险上限 5% 价差）；建议最长持有 168h（7 天）
     卖出 SELL：rank ≥ 0.80 且 近 48h 斜率 ≤ 0.05%/h
       （强势上行不催卖：加守则后信号后 24h 平均 −0.77% vs 不加 −0.53%）
     关注 WATCH：rank ≤ 0.35（接近低位但未满足 BUY 全部门槛）
   税率按上游 AfterTax/Price 实测反推（约 15%，逐弹计算）。
   展示特征（不进判定）：chg24h / chg7d = 现价相对 24h 前 / 窗口首点的涨跌幅，
   倒卖手最先看的两个数，直接从既有小时曲线算、不依赖上游额外字段。
   快照顶层带 rules（RULES 的展示子集）：页面文案 / 刻度线从数据渲染，
   杜绝 UI 与规则参数再次漂移（曾出现页面写 8%/25% 而规则已是 10%/20%）。
   关注带 item 带 buyBlockers（未过门槛 key 列表，判定与展示同源同数组）：
   页面「差一步」诊断区渲染逐项差距，空窗期也能看到离 BUY 最近的前几名。
   曲线时效护栏（analyzeMarket 注入时钟）：末端距今 > CURVE_MAX_AGE_H（6h，
   上游小时级滞后实测 ≤2h）判 WAIT「数据过期」——上游断供/服务停机后曲线
   停在旧体制时，不再拿旧分位评当前现价（2026-10-28 断供 42h 实例：现价已
   跌 13%+ 而 slope48 还是 10 月底的，BUY 全被幻影特征挡死）。
   平线护栏：7 天曲线全程同价时分位恒为 1，会被误判成 SELL（2026-11 雷达
   榜单「鎏金卡牌」168 点全是 197787），改判 WAIT「价格无波动」且 rank 置空；
   排在时效护栏之后，「数据过期」优先。平线曲线本身完整，分位数、周区间、
   目标挂卖、利差、涨跌幅照常给出，只不带 slope48 与 buyBlockers。
   注意：历史统计不代表未来；生产曲线窗口 7 天，全部特征在窗口内可算。
   ============================================================ */

/** 升序数组的线性插值分位（p ∈ [0,1]）。backtest.mjs 的同款统计从此导入
    （口径单一来源，杜绝本地拷贝与生产口径漂移） */
export function quantile(sorted, p) {
  if (!sorted.length) return null
  const pos = (sorted.length - 1) * p
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

/** 当前价在历史序列中的分位（0=最低 1=最高） */
function percentileRank(values, current) {
  if (!values.length) return null
  let below = 0
  for (const v of values) if (v <= current) below++
  return below / values.length
}

/** 近 n 小时最小二乘斜率（%/h，相对区间均值归一；样本 <2 返回 0） */
export function slopePctPerH(prices, n) {
  const s = prices.slice(-n)
  if (s.length < 2) return 0
  const mean = s.reduce((a, b) => a + b, 0) / s.length
  if (!(mean > 0)) return 0
  let sx = 0, sy = 0, sxx = 0, sxy = 0
  for (let i = 0; i < s.length; i++) { sx += i; sy += s[i]; sxx += i * i; sxy += i * s[i] }
  const k = s.length
  return ((k * sxy - sx * sy) / (k * sxx - sx * sx) / mean) * 100
}

/** 信号门槛（回测定稿；调参先跑 server/ammo/backtest.mjs --grid） */
export const RULES = {
  BUY_RANK_MAX: 0.20,      // 现价分位门槛（7 天窗口）
  BUY_MIN_NET_PCT: 0.10,   // 对 72h P75 目标的税后净收益率下限
  BUY_MIN_POINTS: 48,      // 买入需要的最少曲线点数（2 天）
  BUY_BOUNCE_OFF_LOW: 0.03, // 现价须高于 7 天低点 3%（离底确认）
  BUY_LOW_AGE_H: 12,       // 7 天低点须距今 ≥12h（止跌确认）
  BUY_SLOPE_MIN: 0.02,     // 近 48h 斜率下限（%/h）
  BUY_MKT_SLOPE_MIN: -Infinity, // 全市场 48h 斜率中位下限（%/h）；-Infinity = 关闭。
  // 2026-10-27 回测对照（backtest.mjs --mkt-min，21 天样本）：关闭 14 笔/78.6%/
  // 均值+9.64%；≥0 砍到 11 笔/72.7%/+5.25%——被过滤的 3 笔恰是赢单，门槛在本
  // 样本上反向。机制保留（ctx 注入 + --mkt-min 可扫），数据积累后复验再开。
  SELL_RANK_MIN: 0.80,     // 卖出分位门槛
  SELL_SLOPE_MAX: 0.05,    // 斜率高于此值视为强势上行，不催卖（%/h）
  SELL_GUARD: true,        // 卖出动量守则开关
  WATCH_RANK_MAX: 0.35,
  TARGET_WINDOW_H: 72,     // 目标价体制窗口（小时）
  CURVE_MAX_AGE_H: 6,      // 曲线末端距当前最大时效（上游小时级滞后实测 ≤2h；
  // 断供/停机后末端停在数天前——此时 rank/slope/bounce 全是旧体制，判「数据过
  // 期」WAIT 而非拿 8 天前的分位评今天的现价。仅 analyzeMarket 注入时钟生效，
  // 单弹调用 / 回测 / 单测不注入即不判（与 BUY_MKT_SLOPE_MIN 的 ctx 惯例同构）
  STOP_LOW_PCT: 0.03,      // 止损：跌破 7 天低点 3%
  STOP_MAX_RISK: 0.05,     // 止损：单笔价差风险上限 5%
  MAX_HOLD_H: 168,         // 建议最长持有（小时）
}

/** 中位数（升序排序后取中；空数组 null） */
function median(values) {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** 曲线 key（YYYYMMDDHHmm 北京墙钟）→ epoch ms；形状不符返回 null。
    与 moligod-client 的 curveKeyEpochMs 同式（本模块保持纯函数零依赖，不互引） */
function curveKeyEpochMs(key) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(key))
  if (!m) return null
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - 8 * 3600 * 1000
}

/**
 * 分析单种子弹。
 * @param raw getAmmoPLData 的一个 item
 * @param {{mktSlope48?:number, nowMs?:number}} [ctx] 市场上下文：全弹 48h 斜率中位
 *   （analyzeMarket 注入；缺省 / 非有限数时市场体制门槛视为通过）与当前时钟
 *   （analyzeMarket 注入；注入且曲线末端距今 > CURVE_MAX_AGE_H 时判「数据过
 *   期」WAIT——断供/停机后的旧曲线不算今天的市场体制。缺省不判：单弹调用、
 *   回测与旧调用方零改动）
 * @returns 分析结果对象（signal 为 WAIT 且 rank 为 null 表示数据不足、数据过期
 *   或价格无波动，reason 字段区分）
 */
export function analyzeItem(raw, ctx = {}) {
  const name = raw.itemName
  // priceCurve: {"202610061100": 755, ...} → 按时间键升序的 [ts, price]
  const curveEntries = Object.entries(raw.priceCurve || {})
    .map(([ts, p]) => [ts, Number(p)])
    .filter(([, p]) => Number.isFinite(p) && p > 0)
    .sort(([a], [b]) => (a < b ? -1 : 1))

  const prices = curveEntries.map(([, p]) => p)
  const current = Number.isFinite(Number(raw.currectPrice)) && raw.currectPrice > 0
    ? Number(raw.currectPrice)
    : (prices[prices.length - 1] ?? null)

  // 税率：本周最高价的税前/税后一对反推；缺数据时退回 15%（常见档）
  let taxRate = 0.15
  const wk = Number(raw.thisWeekHighestPrice)
  const wkAfter = Number(raw.thisWeekHighestPriceAfterTax)
  if (wk > 0 && wkAfter > 0) {
    const t = 1 - wkAfter / wk
    if (t > 0 && t < 0.5) taxRate = t
  }

  const base = {
    name,
    grade: raw.grade ?? null,
    pic: raw.pic || null,
    current,
    taxRate,
    curve: curveEntries, // [["202610061100", 755], ...] 前端直接画线
  }
  if (!current || prices.length < 24) return { ...base, rank: null, signal: 'WAIT', reason: '数据不足' }

  // 曲线时效护栏（ctx.nowMs 注入时）：末端停在断供/停机前——rank/slope/bounce
  // 都是旧体制，拿它评当前现价只会产出错位信号（2026-10-28 上游断供 42h 后
  // 现价已跌 13%+ 而曲线分位还是 10 月的，全市场 BUY 被幻影 slope 挡死）
  if (Number.isFinite(ctx.nowMs)) {
    const tail = curveKeyEpochMs(curveEntries[curveEntries.length - 1][0])
    if (tail == null || (ctx.nowMs - tail) / 3600e3 > RULES.CURVE_MAX_AGE_H) {
      return { ...base, rank: null, signal: 'WAIT', reason: '数据过期' }
    }
  }

  // 平线护栏：7 天曲线全程同价时，percentileRank 把全部点都计入，分位恒为 1，
  // 下方会判成 SELL（2026-11 雷达榜单的「鎏金卡牌」168 个点全是 197787，页面
  // 显示「卖出」和「100%」）。现价偏离平线时（子弹的目录价、雷达的分钟尾点
  // 高于或低于小时曲线）同样算平线：现价刚离开平线的那一两个小时里 slope48
  // 还读不到这次变动，原判定会把冲高误读成「动能转弱」而催卖。判定放在时效
  // 护栏之后，是为了让「数据过期」优先。平线曲线本身是完整的，所以这里不提前
  // 返回：分位数、周区间、目标挂卖、利差、涨跌幅照常计算，下方只把 rank 置空、
  // signal 固定为 WAIT 并带上 reason；不带 slope48（平线弹不进全市场斜率中位）
  // 与 buyBlockers（rank 为空，没有关注带）。
  const flat = prices.every((p) => p === prices[0])

  const sorted = [...prices].sort((a, b) => a - b)
  const p10 = quantile(sorted, 0.1)
  const p25 = quantile(sorted, 0.25)
  const p50 = quantile(sorted, 0.5)
  const p75 = quantile(sorted, 0.75)
  const p90 = quantile(sorted, 0.9)
  const rank = percentileRank(prices, current)
  const weekHigh = sorted[sorted.length - 1]
  const weekLow = sorted[0]

  // 体制窗口：近 72h（点数不足时退整窗）；目标挂卖 = 体制内 P75
  const localPrices = prices.length >= RULES.TARGET_WINDOW_H
    ? prices.slice(-RULES.TARGET_WINDOW_H)
    : prices
  const p75Local = quantile([...localPrices].sort((a, b) => a - b), 0.75)

  // 趋势与止跌特征（全部只用截至当前的数据）
  const slope48 = slopePctPerH(prices, 48)
  const lowAgeH = prices.length - 1 - prices.lastIndexOf(weekLow)
  const bounceOffLow = current / weekLow - 1
  // 展示特征：24h / 窗口首点涨跌幅（曲线按小时一点；current 可能比末点更新，取近似）
  const chg24h = prices.length >= 25 && prices[prices.length - 25] > 0 ? current / prices[prices.length - 25] - 1 : null
  const chg7d = prices[0] > 0 ? current / prices[0] - 1 : null
  // 市场体制：全弹 48h 斜率中位（ctx 注入）；未注入时不设限
  const mktSlope48 = Number.isFinite(ctx.mktSlope48) ? ctx.mktSlope48 : null
  const mktOK = mktSlope48 == null || mktSlope48 >= RULES.BUY_MKT_SLOPE_MIN

  // 目标卖出与到手；利润口径：目标 = 近 72h P75（回测胜出配置）
  const targetSell = p75Local
  const netSell = targetSell * (1 - taxRate)
  const netHigh = weekHigh * (1 - taxRate)
  const profitPerRound = netSell - current
  const profitPct = current > 0 ? profitPerRound / current : 0
  // 止损：破 7 天低点 3% 即结构破位；同时单笔价差风险封顶 5%
  const stopLoss = Math.max(weekLow * (1 - RULES.STOP_LOW_PCT), current * (1 - RULES.STOP_MAX_RISK))

  // 买入门槛逐项核对：判定与「差一步」诊断展示同一份数组（buyOK = 全通过）。
  // 此前 buyOK 是内联长表达式，页面想展示「差哪些门槛」只能再抄一遍条件——
  // UI 与规则已三次漂移，keys 单一来源自此收敛在此处
  const buyGates = [
    ['rank', rank <= RULES.BUY_RANK_MAX],
    ['profit', profitPct >= RULES.BUY_MIN_NET_PCT],
    ['points', prices.length >= RULES.BUY_MIN_POINTS],
    ['bounce', bounceOffLow >= RULES.BUY_BOUNCE_OFF_LOW],
    ['lowAge', lowAgeH >= RULES.BUY_LOW_AGE_H],
    ['slope', slope48 >= RULES.BUY_SLOPE_MIN],
  ]
  if (mktSlope48 != null) buyGates.push(['mkt', mktOK]) // 单弹调用无 ctx：不设限也不进 blockers

  // 平线弹跳过买卖判定：分位对它没有意义，signal 固定为 WAIT（返回时带 reason）
  let signal = 'WAIT'
  if (!flat) {
    if (rank >= RULES.SELL_RANK_MIN && !(RULES.SELL_GUARD && slope48 > RULES.SELL_SLOPE_MAX)) signal = 'SELL'
    else if (rank <= RULES.BUY_RANK_MAX && buyGates.every(([, ok]) => ok)) signal = 'BUY'
    if (signal === 'WAIT' && rank <= RULES.WATCH_RANK_MAX) signal = 'WATCH'
  }
  // 关注带内（rank≤WATCH_RANK_MAX）未过门槛的 key 列表：BUY 为空数组；带外不带
  // 字段（JSON 序列化自动省略——162 弹全量携带是白送的体积）。页面据此渲染
  // 「差一步」候选差距文案，与上方判定永不漂移
  const buyBlockers = !flat && rank <= RULES.WATCH_RANK_MAX
    ? buyGates.filter(([, ok]) => !ok).map(([k]) => k)
    : undefined

  return {
    ...base,
    // 平线护栏：rank 置空；不带 slope48 而改带 reason——analyzeMarket 只收集
    // 有限的 slope48，不带就不进全市场斜率中位
    rank: flat ? null : rank,
    p10, p25, p50, p75, p90,
    p75Local,
    weekHigh, weekLow,
    ...(flat ? { reason: '价格无波动' } : { slope48 }),
    lowAgeH,
    bounceOffLow,
    chg24h,
    chg7d,
    targetSell,
    netSell,      // 72h P75 到手
    netHigh,      // 7 天最高到手（乐观目标）
    profitPerRound,
    profitPct,
    stopLoss,
    maxHoldH: RULES.MAX_HOLD_H,
    signal,
    // 关注带内才有（条件展开：内存对象与 wire 同形，'buyBlockers' in item 即带内判据）
    ...(buyBlockers ? { buyBlockers } : {}),
  }
}

/** 信号中文说明（通知与页面共用文案口径）。iOS 文案镜像源：hint 四条逐字镜像于
    apps/ios .../DeltaForceCore/Models.swift 的 Signal.hint——改动必须同步两处
    （全仓无 JS import，导出保留在此作为单一文案源） */
export const SIGNAL_META = {
  BUY: { label: '买入', tone: 'good', hint: '低位企稳且趋势走平向上，挂卖近3天P75税后仍有≥10%利润' },
  WATCH: { label: '关注', tone: 'warn', hint: '接近低位但未同时满足止跌/趋势/利差门槛，先挂限价观察' },
  SELL: { label: '卖出', tone: 'hot', hint: '贴近7天高位且动能转弱，持仓建议挂卖离场' },
  WAIT: { label: '观望', tone: 'dim', hint: '价格处于中位区间或仍在下行，不动手' },
}

/** RULES 的展示子集：快照顶层 rules 携带它，页面 / iOS 从中渲染门槛文案与刻度线，
    杜绝 UI 与规则参数漂移（iOS 此前未解码 rules、门槛写死在文案里，2026-10-28 起对齐） */
export const RULES_VIEW_KEYS = [
  'BUY_RANK_MAX', 'BUY_MIN_NET_PCT', 'WATCH_RANK_MAX', 'SELL_RANK_MIN',
  'BUY_MIN_POINTS', 'BUY_BOUNCE_OFF_LOW', 'BUY_LOW_AGE_H', 'BUY_SLOPE_MIN',
  'BUY_MKT_SLOPE_MIN', 'MAX_HOLD_H', 'TARGET_WINDOW_H',
]

/**
 * 分析整个市场快照。
 * 两遍过：第一遍逐弹算特征并收集 slope48，取全弹中位作市场体制读数；
 * 第二遍带 ctx 逐弹判定 BUY（BUY_MKT_SLOPE_MIN 门槛）。两遍都注入当前时钟
 * （CURVE_MAX_AGE_H 时效护栏）：过期弹第一遍即 WAIT「数据过期」，不再进
 * slope48 中位——旧体制不污染市场读数。平线弹判 WAIT「价格无波动」且不带
 * slope48，同样不进 slope48 中位。
 * @returns {{version:string, fetchedAt:string, generatedAt:string, items:Array,
 *            signals:{buy:Array, sell:Array, watch:Array}, stats:object, rules:object}}
 */
export function analyzeMarket(snapshot) {
  const nowMs = Date.now()
  const first = (snapshot.data || []).map((raw) => analyzeItem(raw, { nowMs }))
  const mktSlope48 = median(first.map((i) => i.slope48).filter((v) => Number.isFinite(v)))
  const ctx = { nowMs, ...(mktSlope48 == null ? {} : { mktSlope48 }) }
  const items = (snapshot.data || []).map((raw) => analyzeItem(raw, ctx))
  const by = (s) =>
    items
      .filter((i) => i.signal === s)
      .sort((a, b) => (b.profitPct || 0) - (a.profitPct || 0))
  const rules = {}
  for (const k of RULES_VIEW_KEYS) rules[k] = Number.isFinite(RULES[k]) ? RULES[k] : null // null = 关闭（-Infinity 不可 JSON 化）
  return {
    version: snapshot.version,
    fetchedAt: snapshot.fetchedAt,
    generatedAt: new Date().toISOString(),
    items,
    signals: { buy: by('BUY'), sell: by('SELL'), watch: by('WATCH') },
    stats: {
      total: items.length,
      buy: by('BUY').length,
      sell: by('SELL').length,
      watch: by('WATCH').length,
      mktSlope48, // 全市场 48h 斜率中位（%/h）：市场体制读数，页面 MarketClock 旁可展示
    },
    rules,
  }
}

/** 价格格式化：整数（哈夫币/发） */
export const fmtPrice = (n) =>
  Number.isFinite(n) ? Math.round(n).toLocaleString('zh-CN') : '—'
/** 收益率格式化：+27.6% */
export const fmtPct = (n) =>
  Number.isFinite(n) ? `${n >= 0 ? '+' : ''}${(n * 100).toFixed(1)}%` : '—'
