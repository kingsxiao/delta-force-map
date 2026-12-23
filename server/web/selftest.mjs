/* ============================================================
   selftest.mjs — 网页端快照数据链 composable 的离线自测（node 直接运行，零外网）
   ------------------------------------------------------------
   被测对象：apps/web/src/composables/useSnapshotFeed.js（子弹行情、弹种详情、
   模拟盘、异动雷达、交易行、市场指数、战备差价、军需兑换、特勤处制造、每日
   密码十个视图共用的快照加载链）。
   加载方式：仓库的离线自测都跑在 Node 里，而这个 composable 经 vite 别名
   @shared 引用仓库根 shared/js，Node 直接 import 会报 ERR_MODULE_NOT_FOUND。
   所以先用 module.register 挂上 alias-hooks.mjs（把 @shared/ 解析到
   shared/），再动态 import 被测文件。
   环境桩：composable 创建时读全局 location（判定实时通道端点），load() 里
   调全局 fetch，这两处各给一个桩。没有组件实例时 onMounted 不执行，轮询、
   回前台补拉、SSE 都不参与，用例只调用 load()。
   覆盖：
     请求超时：首载挂起时落到错误态并给中文文案、refreshing 复位；默认选项的
     视图同样落到错误态；响应头已到而响应体挂起时同样超时；正常加载后超时
     定时器被摘除；静默刷新超时保留旧数据并给一行提示；被新请求取代的旧请求
     超时不覆盖新请求的状态；超时后再次加载可以恢复；非超时失败的文案不受
     影响；不传 timeoutMs 时默认 20000 毫秒
     模板约定：所有调用 load() 的按钮都带 :disabled="refreshing"
   全部通过 exit 0；失败写 stderr 后 exit 1。
   用法：npm run web:selftest（等价 node server/web/selftest.mjs）
   ============================================================ */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as nodeModule from 'node:module'

// module.register 自 Node 20.6 起提供（package.json engines 要求 >= 20.19）
if (typeof nodeModule.register !== 'function') {
  console.error(`此自测需要 Node >= 20.6（module.register），当前 ${process.version}`)
  process.exit(1)
}
nodeModule.register('./alias-hooks.mjs', import.meta.url)

// vue 的开发版构建会对「组件外调用 onMounted」逐条告警，自测里这些告警只是噪音
process.env.NODE_ENV = 'production'
// composable 创建时读全局 location 来判定实时通道端点；本自测不连通道
globalThis.location = new URL('http://localhost:4173/')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { useSnapshotFeed } = await import(pathToFileURL(path.join(ROOT, 'apps/web/src/composables/useSnapshotFeed.js')).href)

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}
const checks = []
const check = (name, fn) => checks.push([name, fn])
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 给可能永不结束的 load() 兜一个时限。超时逻辑若失效（没有把 signal 传给
 *  fetch，或定时器没有接上），用例在这里失败并说明原因，而不是把自测挂死 */
async function settles(promise, label) {
  let watchdog
  const timeout = new Promise((_, reject) => {
    watchdog = setTimeout(() => reject(new Error(`${label}：请求没有在时限后结束（没有把 signal 传给 fetch，或超时定时器没有接上）`)), 2000)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(watchdog)
  }
}

/** 模拟浏览器的中止行为：fetch 与 res.json() 在 signal 中止时以 AbortError 拒绝 */
const rejectOnAbort = (signal) => new Promise((_, reject) => {
  signal.addEventListener('abort', () => reject(new DOMException('The user aborted a request.', 'AbortError')), { once: true })
})

/** 请求一直挂起（连接或响应体都不完成）的 fetch 桩 */
const hangFetch = (url, init) => {
  assert(init?.signal, 'fetch 桩没有收到 signal：load() 没有把中止信号传给 fetch')
  return rejectOnAbort(init.signal)
}

/** 立刻返回一份合法快照的 fetch 桩 */
const okFetch = (json) => async () => ({ ok: true, status: 200, json: async () => json })

const snap = (version) => ({ version, fetchedAt: '2026-12-22T00:00:00.000Z', items: [{ name: '测试弹种' }] })

const T = 80 // 用例里的超时时限（毫秒），远小于线上的 20 秒；全部用例合计不到一秒
let seq = 0
const mkFeed = (options = {}) => useSnapshotFeed(`selftest-snapshot-${++seq}.json`, { timeoutMs: T, ...options })

/* ---------- 请求超时 ---------- */

check('首载挂起：到时限进入错误态，文案是中文，refreshing 复位', async () => {
  globalThis.fetch = hangFetch
  const feed = mkFeed({ silentNeedsData: true })
  await settles(feed.load(), '首载')
  assert(feed.loadState.value === 'error', `loadState 为 ${feed.loadState.value}`)
  assert(feed.loadError.value === '请求超时，请稍后重试', `loadError 为「${feed.loadError.value}」`)
  assert(feed.refreshing.value === false, 'refreshing 没有复位')
  assert(feed.market.value === null, 'market 应仍为空')
})

check('默认选项的视图（雷达、制造等语义）首载挂起，同样进入错误态', async () => {
  globalThis.fetch = hangFetch
  const feed = mkFeed()
  await settles(feed.load(), '首载')
  assert(feed.loadState.value === 'error' && feed.loadError.value === '请求超时，请稍后重试', `loadState 为 ${feed.loadState.value}，loadError 为「${feed.loadError.value}」`)
  assert(feed.refreshing.value === false, 'refreshing 没有复位')
})

check('响应头已到而响应体挂起，同样超时进入错误态', async () => {
  globalThis.fetch = (url, init) => {
    assert(init.signal, 'fetch 桩没有收到 signal')
    return Promise.resolve({ ok: true, status: 200, json: () => rejectOnAbort(init.signal) })
  }
  const feed = mkFeed({ silentNeedsData: true })
  await settles(feed.load(), '响应体挂起')
  assert(feed.loadState.value === 'error' && feed.loadError.value === '请求超时，请稍后重试', `loadState 为 ${feed.loadState.value}，loadError 为「${feed.loadError.value}」`)
})

check('正常加载后超时定时器被摘除', async () => {
  let signal
  globalThis.fetch = (url, init) => { signal = init.signal; return okFetch(snap(202612220900))() }
  const feed = mkFeed()
  await feed.load()
  await sleep(T * 3)
  assert(feed.loadState.value === 'ready' && feed.market.value.version === 202612220900, '没有进入 ready')
  assert(signal.aborted === false, '加载成功后定时器没有被摘除，过了时限 signal 仍被中止')
})

check('静默刷新超时：保留旧数据，只给一行失败提示', async () => {
  globalThis.fetch = okFetch(snap(202612220900))
  const feed = mkFeed({ silentNeedsData: true })
  await feed.load()
  globalThis.fetch = hangFetch
  await settles(feed.load({ silent: true, auto: true }), '静默刷新')
  assert(feed.loadState.value === 'ready' && feed.market.value.version === 202612220900, '旧数据没有保留')
  assert(feed.refreshTip.value === '刷新失败，仍显示之前的数据' && feed.refreshTipKind.value === 'warn', `提示为「${feed.refreshTip.value}」`)
  assert(feed.refreshing.value === false, 'refreshing 没有复位')
})

check('被新请求取代的旧请求超时，不覆盖新请求的状态', async () => {
  let calls = 0
  globalThis.fetch = (url, init) => {
    calls++
    return calls === 1 ? rejectOnAbort(init.signal) : okFetch(snap(202612221000))()
  }
  const feed = mkFeed()
  const stale = feed.load({ silent: true, auto: true }) // 旧请求：挂起
  await feed.load() // 新请求：立刻成功
  assert(feed.loadState.value === 'ready' && feed.market.value.version === 202612221000, '新请求没有落地')
  await settles(stale, '被取代的旧请求')
  await sleep(T * 2)
  assert(feed.loadState.value === 'ready' && feed.market.value.version === 202612221000, '旧请求的超时覆盖了新请求的状态')
  assert(feed.loadError.value === '' && feed.refreshTip.value === '' && feed.refreshing.value === false, '旧请求的超时写入了错误信息')
})

check('超时后再次加载可以恢复', async () => {
  globalThis.fetch = hangFetch
  const feed = mkFeed({ silentNeedsData: true })
  await settles(feed.load(), '首载')
  globalThis.fetch = okFetch(snap(202612221000))
  await feed.load()
  assert(feed.loadState.value === 'ready' && feed.market.value.version === 202612221000 && feed.refreshing.value === false, `loadState 为 ${feed.loadState.value}`)
})

check('非超时失败的文案不受影响（非 2xx 与 JSON 解析失败）', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 503 })
  const http = mkFeed({ silentNeedsData: true })
  await http.load()
  assert(http.loadState.value === 'error' && http.loadError.value === 'HTTP 503', `loadError 为「${http.loadError.value}」`)
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token') } })
  const bad = mkFeed({ silentNeedsData: true })
  await bad.load()
  assert(bad.loadState.value === 'error' && bad.loadError.value === '行情数据格式异常，请稍后重试', `loadError 为「${bad.loadError.value}」`)
})

check('不传 timeoutMs 时默认 20000 毫秒', async () => {
  globalThis.fetch = hangFetch
  const seen = []
  const realSetTimeout = globalThis.setTimeout
  // load() 在第一个 await 之前同步调用 setTimeout，这次调用里的毫秒数就是默认时限
  globalThis.setTimeout = (fn, ms, ...args) => { seen.push(ms); return realSetTimeout(fn, ms, ...args) }
  try {
    useSnapshotFeed('selftest-snapshot-default.json').load()
  } finally {
    globalThis.setTimeout = realSetTimeout
  }
  assert(seen.includes(20000), `setTimeout 的毫秒数为 ${JSON.stringify(seen)}，应为 20000`)
})

/* ---------- 模板约定 ---------- */

check('模板约定：所有调用 load() 的按钮都带 :disabled="refreshing"', async () => {
  const src = path.join(ROOT, 'apps/web/src')
  const offenders = []
  for (const dir of ['views', 'components']) {
    for (const file of await readdir(path.join(src, dir))) {
      if (!file.endsWith('.vue')) continue
      const text = await readFile(path.join(src, dir, file), 'utf8')
      for (const tag of text.matchAll(/<button\b[^>]*>/gs)) {
        if (/@click="[^"]*\bload\(/.test(tag[0]) && !/:disabled="refreshing"/.test(tag[0])) {
          offenders.push(`${dir}/${file}:${text.slice(0, tag.index).split('\n').length}`)
        }
      }
    }
  }
  assert(offenders.length === 0, `缺少 :disabled="refreshing" 的按钮：${offenders.join('、')}`)
})

/* ---------- 跑测 ---------- */

let failed = 0
for (const [name, fn] of checks) {
  try {
    await fn()
    console.log(`✓ ${name}`)
  } catch (e) {
    failed++
    console.error(`✗ ${name}\n  ${e.message}`)
  }
}
if (failed) {
  console.error(`\n${failed}/${checks.length} 项失败`)
  process.exit(1)
}
console.log(`\n全部 ${checks.length} 项通过（离线模式，fetch 走注入桩）`)
process.exit(0)
