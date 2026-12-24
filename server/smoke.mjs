// smoke.mjs — 构建产物真实浏览器冒烟验证（自包含、零 npm 依赖，node >= 22：原生 fetch/WebSocket，低版本启动即友好报错）
// CDP 驱动模板（原照搬已随地图模块删除的 verify-effects.mjs，现为本仓库唯一浏览器验证脚本）。
// 前置：本脚本只 spawn headless Chrome，不拉起 preview server——先另开终端运行：
//   npm run preview -- --port 4173 --strictPort
// 用法:
//   node server/smoke.mjs                     # 默认 http://localhost:4173/，截图到 shots/vue-smoke/
//   node server/smoke.mjs <baseUrl> <shotsDir>
// 注意：src/router.js 用 createWebHashHistory（hash 路由，静态托管免 SPA fallback），
//       当前十二个入口：/#/ammo radar craft secrets keycards index trade quartermaster loadout paper ttk account（'/'→/#/ammo）。
//       另有 /ammo 的三条附加入口：两条带 query 的深链（hash query 还原断言）、一条手机视口的返回流（点进详情页再返回）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const argv = process.argv.slice(2);
const BASE = (argv[0] || 'http://localhost:4173').replace(/\/+$/, '');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // 仓库根（server/ 上溯）
const SHOTS = argv[1] || path.join(ROOT, 'shots', 'vue-smoke'); // 仓库相对默认，脱离本机绝对路径
fs.mkdirSync(SHOTS, { recursive: true });

// Node 20（package.json engines 下限）无全局 WebSocket——置于 spawn Chrome 之前：
// 死得早不拉孤儿进程，报错自解释而非误导性 ReferenceError
if (typeof WebSocket === 'undefined') {
  console.error('此脚本需要 Node >= 22（原生 WebSocket），当前 ' + process.version
    + '；dev/build 不受影响（package.json engines >=20.19），仅检查脚本需 22');
  process.exit(1);
}

/* CDP 端口：--remote-debugging-port=0 由内核自动分配（多实例并行天然不冲突、
   不受残留 Chrome 占口影响），实际监听地址从本实例 stderr 的
   "DevTools listening on ws://…" 行读取——归属确定，不会错连别人的 Chrome。 */

/* 行情页 hash query 还原断言（AmmoMarketView.vue buildQuery / applyQuery）：读控制条的选中态、
   搜索框、全表行与地址栏，供下面三条 /ammo 附加入口共用；extra 是返回流追加的字段 */
const AMMO_QUERY_STATE = `{
  tabs: document.querySelectorAll('.site-topbar .tab').length,
  hash: location.hash,
  signal: (document.querySelector('[aria-label="信号筛选"] .chip[aria-pressed="true"]') || {textContent: null}).textContent?.trim() ?? null,
  grade: (document.querySelector('[aria-label="品级筛选"] .chip[aria-pressed="true"]') || {textContent: null}).textContent?.trim() ?? null,
  dayTrade: (document.querySelector('[aria-label="持有周期筛选"] .chip-dt') || {getAttribute: () => null}).getAttribute('aria-pressed') ?? null,
  q: (document.querySelector('.page input.search') || {value: null}).value ?? null,
  sort: (document.querySelector('[aria-label="排序"] .chip[aria-pressed="true"]') || {textContent: null}).textContent?.trim() ?? null,
  sortTitle: (document.querySelector('[aria-label="排序"] .chip[aria-pressed="true"]') || {getAttribute: () => null}).getAttribute('title') ?? null,
  rows: document.querySelectorAll('.page .tbl tbody tr.data-row').length,
  rowNames: [...document.querySelectorAll('.page .tbl tbody tr.data-row .a-name')].slice(0, 3).map((e) => e.textContent.trim()),
  count: (document.querySelector('.page .tbl-zone')?.closest('section')?.querySelector('.block-h .bhc') || {textContent: null}).textContent?.trim() ?? null
}`;
const ammoAssert = (extra) => `JSON.stringify(Object.assign(${AMMO_QUERY_STATE}${extra ? `, { ${extra} }` : ''}))`;

// 每个 tab：路由路径（用于报告）、实际访问 URL、截图文件名、DOM 断言
const ROUTES = [
  {
    // 特勤处制造（CraftView）：断言口径同雷达——离开 loading 到任一终态即可
    // （.hero/.ctl-bar=ready、.state-card=empty/error），不设行数门槛。
    route: '/craft', file: 'craft.png', expectActive: '特勤处制造',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .hero').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      hero: document.querySelectorAll('.page .hero').length,
      ctlBars: document.querySelectorAll('.page .ctl-bar').length,
      tblRows: document.querySelectorAll('.page .tbl tbody tr').length,
      stateCards: document.querySelectorAll('.page .state-card').length
    })`,
    ok: s => s.tabs === 12 && s.activeTab === '特勤处制造' && (s.h1 || '').includes('特勤处制造') && (s.hero >= 1 || s.stateCards >= 1),
  },
  {
    route: '/ttk', file: 'ttk.png', expectActive: 'TTK 排行',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && document.querySelectorAll('.ttk-page').length === 1
            && document.querySelectorAll('.rk-row').length >= 1
            && document.querySelectorAll('.seg-btn').length >= 1`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      rankRows: document.querySelectorAll('.rk-row').length,
      champCards: document.querySelectorAll('.champs .champ').length,
      segBtns: document.querySelectorAll('.seg-btn').length,
      segOnBtns: document.querySelectorAll('.seg-btn.on').length
    })`,
    ok: s => s.tabs === 12 && s.activeTab === 'TTK 排行' && s.rankRows >= 1 && s.segBtns >= 1,
  },
  {
    // 账号（AccountView）：未登录态显示登录/注册表单（.auth-stage/.auth-card），
    // 已登录态显示账号面板——冒烟环境（preview/serve 未登录）预期走 auth-stage。
    route: '/account', file: 'account.png', expectActive: '账号',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.compact-head h1')
            && (document.querySelectorAll('.auth-stage').length >= 1 || document.querySelectorAll('.auth-card').length >= 1)`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      authStage: document.querySelectorAll('.auth-stage').length,
      authForm: document.querySelectorAll('.auth-card form').length,
      submitBtn: document.querySelectorAll('.auth-card .submit').length
    })`,
    ok: s => s.tabs === 12 && (s.activeTab === '账号' || s.activeTab === '登录') && (s.h1 || '') === '账号' && s.authStage >= 1 && s.authForm >= 1,
  },
  {
    // 子弹行情：loadState 四态（loading/ready/empty/error，AmmoMarketView.vue），
    // 断言只要求离开 loading 到达任一终态（.block=ready、.state-card=empty/error
    // 健康骨架页），不设行数门槛——无数据部署时 empty 也不应误报失败。
    route: '/ammo', file: 'ammo.png', expectActive: '子弹行情',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .block').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      blocks: document.querySelectorAll('.page .block').length,
      stateCards: document.querySelectorAll('.page .state-card').length
    })`,
    ok: s => s.tabs === 12 && s.activeTab === '子弹行情' && (s.h1 || '').includes('子弹价格监控') && (s.blocks >= 1 || s.stateCards >= 1),
  },
  {
    // 行情页 hash query 还原：有效值逐字段还原进控制条。URL 故意用非规范键序——若实现在挂载时
    // 误触发 router.replace，键序会被改写成 buildQuery 的顺序，下面的 hash 等值断言即失败
    route: '/ammo?q=M995&dir=asc&sort=price&dayTrade=1&grade=4&signal=BUY', file: 'ammo-query.png', expectActive: '子弹行情',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .block').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: ammoAssert(),
    ok: s => s.tabs === 12 && s.hash === '#/ammo?q=M995&dir=asc&sort=price&dayTrade=1&grade=4&signal=BUY'
      && (s.signal || '').startsWith('买入') && s.grade === '4' && s.dayTrade === 'true' && s.q === 'M995'
      && s.sort === '当前价格' && s.sortTitle === '当前升序，再点切换方向',
  },
  {
    // 非法值一律丢弃回默认：signal / grade / dayTrade 不合法视作未提供；sort=price 合法但缺 dir 时
    // 回落该键的默认方向（降序，见 SORT_DIR）；URL 原样保留、不被改写
    route: '/ammo?sort=price&signal=HACK&grade=abc&dayTrade=true', file: 'ammo-query-invalid.png', expectActive: '子弹行情',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .block').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: ammoAssert(),
    ok: s => s.tabs === 12 && s.hash === '#/ammo?sort=price&signal=HACK&grade=abc&dayTrade=true'
      && (s.signal || '').startsWith('全部') && s.grade === '全部品级' && s.dayTrade === 'false' && s.q === ''
      && s.sort === '当前价格' && s.sortTitle === '当前降序，再点切换方向',
  },
  {
    // 行情页返回流（本改动的主要承诺，改动前必失败）：手机视口下点品级 4、点「当前价格」排序、
    // 再点一次切成升序，点行进详情页，点「返回行情全表」，断言地址栏、chip、方向与行列表都和
    // 离开时一致。行点击只在 ≤680px 视口才跳详情页（桌面是行内展开），所以自带 viewport；
    // 等待一律用 until 轮询（返回后行情页先出骨架，等它重新就绪）。末尾把控制条滚进视口，
    // 让截图拍得到保留下来的 chip（.reveal 区块要进视口才显示）
    route: '/ammo', name: '/ammo(返回流)', file: 'ammo-return.png', expectActive: '子弹行情',
    viewport: { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .block').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    steps: [
      { eval: `document.querySelector('[aria-label="品级筛选"] .chip:nth-child(3)').click(); true` },
      { until: `location.hash === '#/ammo?grade=4'`, untilMs: 5000 },
      { eval: `document.querySelector('[aria-label="排序"] .chip:nth-child(5)').click(); true` },
      { until: `location.hash === '#/ammo?grade=4&sort=price'`, untilMs: 5000 },
      { eval: `document.querySelector('[aria-label="排序"] .chip:nth-child(5)').click(); true` },
      { until: `location.hash === '#/ammo?grade=4&sort=price&dir=asc'`, untilMs: 5000 },
      { eval: `window.__wfA = { rows: document.querySelectorAll('.page .tbl tbody tr.data-row').length, names: [...document.querySelectorAll('.page .tbl tbody tr.data-row .a-name')].map((e) => e.textContent.trim()) }; document.querySelector('.page .tbl tbody tr.data-row').click(); true` },
      { until: `!!document.querySelector('.wrap.page.dt .dt-title')` },
      { eval: `document.querySelector('.dt-head .back').click(); true` },
      { until: `location.hash === '#/ammo?grade=4&sort=price&dir=asc' && !!document.querySelector('.page input.search') && document.querySelectorAll('.page .tbl tbody tr.data-row').length >= 1` },
      { wait: 300 },
      { eval: `document.querySelector('.page .ctl-bar').scrollIntoView({ block: 'center' }); true` },
      { wait: 900 },
      { eval: `window.__wfB = { rows: document.querySelectorAll('.page .tbl tbody tr.data-row').length, names: [...document.querySelectorAll('.page .tbl tbody tr.data-row .a-name')].map((e) => e.textContent.trim()) }; window.__wfB.same = window.__wfB.rows === window.__wfA.rows && JSON.stringify(window.__wfB.names) === JSON.stringify(window.__wfA.names); true` },
    ],
    assert: ammoAssert('same: !!window.__wfB?.same'),
    ok: s => {
      const m = /^(\d+) \/ \d+ 种$/.exec(s.count || '');
      return s.tabs === 12 && s.hash === '#/ammo?grade=4&sort=price&dir=asc' && s.grade === '4'
        && s.sort === '当前价格' && s.sortTitle === '当前升序，再点切换方向'
        && s.rows >= 1 && s.same === true && !!m && Number(m[1]) === s.rows;
    },
  },
  {
    // 异动雷达（MarketRadarView）：断言口径同子弹行情——离开 loading 到任一
    // 终态即可（.ctl-bar/.tbl-scroll=ready、.state-card=empty/error），不设行数门槛。
    route: '/radar', file: 'radar.png', expectActive: '异动雷达',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .ctl-bar').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      ctlBars: document.querySelectorAll('.page .ctl-bar').length,
      stateCards: document.querySelectorAll('.page .state-card').length
    })`,
    ok: s => s.tabs === 12 && s.activeTab === '异动雷达' && (s.h1 || '').includes('全品类异动雷达') && (s.ctlBars >= 1 || s.stateCards >= 1),
  },
  {
    // 每日密码（SecretsView）：断言口径同上——离开 loading 到任一终态
    // （.sec-grid=ready、.state-card=empty/error）。preview 静态环境吃 public/
    // 里已落盘的 secrets 快照，ready（密码卡 + 复制按钮）应为常态。
    route: '/secrets', file: 'secrets.png', expectActive: '每日密码',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .sec-grid').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      cards: document.querySelectorAll('.page .sec-card').length,
      copyBtns: document.querySelectorAll('.page .sec-copy').length,
      figs: document.querySelectorAll('.page .sec-fig img').length,
      stateCards: document.querySelectorAll('.page .state-card').length
    })`,
    ok: s => s.tabs === 12 && s.activeTab === '每日密码' && (s.h1 || '').includes('每日密码') && ((s.cards >= 1 && s.copyBtns >= 1) || s.stateCards >= 1),
  },
  {
    // 刷卡点（KeycardSpotsView）：静态数据页，无接口依赖——六图切换 + 底图点位 + 清单 + 详情卡。
    // 断言默认图（零号大坝）：6 个地图标签、7 个点位按钮与 7 行清单；未选中时没有详情卡。
    route: '/keycards', file: 'keycards.png', expectActive: '刷卡点',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && document.querySelectorAll('.page .kc-mk').length >= 1`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      mapTabs: document.querySelectorAll('.page .kc-tab').length,
      markers: document.querySelectorAll('.page .kc-mk').length,
      rows: document.querySelectorAll('.page .kc-row').length,
      detail: document.querySelectorAll('.page .kc-detail').length
    })`,
    ok: s => s.tabs === 12 && s.activeTab === '刷卡点' && (s.h1 || '').includes('刷卡点') && s.mapTabs === 6 && s.markers === 7 && s.rows === 7 && s.detail === 0,
  },
  {
    // 刷卡点截图流：深链到航天基地（5 个点位），选中带三张截图的第 5 个点位，断言详情卡里三张
    // 缩略图都加载出来、出处指回游民点位页；点第一张打开大图（原生 dialog），方向键翻到第二张，
    // 再点关闭——断言 dialog 收起、页面滚动锁解除、焦点回到触发它的缩略图。
    route: '/keycards?map=hangtianjidi', name: '/keycards(截图流)', file: 'keycards-shots.png', expectActive: '刷卡点',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && document.querySelectorAll('.page .kc-mk').length === 5`,
    steps: [
      { eval: `document.querySelectorAll('.page .kc-row-main')[4].click(); true` },
      { until: `document.querySelectorAll('.page .kc-detail .kc-shot img').length === 3
                 && [...document.querySelectorAll('.page .kc-detail .kc-shot img')].every((im) => im.complete && im.naturalWidth > 0)` },
      { eval: `document.querySelectorAll('.page .kc-shot')[0].click(); true` },
      { until: `document.querySelector('.kc-lb')?.open === true && !!document.querySelector('.kc-lb-img.ld')` },
      { eval: `window.__kcLb = { open: document.querySelector('.kc-lb').open, n: document.querySelector('.kc-lb-n')?.textContent.trim(), lock: document.documentElement.style.overflow, w: Math.round(document.querySelector('.kc-lb-img').getBoundingClientRect().width) }; document.querySelector('.kc-lb').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); true` },
      { until: `document.querySelector('.kc-lb-n')?.textContent.trim() === '2 / 3' && !!document.querySelector('.kc-lb-img.ld')` },
      { eval: `document.querySelector('.kc-lb-x').click(); true` },
      { until: `document.querySelector('.kc-lb')?.open === false` },
      { wait: 500 },
    ],
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      mapTabs: document.querySelectorAll('.page .kc-tab').length,
      markers: document.querySelectorAll('.page .kc-mk').length,
      rows: document.querySelectorAll('.page .kc-row').length,
      detail: document.querySelectorAll('.page .kc-detail').length,
      shots: document.querySelectorAll('.page .kc-detail .kc-shot img').length,
      shotsLoaded: [...document.querySelectorAll('.page .kc-detail .kc-shot img')].filter((im) => im.complete && im.naturalWidth > 0).length,
      shotSrc: (document.querySelector('.page .kc-shot-cap a') || {getAttribute: () => null}).getAttribute('href'),
      lb: window.__kcLb || null,
      lbOpen: document.querySelector('.kc-lb')?.open ?? null,
      lock: document.documentElement.style.overflow,
      focusBack: document.activeElement?.classList.contains('kc-shot') ?? false
    })`,
    ok: s => s.tabs === 12 && s.activeTab === '刷卡点' && s.mapTabs === 6 && s.markers === 5 && s.rows === 5
      && s.detail === 1 && s.shots === 3 && s.shotsLoaded === 3
      && /gamersky\.com\/tools\/map\/.*landmarkId=858937/.test(s.shotSrc || '')
      && s.lb?.open === true && s.lb.n === '1 / 3' && s.lb.lock === 'hidden' && s.lb.w > 500
      && s.lbOpen === false && s.lock === '' && s.focusBack === true,
  },
  {
    // 市场指数（MarketIndexView）：总览 hero（.all-level）+ 五市场卡（.mk-card）；
    // preview 静态环境吃 public/market/index.json，ready 应为常态。
    route: '/index', file: 'index.png', expectActive: '市场指数',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .mk-card').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      heroLevel: (document.querySelector('.page .all-level') || {textContent: null}).textContent?.trim() ?? null,
      mkCards: document.querySelectorAll('.page .mk-card').length,
      stateCards: document.querySelectorAll('.page .state-card').length
    })`,
    ok: s => s.tabs === 12 && s.activeTab === '市场指数' && (s.h1 || '').includes('市场指数') && ((s.mkCards >= 1 && !!s.heroLevel) || s.stateCards >= 1),
  },
  {
    // 交易行全览（TradeHouseView）：筛选条 + 榜单行（120/页）；数据 ~1750 件。
    route: '/trade', file: 'trade.png', expectActive: '交易行',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .tbl tbody tr').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      rows: document.querySelectorAll('.page .tbl tbody tr').length,
      segBtns: document.querySelectorAll('.page .seg-btn').length,
      pager: document.querySelectorAll('.page .pager').length,
      stateCards: document.querySelectorAll('.page .state-card').length
    })`,
    ok: s => s.tabs === 12 && s.activeTab === '交易行' && (s.h1 || '').includes('交易行全览') && ((s.rows >= 1 && s.segBtns >= 1) || s.stateCards >= 1),
  },
  {
    // 军需兑换（QuartermasterView）：部门 seg + 榜单行（正利润默认筛）；preview
    // 静态环境吃 public/market/quartermaster.json 已落盘快照，ready 应为常态。
    route: '/quartermaster', file: 'quartermaster.png', expectActive: '军需兑换',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .tbl tbody tr').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      rows: document.querySelectorAll('.page .tbl tbody tr').length,
      segBtns: document.querySelectorAll('.page .seg-btn').length,
      stateCards: document.querySelectorAll('.page .state-card').length
    })`,
    ok: s => s.tabs === 12 && s.activeTab === '军需兑换' && (s.h1 || '').includes('军需处兑换排行') && ((s.rows >= 1 && s.segBtns >= 1) || s.stateCards >= 1),
  },
  {
    // 战备值差价（LoadoutView）：榜单行；小时级数据 preview 吃已落盘快照。
    route: '/loadout', file: 'loadout.png', expectActive: '战备差价',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .tbl tbody tr').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      rows: document.querySelectorAll('.page .tbl tbody tr').length,
      stateCards: document.querySelectorAll('.page .state-card').length
    })`,
    ok: s => s.tabs === 12 && (s.activeTab === '战备差价') && (s.h1 || '').includes('战备值差价') && (s.rows >= 1 || s.stateCards >= 1),
  },
  {
    // 子弹模拟盘（PaperView）：账户总览 hero（.acc-equity）+ 标的表；纯本地纸面
    // 交易，账户态在 localStorage（冒烟环境恒为新户，总权益 = 本金）。
    route: '/paper', file: 'paper.png', expectActive: '模拟盘',
    ready: `document.querySelectorAll('.site-topbar .tab').length === 12
            && !!document.querySelector('.wrap.page .compact-head h1')
            && (document.querySelectorAll('.page .acc-equity').length >= 1 || document.querySelectorAll('.page .state-card').length >= 1)`,
    assert: `JSON.stringify({
      tabs: document.querySelectorAll('.site-topbar .tab').length,
      activeTab: (document.querySelector('.site-topbar .tab.active') || {textContent: null}).textContent?.trim() ?? null,
      h1: (document.querySelector('.compact-head h1') || {textContent: null}).textContent?.trim() ?? null,
      equity: (document.querySelector('.page .acc-equity') || {textContent: null}).textContent?.trim() ?? null,
      bullets: document.querySelectorAll('.page .tbl tbody tr').length,
      stateCards: document.querySelectorAll('.page .state-card').length
    })`,
    ok: s => s.tabs === 12 && s.activeTab === '模拟盘' && (s.h1 || '').includes('子弹模拟盘') && ((s.equity === '10,000,000' && s.bullets >= 1) || s.stateCards >= 1),
  },
];

const consoleErrors = []; // 每条附 route 归属
const pageErrors = [];
const results = [];
let chrome;
let profileDir = null;
let ws = null;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/* ---------- 可选交互流（ROUTES 条目的 steps 字段，默认没有）：就绪后依次执行，供「点进再返回」
   这类要走完一段动线的入口用。三种步骤：
     eval   页面内表达式（键入搜索词、点行、点返回之类），执行后固定歇 300ms
     wait   固定等待毫秒
     until  轮询等待的表达式（每 200ms 一次，直到 untilMs 毫秒，默认 15000）；超时不单独报错，
            后面的 assert 读到的就是没走完的状态，ok 判定自然不过 ---------- */
async function runSteps(S, steps) {
  for (const st of steps || []) {
    if (st.wait) { await sleep(st.wait); continue; }
    if (st.eval) {
      await S('Runtime.evaluate', { expression: st.eval, returnByValue: true });
      await sleep(300);
      continue;
    }
    if (st.until) {
      for (let i = 0; i < Math.ceil((st.untilMs ?? 15000) / 200); i++) {
        await sleep(200);
        try {
          const r = await S('Runtime.evaluate', { expression: st.until, returnByValue: true });
          if (r.result.value === true) break;
        } catch { /* 导航瞬间 evaluate 可能抛错，继续轮询 */ }
      }
    }
  }
}

try {
  profileDir = fs.mkdtempSync('/tmp/smoke-vue-');
  // stderr 用 pipe 并持续消费：既读取 DevTools 监听地址，也避免从不读取的
  // pipe 写满 64KB 卡死 Chrome（对 verify-effects.mjs 经验的改进）
  let devtoolsWsUrl = null;
  let stderrTail = '';
  chrome = spawn(CHROME, [
    '--remote-debugging-port=0',
    '--headless=new',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--enable-unsafe-webgpu',
    `--user-data-dir=${profileDir}`,
    '--window-size=1440,900',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  chrome.stderr.on('data', d => {
    if (devtoolsWsUrl) return;
    stderrTail += d.toString();
    const m = stderrTail.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) devtoolsWsUrl = m[1];
  });

  async function waitDevtools() {
    for (let i = 0; i < 150; i++) {
      if (devtoolsWsUrl) return devtoolsWsUrl;
      await sleep(100);
    }
    throw new Error('Chrome DevTools 未就绪（stderr 无 listening 行）');
  }

  ws = new WebSocket(await waitDevtools());
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP WebSocket 连接失败')); });

  let id = 0;
  const pend = new Map();
  function send(method, params = {}, sessionId) {
    return new Promise((res, rej) => {
      const i = ++id;
      pend.set(i, { res, rej });
      ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  // sessionId → 当前 route（错误按 tab 归属，互不串扰）
  const routeBySession = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) {
      const { res, rej } = pend.get(m.id);
      pend.delete(m.id);
      m.error ? rej(new Error(m.error.message)) : res(m.result);
      return;
    }
    if (!m.method || !m.sessionId) return;
    const route = routeBySession.get(m.sessionId) || '?';
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      consoleErrors.push({ route, text: m.params.args.map(a => a.value ?? a.description ?? '').join(' ') });
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      pageErrors.push({ route, text: d.exception?.description || d.text });
    }
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      // 豁免：本地可选 live 通道（127.0.0.1:8787 SSE）连接被拒是设计内分支——
      // AmmoMarketView 的 connectLive 在 error 回调里关闭连接、回落 60s 轮询并
      // 标注 down 态；冒烟环境不跑 live 服务必然触发。按 entry.url 精确豁免，
      // 其余资源错误（含其他 ERR_CONNECTION_REFUSED）照常归集拦截。
      if (!String(m.params.entry.url || '').startsWith('http://127.0.0.1:8787/'))
        consoleErrors.push({ route, text: m.params.entry.text });
    }
  };
  // WS 意外断开（Chrome 被杀等）时 reject 全部 pending——fail loud 进 catch，
  // 而不是挂死在未决的顶层 await（实测 exit code 13）
  ws.onclose = () => { for (const { rej } of pend.values()) rej(new Error('CDP WebSocket 已关闭')); pend.clear(); };

  for (const R of ROUTES) {
    const url = `${BASE}/#${R.route === '/' ? '/' : R.route}`;
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    routeBySession.set(sessionId, R.route);
    const S = (m, p) => send(m, p, sessionId);
    await S('Page.enable');
    await S('Runtime.enable');
    await S('Log.enable');
    await S('Emulation.setDeviceMetricsOverride', R.viewport || { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); // 交互流入口可自带 viewport

    // 每个 tab 用独立 target（独立 document），console/page error 天然按页分组
    const nav = await S('Page.navigate', { url });
    if (nav.errorText) throw new Error(`${R.route} 导航失败: ${nav.errorText}`);

    // 等渲染稳定：轮询该页 ready 表达式（Vue 挂载 + 关键内容就绪），慢机器友好
    let ready = false;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      const r = await S('Runtime.evaluate', { expression: R.ready, returnByValue: true });
      if (r.result.value === true) { ready = true; break; }
    }
    await sleep(1500); // 再留 1.5s 稳定（reveal 动画/懒加载收尾）
    if (R.steps) await runSteps(S, R.steps); // 交互流入口：走完动线再断言

    const ev = await S('Runtime.evaluate', { expression: R.assert, returnByValue: true });
    let state = null;
    try { state = JSON.parse(ev.result.value); } catch {}
    const pass = ready && !!state && R.ok(state);

    fs.writeFileSync(path.join(SHOTS, R.file),
      Buffer.from((await S('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })).data, 'base64'));

    results.push({
      route: R.route,
      name: R.name,
      url,
      ready,
      pass,
      state,
      shot: R.file,
      consoleErrors: consoleErrors.filter(x => x.route === R.route),
      pageErrors: pageErrors.filter(x => x.route === R.route),
    });
    await send('Target.closeTarget', { targetId });
  }

  const allOk = results.length === ROUTES.length && results.every(r => r.pass)
    && consoleErrors.length === 0 && pageErrors.length === 0;

  console.log('SMOKE ' + JSON.stringify({
    ok: allOk,
    base: BASE,
    summary: results.map(r =>
      `${r.name || r.route}:${r.pass ? 'PASS' : 'FAIL'}(ready=${r.ready} ${JSON.stringify(r.state)})`).join(' | '),
    consoleErrors,
    pageErrors,
    results,
    screenshots: ROUTES.map(r => path.join(SHOTS, r.file)),
  }, null, 2));
  process.exitCode = allOk ? 0 : 1;
} catch (err) {
  console.log('SMOKE ' + JSON.stringify({
    ok: false,
    summary: 'harness error: ' + (err && err.message || err),
    consoleErrors,
    pageErrors,
    results,
    screenshots: [],
  }, null, 2));
  process.exitCode = 1;
} finally {
  try { ws && ws.close(); } catch {}
  if (chrome) {
    chrome.kill();
    await new Promise(r => { chrome.once('exit', () => r(null)); setTimeout(r, 2000); });
  }
  if (profileDir) { try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {} }
}
