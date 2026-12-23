/* ============================================================
   loadoutRecheck.js — 战备差价页的现价复核（纯函数，不依赖任何模块）
   ------------------------------------------------------------
   战备差价快照（loadout.json）是小时级透传，条目自带的现价可能已经落后于
   交易行快照（tradehouse.json）。本模块按 objectId 把每条战备条目关联到交易行
   条目，下面三条同时成立才采用交易行现价重算现价与差价：
     1. 交易行里有同一 objectId 的条目，且它的 current 是大于 0 的有限数；
     2. 两边的 lastUpdate 都是「YYYY-MM-DD HH:mm」形态的字符串；
     3. 交易行条目的 lastUpdate 按字符串比较严格晚于战备条目的 lastUpdate。
   另外战备条目的 system 必须是有限数，否则差价无法重算，同样保留上游数值。
   不采用时条目保留上游数值。两个入参都可能属于会话缓存（snapshotCache 约定
   只读），本模块只读不写，所有输出都是新对象。
   不 import 任何文件，Node 可以直接加载，供离线自测使用。
   ============================================================ */

/** 更新时间的形态；两个时间戳同形时，字符串比较的大小等同于时间先后 */
const TS_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/

const tsOf = (it) => (typeof it?.lastUpdate === 'string' ? it.lastUpdate : '')

/** 重复 objectId 的排序键：时间戳合规的按原字符串比大小，不合规的记为空串排在最后 */
const sortKey = (it) => { const ts = tsOf(it); return TS_RE.test(ts) ? ts : '' }

/**
 * 交易行快照的条目按 objectId 建索引；同一 objectId 出现多条时保留 lastUpdate
 * 字符串最大的那条。比较只在时间戳合规的条目之间进行：时间戳不合规的条目
 * （例如上游给的 N/A）排在最后，不会被选中——N/A 按字符串比较大于任何
 * 2026 开头的时间，若直接比大小，它会挤掉本来可用的那条，再被格式护栏拒绝。
 * 两条时间相同则保留先出现的那条。
 * @returns {Map<string, object>}
 */
function indexByObjectId(snapshot) {
  const map = new Map()
  const items = Array.isArray(snapshot?.items) ? snapshot.items : []
  for (const it of items) {
    if (!it || typeof it !== 'object') continue
    const id = it.objectId
    if (typeof id !== 'string' || !id) continue
    const prev = map.get(id)
    if (!prev || sortKey(it) > sortKey(prev)) map.set(id, it)
  }
  return map
}

/**
 * 用交易行现价复核战备差价条目。
 * @param {Array} loadoutItems 战备差价快照的 items
 * @param {object|null} tradehouseSnapshot 交易行快照整体；没有会话缓存时传 null
 * @returns {Array<object>} 新数组。每行都带 rechecked（是否采用了交易行现价）与
 *   changed（两份现价是否不相等）；采用的行 current 换成交易行现价、diff 换成
 *   system 减交易行现价，另带 thLastUpdate（交易行更新时间）与 upstream
 *   （上游的 current、diff、lastUpdate 原值）。loadoutItems 不是数组时返回空数组。
 */
export function recheckLoadout(loadoutItems, tradehouseSnapshot) {
  if (!Array.isArray(loadoutItems)) return []
  const index = indexByObjectId(tradehouseSnapshot)
  return loadoutItems.map((it) => {
    const base = { ...(it && typeof it === 'object' ? it : {}), rechecked: false, changed: false }
    if (!it || typeof it !== 'object') return base
    const th = index.get(it.objectId)
    if (!th) return base
    const cur = th.current
    const thTs = tsOf(th)
    const loTs = tsOf(it)
    if (!(Number.isFinite(cur) && cur > 0)) return base
    if (!TS_RE.test(thTs) || !TS_RE.test(loTs) || !(thTs > loTs)) return base
    if (!Number.isFinite(it.system)) return base
    return {
      ...it,
      current: cur,
      diff: it.system - cur,
      rechecked: true,
      changed: cur !== it.current,
      thLastUpdate: thTs,
      upstream: { current: it.current, diff: it.diff, lastUpdate: it.lastUpdate },
    }
  })
}

/** 复核后差价已不为正（diff 是有限数且不大于 0），归入「已不再倒挂」分组 */
export function isGone(row) {
  return Number.isFinite(row?.diff) && row.diff <= 0
}

/** 正差价合计：只累加为正的 diff，与 loadout.json 里 stats.diffSum 同口径 */
export function sumPositiveDiff(rows) {
  if (!Array.isArray(rows)) return 0
  let sum = 0
  for (const r of rows) if (Number.isFinite(r?.diff) && r.diff > 0) sum += r.diff
  return sum
}
