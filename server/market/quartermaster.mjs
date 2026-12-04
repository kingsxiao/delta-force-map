/* ============================================================
   quartermaster.mjs — 军需处兑换配方快照（云马库 ammo-exchange，翻页拉全）
   ------------------------------------------------------------
   上游：云马库 https://www.yunmaku.com/ammo-exchange 的数据接口
     GET /api/ammo-exchange.php?p=<页>&pageSize=50 （免登录明文 JSON，
     每页硬限 50 条，totalPages 控制翻页深度；带浏览器 UA 即可）
   覆盖军需处（游戏内四个部门）全部可兑换配方，实测 155 条：子弹 46 /
   枪械 35 / 枪械配件 15 / 头盔 14 / 背包 14 / 防弹衣 13 / 胸挂 8 /
   药品 7 / 赛季限定子弹 3。上游已按交易行现价折算好单条配方账目：
   materialCost（材料成本）+ exchangeFee（13% 手续费）vs outputValue
   （产出市价）→ estimatedProfit / profitRate——「差价高 = 值得兑换」
   的排行口径直接用，页面不做二次计算。
   产物：market/quartermaster.json（public + dist 联动，契约
   shared/API.md §1.8）。军需兑换 8 小时级刷新限购、材料市价分钟级
   推进，上游分钟级重算，本服务默认 10 分钟一轮（同 tradehouse 节奏）。
   条数门槛：残缺快照（形状漂移 / 上游维护期）整轮上抛不写盘，盘上
   旧档自然保留；口径对齐 kkrb AMMO_MIN_ITEMS / tradehouse
   TRADEHOUSE_MIN_ITEMS 先例。
   用法：node server/market/quartermaster.mjs [--once] [--interval 分钟=10]
   ============================================================ */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeSnapshotPair } from '../ammo/fetch-once.mjs'

const BASE = 'https://www.yunmaku.com'
const API_PATH = '/api/ammo-exchange.php'
const PAGE_SIZE = 50 // 上游每页硬限（传更大值也只回 50 条）
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 翻页深度保护上限：上游页数字段异常（如 totalPages 巨大）时硬停，防死循环 */
export const MAX_PAGES = 10
/** 全量配方条数门槛（2026-12-04 实测 155 条，留约六五折余量）：不足按上游
 *  残缺处理整轮上抛——空/残缺快照不许整包覆盖 quartermaster.json 清空排行页 */
export const QUARTERMASTER_MIN_ITEMS = 100

async function getJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json', Referer: `${BASE}/ammo-exchange` },
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${new URL(url).pathname}`)
  return res.json()
}

/**
 * 翻页拉全部配方：p 从 1 递增，直到 p > totalPages 或空页；MAX_PAGES 硬停。
 * @param {{fetchJson?:Function}} opts fetchJson 可注入替身（离线自测）
 * @returns {Promise<{recipes:Array, meta:object}>} 全量配方行 + 末页 meta
 * @throws ok!==true / recipes 非数组 / 全部页为空
 */
export async function fetchQuartermasterRaw({ fetchJson = getJson } = {}) {
  let recipes = []
  let meta = {}
  let upstreamAt = '' // 首个非空页级 fetchedAt（末页实测可能为空串，版本取值不靠末页）
  for (let p = 1; p <= MAX_PAGES; p++) {
    const j = await fetchJson(`${BASE}${API_PATH}?p=${p}&pageSize=${PAGE_SIZE}`)
    const d = j?.data
    const rows = d?.recipes
    if (j?.ok !== true || !Array.isArray(rows)) {
      throw new Error(`ammo-exchange 形状异常（p=${p}，ok=${j?.ok}，recipes=${Array.isArray(rows) ? rows.length : typeof rows}）`)
    }
    recipes = recipes.concat(rows)
    if (!upstreamAt && typeof d?.fetchedAt === 'string' && d.fetchedAt) upstreamAt = d.fetchedAt
    meta = d || {}
    const totalPages = Math.round(Number(d?.totalPages))
    if (!Number.isFinite(totalPages) || p >= totalPages || rows.length === 0) break
  }
  if (!recipes.length) throw new Error('ammo-exchange 全部页为空')
  return { recipes, meta: { ...meta, fetchedAt: upstreamAt } }
}

/* ---------- 整形（纯函数，selftest 覆盖） ---------- */

const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** 材料行整形：丢上游展示层噪声（gradeColor/gradeCls 是其站点样式类）；
 *  count/unitPrice/materialCost 显式判空——num(null)=0，缺失会被冒充成 0 */
export function buildQuartermasterMaterial(m) {
  const pick = (v) => (v == null ? null : num(v))
  return {
    objectId: String(m?.objectId ?? ''),
    name: typeof m?.name === 'string' ? m.name : '',
    grade: num(m?.grade),
    gradeLabel: typeof m?.gradeLabel === 'string' ? m.gradeLabel : null,
    pic: typeof m?.iconUrl === 'string' ? m.iconUrl : null,
    count: pick(m?.count),
    unitPrice: pick(m?.unitPrice),
    materialCost: pick(m?.materialCost),
    hasPrice: m?.hasPrice === true,
  }
}

/** 配方行整形（纯函数，selftest 用）：camelCase 直映射 + 数值安全化。
 *  返回 null = 行不可用（缺产出名或产出条数非法） */
export function buildQuartermasterRecipe(r) {
  if (!r || typeof r !== 'object') return null
  const output = r.output && typeof r.output === 'object' ? r.output : {}
  const name = typeof output.name === 'string' ? output.name : ''
  if (!name) return null
  const outputCount = num(r.outputCount)
  if (outputCount == null || outputCount < 1) return null
  return {
    id: num(r.id),
    department: typeof r.department === 'string' ? r.department : null,
    mainType: typeof r.mainType === 'string' ? r.mainType : null,
    category: typeof r.category === 'string' ? r.category : null,
    output: {
      objectId: String(output.objectId ?? ''),
      name,
      grade: num(output.grade),
      gradeLabel: typeof output.gradeLabel === 'string' ? output.gradeLabel : null,
      pic: typeof output.iconUrl === 'string' ? output.iconUrl : null,
      currentPrice: num(output.currentPrice),
    },
    outputCount,
    outputUnitPrice: num(r.outputUnitPrice),
    outputValue: num(r.outputValue),
    exchangeFee: num(r.exchangeFee),
    materialCost: num(r.materialCost),
    estimatedProfit: num(r.estimatedProfit),
    profitRate: num(r.profitRate),
    hasMissingPrice: r.hasMissingPrice === true,
    materialsCount: num(r.materialsCount),
    materials: (Array.isArray(r.materials) ? r.materials : [])
      .map(buildQuartermasterMaterial)
      .filter((m) => m.name),
  }
}

/** 上游 fetchedAt（北京墙钟 'YYYY-MM-DD HH:mm(:ss)?'）→ 'YYYYMMDDHHmm'；
 *  全缺失/不合规退回抓取时刻（口径同 tradehouse deriveVersion，正则放宽到带秒） */
export function deriveQuartermasterVersion(upstreamAt, fallbackIso = new Date().toISOString()) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::\d{2})?$/.exec(String(upstreamAt || ''))
  if (m) return `${m[1]}${m[2]}${m[3]}${m[4]}${m[5]}`
  const d = new Date(fallbackIso)
  const p = (n) => String(n).padStart(2, '0')
  const bj = new Date(d.getTime() + 8 * 3600 * 1000)
  return `${bj.getUTCFullYear()}${p(bj.getUTCMonth() + 1)}${p(bj.getUTCDate())}${p(bj.getUTCHours())}${p(bj.getUTCMinutes())}`
}

/** 全量配方 → 契约快照（纯函数，selftest 用） */
export function buildQuartermasterSnapshot(recipes, meta = {}, { fetchedAt = new Date().toISOString() } = {}) {
  const items = (Array.isArray(recipes) ? recipes : [])
    .map((r) => buildQuartermasterRecipe(r))
    .filter(Boolean)
  const feeRaw = Number(meta.exchangeFeeRate)
  return {
    version: deriveQuartermasterVersion(meta.fetchedAt, fetchedAt),
    fetchedAt,
    source: 'yunmaku-ammo-exchange',
    stale: meta.stale === true,
    exchangeFeeRate: Number.isFinite(feeRaw) && feeRaw >= 0 ? feeRaw : null,
    items,
    stats: {
      total: items.length,
      profitable: items.filter((i) => i.estimatedProfit != null && i.estimatedProfit > 0).length,
      missingPrice: items.filter((i) => i.hasMissingPrice).length,
    },
  }
}

/* ---------- 循环 ---------- */

/**
 * 抓一轮：翻页拉全 → 条数门槛（残缺整轮上抛不写盘）→ 落盘快照。
 * @param {{webDir?:string, fetchJson?:Function, now?:string, minItems?:number}} opts
 *   minItems 门槛可注入（selftest 小桩绕开真实规模）
 * @returns {Promise<{version:string, total:number, profitable:number}>}
 */
export async function runQuartermasterCycle({
  webDir, fetchJson = getJson, now, minItems = QUARTERMASTER_MIN_ITEMS,
} = {}) {
  const dir = webDir || process.cwd()
  const fetchedAt = now ? new Date(now).toISOString() : new Date().toISOString()
  const { recipes, meta } = await fetchQuartermasterRaw({ fetchJson })
  const snap = buildQuartermasterSnapshot(recipes, meta, { fetchedAt })
  if (snap.stats.total < minItems) {
    throw new Error(`军需处配方条数 ${snap.stats.total} < 门槛 ${minItems}（上游形状异常或维护期？）`)
  }
  await writeSnapshotPair(dir, path.join('market', 'quartermaster.json'), JSON.stringify(snap))
  return { version: snap.version, total: snap.stats.total, profitable: snap.stats.profitable }
}

/* ---------- CLI：单跑 / 常驻监控（selftest import 时不执行） ---------- */

const IS_CLI =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (IS_CLI) {
  const argv = process.argv.slice(2)
  const INTERVAL_MIN = argv.includes('--interval') ? Number(argv[argv.indexOf('--interval') + 1]) || 10 : 10
  const ONCE = argv.includes('--once')
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const WEB_DIR = path.join(ROOT, 'apps', 'web')

  async function cycle() {
    try {
      const r = await runQuartermasterCycle({ webDir: WEB_DIR })
      console.log(
        `[${new Date().toLocaleString('zh-CN')}] version ${r.version} · 配方 ${r.total} 条 · 正利润 ${r.profitable} 条`,
      )
    } catch (e) {
      console.error(`[${new Date().toLocaleString('zh-CN')}] 军需处配方抓取失败: ${e.message}`)
    }
  }

  if (ONCE) {
    await cycle()
  } else {
    console.log(`军需处配方监控启动：每 ${INTERVAL_MIN} 分钟一轮（Ctrl+C 退出）`)
    await cycle()
    const schedule = () => setTimeout(async () => { await cycle(); schedule() }, INTERVAL_MIN * 60 * 1000)
    schedule()
  }
}
