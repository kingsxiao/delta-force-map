/* ============================================================
   quartermaster-selftest.mjs — 军需处配方快照纯逻辑离线自测
   ------------------------------------------------------------
   覆盖（quartermaster.mjs 的可测面，网络全走注入桩）：
     ① buildQuartermasterMaterial：字段映射 + 上游样式噪声（gradeColor/
        gradeCls）丢弃 + 数值污染安全化
     ② buildQuartermasterRecipe：正常行映射 / 缺产出名 → null /
        outputCount 非法 → null / materials 无名行剔除
     ③ deriveQuartermasterVersion：带秒 / 不带秒北京墙钟解析 / 不合规回退
     ④ buildQuartermasterSnapshot：stats 统计 / exchangeFeeRate 安全化 /
        stale 透传
     ⑤ fetchQuartermasterRaw（桩）：翻页聚合 / totalPages 终止 / 空页终止 /
        MAX_PAGES 硬停 / ok!==true 与 recipes 非数组上抛
     ⑥ runQuartermasterCycle（桩 + 临时目录）：快照落盘、条数门槛整轮上抛
        旧档不被覆盖（管线用例以 minItems:0 关闭门槛专测落盘）
   全部通过 exit 0；失败写 stderr 后 exit 1。
   用法：node server/market/quartermaster-selftest.mjs
   ============================================================ */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  buildQuartermasterMaterial,
  buildQuartermasterRecipe,
  deriveQuartermasterVersion,
  buildQuartermasterSnapshot,
  fetchQuartermasterRaw,
  runQuartermasterCycle,
  MAX_PAGES,
  QUARTERMASTER_MIN_ITEMS,
} from './quartermaster.mjs'

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}
const checks = []
const check = (name, fn) => checks.push([name, fn])

/** 上游配方行样例（2026-12-04 实测形态） */
const RAW_RECIPE = (over = {}) => ({
  id: 134,
  department: '战斗部门',
  mainType: '枪械',
  category: 'weapon',
  output: {
    objectId: '18060000007',
    name: 'SV-98狙击步枪',
    grade: 0,
    gradeLabel: '普通',
    gradeColor: '#9ca3af',
    gradeCls: 'bg-gray-100 text-gray-600',
    iconUrl: 'https://playerhub.df.qq.com/playerhub/60004/object/18060000007.png',
    currentPrice: 126000,
  },
  outputCount: 1,
  outputUnitPrice: 126000,
  outputValue: 126000,
  exchangeFee: 16380,
  materialCost: 48186,
  estimatedProfit: 61434,
  profitRate: 127.49,
  hasMissingPrice: false,
  materialsCount: 3,
  materials: [
    { objectId: '15080050077', name: '调料套组', grade: 2, gradeLabel: '标准', gradeColor: '#22c55e', gradeCls: 'bg-green-100', iconUrl: 'https://playerhub.df.qq.com/playerhub/60004/object/15080050077.png', count: 2, unitPrice: 6779, materialCost: 13558, hasPrice: true },
    { objectId: '15080050026', name: '战队之刃', grade: 3, gradeLabel: '优秀', gradeColor: '#3b82f6', gradeCls: 'bg-blue-100', iconUrl: 'https://playerhub.df.qq.com/playerhub/60004/object/15080050026.png', count: 1, unitPrice: 23902, materialCost: 23902, hasPrice: true },
  ],
  ...over,
})

/* ---------- ① 材料行整形 ---------- */

check('buildQuartermasterMaterial：映射 + 丢弃样式噪声 + 数值污染安全化', () => {
  const m = buildQuartermasterMaterial(RAW_RECIPE().materials[0])
  assert(m.objectId === '15080050077' && m.name === '调料套组', JSON.stringify(m))
  assert(m.grade === 2 && m.gradeLabel === '标准', 'grade/gradeLabel')
  assert(m.pic?.includes('15080050077.png'), 'pic ← iconUrl')
  assert(m.count === 2 && m.unitPrice === 6779 && m.materialCost === 13558 && m.hasPrice === true, '数值')
  assert(!('gradeColor' in m) && !('gradeCls' in m), '样式噪声应丢弃')
  const bad = buildQuartermasterMaterial({ name: 'x', count: 'abc', unitPrice: null, hasPrice: 'yes' })
  assert(bad.count === null && bad.unitPrice === null, '非法数值 → null')
  assert(bad.hasPrice === false, 'hasPrice 非布尔 true → false')
})

/* ---------- ② 配方行整形 ---------- */

check('buildQuartermasterRecipe：正常行映射', () => {
  const r = buildQuartermasterRecipe(RAW_RECIPE())
  assert(r.id === 134 && r.department === '战斗部门' && r.mainType === '枪械', '基础字段')
  assert(r.output.objectId === '18060000007' && r.output.name === 'SV-98狙击步枪', 'output')
  assert(r.output.currentPrice === 126000 && !('gradeColor' in r.output), 'output 数值 + 噪声丢弃')
  assert(r.outputValue === 126000 && r.exchangeFee === 16380 && r.materialCost === 48186, '账目字段')
  assert(r.estimatedProfit === 61434 && r.profitRate === 127.49, '利润字段')
  assert(r.materials.length === 2 && r.materialsCount === 3, 'materials')
  assert(r.hasMissingPrice === false, 'hasMissingPrice')
})

check('buildQuartermasterRecipe：缺产出名 / outputCount 非法 → null；无名材料剔除', () => {
  assert(buildQuartermasterRecipe(null) === null, 'null 行')
  assert(buildQuartermasterRecipe(RAW_RECIPE({ output: { objectId: 'x' } })) === null, '缺产出名')
  assert(buildQuartermasterRecipe(RAW_RECIPE({ outputCount: 0 })) === null, 'outputCount=0')
  assert(buildQuartermasterRecipe(RAW_RECIPE({ outputCount: 'abc' })) === null, 'outputCount 非法')
  const r = buildQuartermasterRecipe(RAW_RECIPE({
    materials: [{ name: '好材料', count: 1, unitPrice: 5, materialCost: 5, hasPrice: true }, { count: 2 }],
  }))
  assert(r.materials.length === 1 && r.materials[0].name === '好材料', '无名材料剔除')
})

/* ---------- ③ 版本推导 ---------- */

check('deriveQuartermasterVersion：北京墙钟带秒 / 不带秒 / 不合规回退', () => {
  assert(deriveQuartermasterVersion('2026-12-04 11:31:52') === '202612041131', '带秒')
  assert(deriveQuartermasterVersion('2026-12-04 11:31') === '202612041131', '不带秒')
  // 回退：固定 ISO → 北京墙钟（+8h）
  assert(deriveQuartermasterVersion('', '2026-12-04T03:31:52Z') === '202612041131', '回退北京墙钟')
  assert(deriveQuartermasterVersion('garbage', '2026-12-04T15:00:00Z') === '202612042300', '垃圾值回退')
})

/* ---------- ④ 快照组装 ---------- */

check('buildQuartermasterSnapshot：stats / exchangeFeeRate / stale / version', () => {
  const rows = [
    RAW_RECIPE(),
    RAW_RECIPE({ id: 2, output: { objectId: 'y', name: 'B弹', currentPrice: 100 }, estimatedProfit: -50, profitRate: -5 }),
    RAW_RECIPE({ id: 3, output: { objectId: 'z', name: 'C弹', currentPrice: 100 }, estimatedProfit: 10, profitRate: 2, hasMissingPrice: true }),
    { garbage: true },
  ]
  const snap = buildQuartermasterSnapshot(rows, { exchangeFeeRate: 0.13, stale: false, fetchedAt: '2026-12-04 11:31:52' }, { fetchedAt: '2026-12-04T03:32:00Z' })
  assert(snap.version === '202612041131', 'version ← 上游 fetchedAt')
  assert(snap.source === 'yunmaku-ammo-exchange' && snap.stale === false, 'source/stale')
  assert(snap.exchangeFeeRate === 0.13, 'exchangeFeeRate')
  assert(snap.stats.total === 3, `total（垃圾行剔除）: ${snap.stats.total}`)
  assert(snap.stats.profitable === 2, `profitable: ${snap.stats.profitable}`)
  assert(snap.stats.missingPrice === 1, 'missingPrice')
  const badFee = buildQuartermasterSnapshot(rows, { exchangeFeeRate: 'x' })
  assert(badFee.exchangeFeeRate === null, '非法费率 → null')
})

/* ---------- ⑤ 翻页拉取 ---------- */

/** 桩：按 p 返回预置页（记录请求路径供断言） */
function pageStub(pages, log = []) {
  return async (url) => {
    log.push(url)
    const p = Number(new URL(url).searchParams.get('p'))
    return { ok: true, data: pages[p - 1] }
  }
}

check('fetchQuartermasterRaw：翻页聚合 + totalPages 终止 + 请求路径', async () => {
  const log = []
  const { recipes, meta } = await fetchQuartermasterRaw({
    fetchJson: pageStub([
      { recipes: [RAW_RECIPE()], total: 2, totalPages: 2, exchangeFeeRate: 0.13, stale: false, fetchedAt: '2026-12-04 11:31:52' },
      { recipes: [RAW_RECIPE({ id: 2, output: { objectId: 'y', name: 'B弹' } })], total: 2, totalPages: 2 },
    ], log),
  })
  assert(recipes.length === 2, `两页应聚合 2 条，实 ${recipes.length}`)
  assert(meta.totalPages === 2, 'meta 取末页')
  assert(meta.fetchedAt === '2026-12-04 11:31:52', 'fetchedAt 取首个非空（末页缺值不覆盖）')
  assert(log.length === 2 && log[0].includes('p=1') && log[1].includes('p=2'), log.join(' , '))
})

check('fetchQuartermasterRaw：空页提前终止 / MAX_PAGES 硬停', async () => {
  const log = []
  // 第 2 页起为空（totalPages 异常巨大）：空页即停，聚合仍得第 1 页的 1 条
  const { recipes: early } = await fetchQuartermasterRaw({
    fetchJson: pageStub([
      { recipes: [RAW_RECIPE()], totalPages: 99 },
      { recipes: [], totalPages: 99 },
    ], log),
  })
  assert(early.length === 1 && log.length === 2, `空页终止，log=${log.length}`)
  // totalPages 异常巨大：MAX_PAGES 硬停（不真打 99 页）
  const big = Array.from({ length: MAX_PAGES }, () => ({ recipes: [RAW_RECIPE()], totalPages: 99 }))
  const { recipes } = await fetchQuartermasterRaw({ fetchJson: pageStub(big) })
  assert(recipes.length === MAX_PAGES, `硬停在 ${MAX_PAGES} 页`)
})

check('fetchQuartermasterRaw：ok!==true / recipes 非数组 / 全空 → throw', async () => {
  const cases = [
    [{ ok: false, data: { recipes: [] } }, 'ok!==true'],
    [{ ok: true, data: { recipes: 'x' } }, 'recipes 非数组'],
    [{ ok: true, data: { recipes: [], totalPages: 1 } }, '全部页为空'],
  ]
  for (const [resp, why] of cases) {
    let threw = false
    try {
      await fetchQuartermasterRaw({ fetchJson: async () => resp })
    } catch {
      threw = true
    }
    assert(threw, `${why} 应 throw`)
  }
})

/* ---------- ⑥ 循环与门槛 ---------- */

check('runQuartermasterCycle：落盘快照 + 返回值（minItems:0 关闭门槛）', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'qm-cycle-'))
  try {
    const { mkdirSync } = await import('node:fs')
    mkdirSync(path.join(dir, 'public', 'market'), { recursive: true }) // writeSnapshotPair 写 public/<rel>，不建父目录
    const out = await runQuartermasterCycle({
      webDir: dir,
      minItems: 0,
      now: '2026-12-04T03:32:00Z',
      fetchJson: pageStub([
        { recipes: [RAW_RECIPE()], totalPages: 1, exchangeFeeRate: 0.13, stale: false, fetchedAt: '2026-12-04 11:31:52' },
      ]),
    })
    assert(out.version === '202612041131' && out.total === 1 && out.profitable === 1, JSON.stringify(out))
    const written = JSON.parse(await readFile(path.join(dir, 'public', 'market', 'quartermaster.json'), 'utf8'))
    assert(written.items.length === 1 && written.stats.total === 1, '落盘内容')
    assert(written.source === 'yunmaku-ammo-exchange', '落盘 source')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

check('runQuartermasterCycle：条数门槛整轮上抛，盘上旧档不被覆盖', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'qm-thresh-'))
  try {
    const dirAbs = path.join(dir, 'web')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(path.join(dirAbs, 'public', 'market'), { recursive: true })
    const old = JSON.stringify({ version: 'old', items: [1] })
    writeFileSync(path.join(dirAbs, 'public', 'market', 'quartermaster.json'), old, { flag: 'wx' })
    let threw = false
    try {
      await runQuartermasterCycle({
        webDir: dirAbs,
        now: '2026-12-04T03:32:00Z',
        fetchJson: pageStub([{ recipes: [RAW_RECIPE()], totalPages: 1 }]), // 1 条 < 门槛 100
      })
    } catch {
      threw = true
    }
    assert(threw, '低于门槛应整轮上抛')
    const kept = await readFile(path.join(dirAbs, 'public', 'market', 'quartermaster.json'), 'utf8')
    assert(kept === old, '旧档不被覆盖')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

check('常量 sanity：门槛与翻页上限', () => {
  assert(QUARTERMASTER_MIN_ITEMS >= 100, '门槛不低于 100（实测 155）')
  assert(MAX_PAGES >= 4, '翻页上限须容纳实测 4 页')
})

/* ---------- 跑测 ---------- */

let failed = 0
for (const [name, fn] of checks) {
  try {
    await fn()
    console.log(`✓ ${name}`)
  } catch (e) {
    failed++
    console.error(`✗ ${name}: ${e.message}`)
  }
}
if (failed) {
  console.error(`\n自测失败：${failed}/${checks.length}`)
  process.exit(1)
}
console.log(`\n自测通过：${checks.length}/${checks.length}`)
