/* ============================================================
   loadoutRecheck.js — 战备差价现价复核（纯函数模块，无任何 import）
   ------------------------------------------------------------
   战备差价快照（loadout.json，小时级）条目自带的现价可能已经过期：
   交易行快照（tradehouse.json）里同一物品（objectId 相同）的现价更新
   得更晚。本模块把两边按 objectId 关联，在下列三条同时满足时才采用
   交易行现价重算：
     1. 交易行快照里存在该 objectId 的条目；
     2. 该条目 current 为正数（0 与 null 都视为无价，不采用）；
     3. 两边的 lastUpdate 都形如「YYYY-MM-DD HH:mm」（上游缺失时写
        「N/A」），且交易行的 lastUpdate 按字符串比较严格更晚。
   采用时输出新对象：current 换成交易行现价，diff 按 system − 现价重算
   （重算后可能翻负），并带 rechecked / changed / thLastUpdate /
   upstream 字段供页面标注「现价已变动」与悬浮回显上游原值；不满足时
   输出带 rechecked: false 的浅拷贝，数值原样透传。
   任何路径都不修改传入的对象——两份快照都属于会话缓存
   （apps/web/src/composables/snapshotCache.js 的约定是只读）。
   本文件不 import 任何模块：Node 可直接加载，离线自测见
   server/market/tradehouse-selftest.mjs 的「战备差价现价复核」一节。
   ============================================================ */

/** 两份快照共用的更新时间口径：北京墙钟「YYYY-MM-DD HH:mm」 */
const TS_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/

/**
 * 逐条复核战备差价条目，输出供页面渲染的行数组。
 * @param {Array} loadoutItems 战备差价快照的 items（原样传入即可）
 * @param {object|null} tradehouseSnapshot 交易行快照（无会话缓存时传 null）
 * @returns {Array} 与入参等长的新行数组；入参不是数组时返回空数组
 */
export function recheckLoadout(loadoutItems, tradehouseSnapshot) {
  if (!Array.isArray(loadoutItems)) return []
  /* objectId → 交易行条目。同一 objectId 出现多条时保留 lastUpdate 字符串
     最大的那条（快照契约按 objectId 唯一，重复只作防御） */
  const byId = new Map()
  const thItems = Array.isArray(tradehouseSnapshot?.items) ? tradehouseSnapshot.items : []
  for (const th of thItems) {
    if (th == null || th.objectId == null) continue
    const key = String(th.objectId)
    const prev = byId.get(key)
    if (!prev || String(th.lastUpdate ?? '') > String(prev.lastUpdate ?? '')) byId.set(key, th)
  }
  return loadoutItems.map((it) => {
    const th = it && it.objectId != null ? byId.get(String(it.objectId)) : undefined
    const adopt = !!th
      && Number(th.current) > 0
      && TS_RE.test(String(th.lastUpdate ?? ''))
      && TS_RE.test(String(it.lastUpdate ?? ''))
      && String(th.lastUpdate) > String(it.lastUpdate)
    if (!adopt) return { ...it, rechecked: false, changed: false }
    return {
      ...it,
      current: th.current,
      diff: it.system - th.current,
      rechecked: true,
      changed: th.current !== it.current,
      thLastUpdate: th.lastUpdate,
      upstream: { current: it.current, diff: it.diff, lastUpdate: it.lastUpdate },
    }
  })
}

/**
 * 行是否已「不再倒挂」：重算后的差价是有限数值且不大于 0。
 * 差价缺失（null 等）不算翻负，维持在上游分组。
 */
export function isGone(row) {
  return Number.isFinite(row?.diff) && row.diff <= 0
}

/**
 * 正差价合计，与 loadout.json 里 stats.diffSum 同口径：只累加为正的差价。
 * 复核翻负的条目从这里自然退出合计。
 */
export function sumPositiveDiff(rows) {
  let sum = 0
  for (const row of Array.isArray(rows) ? rows : []) {
    if (Number.isFinite(row?.diff) && row.diff > 0) sum += row.diff
  }
  return sum
}
