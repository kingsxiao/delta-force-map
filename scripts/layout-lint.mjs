// layout-lint.mjs — 排版与布局确定性体检（自包含、零 npm 依赖，node >= 22 原生 WebSocket）。
// CDP 驱动模板与 shot.mjs / server/smoke.mjs 同源（spawn headless Chrome，--remote-debugging-port=0，
// 多实例并行天然不冲突）。三者分工：smoke 是构建产物 DOM 断言门禁；shot 把页面渲染成截图供视觉审查；
// 本脚本把「看得见的排版 / 布局问题」量成数字——不替代人眼审美，只报量得出来的：
//   overflow  页面级横向溢出（手机端最致命：整页可左右拖、或被 overflow:hidden 切掉够不着）
//             ＋ 断点扫描（360 → 1920 共 14 档宽度逐档量 scrollWidth）
//   clipped   文字被容器裁掉且没有省略号 / 行数钳制（信息静默丢失）
//   contrast  文字对比度低于 WCAG AA（正文 4.5:1、大字 3:1；叠在图片 / 渐变 / 被遮挡的不下结论）
//   cramped   多行文字行高过紧（行高 / 字号 < 1.3）
//   unrevealed 滚动触发后仍未入场的区块（.reveal 无 .in，opacity:0 = 内容不可见）
//   console   页面 console 报错 / 未捕获异常（与 before 比只看新增的）
// 以上六项进 --compare 回归判定。以下为观测项（写进报告供审查参考，不判回归）：
//   ellipsis 省略号截断数 · spill 文字溢出自身盒子 · smallTargets 可点目标 < 24px · tinyText < 12px 文字
//   fontSizes 字号档位分布 · offScale 偏离字阶令牌的字号 · fonts 字体族 · h1 数量 / 标题跳级 · imgNoAlt 无 alt 图片
// 用法：
//   node scripts/layout-lint.mjs <baseUrl> <outJson> [--only ammo,ttk] [--sweep off] [--token <jwt>]
//   node scripts/layout-lint.mjs --compare <beforeJson> <afterJson> [--log <txt>]
// 输出：量测模式写 JSON 报告并打印逐页一行摘要（退出码 0 = 跑完，有问题也只记录；非 0 = Chrome 起不来）；
//       --compare 打印逐项增减（可选落盘 --log），退出码 0 = 无回归，1 = 有回归，2 = 用法 / 数据错误。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 量测对象：三档常规视口全量体检 + 14 档宽度只量横向溢出 ---------- */
const VIEWS = [
  { id: 'desktop', w: 1440, h: 900, dsf: 1, mobile: false },
  { id: 'tablet', w: 820, h: 1180, dsf: 1, mobile: false },
  { id: 'mobile', w: 390, h: 844, dsf: 2, mobile: true },
];
const SWEEP = [360, 390, 414, 479, 480, 640, 679, 680, 819, 820, 1023, 1024, 1280, 1920];

/* ---------- 页面表：就绪判定口径与 server/smoke.mjs 对齐（顶栏 12 个 tab + 离开骨架态） ---------- */
const TABS = `document.querySelectorAll('.site-topbar .tab').length === 12`;
const HEAD = `!!document.querySelector('.wrap.page .compact-head h1')`;
const STATE = `document.querySelectorAll('.page .state-card').length >= 1`;
const done = (extra) => `${TABS} && !document.querySelector('.page .sk-view') && (${extra})`;
const rows = `document.querySelectorAll('.page .tbl tbody tr').length >= 1`;
const PAGES = [
  { id: 'ammo', title: '子弹行情', route: '/ammo',
    ready: done(`${HEAD} && (document.querySelectorAll('.page .block').length >= 1 || ${STATE})`) },
  { id: 'ammo-item', title: '弹种详情', route: null,
    ready: done(`document.querySelectorAll('.wrap.page.dt .dt-title').length >= 1`) },
  { id: 'radar', title: '异动雷达', route: '/radar',
    ready: done(`${HEAD} && (document.querySelectorAll('.page .ctl-bar').length >= 1 || ${STATE})`) },
  { id: 'trade', title: '交易行全览', route: '/trade', ready: done(`${HEAD} && (${rows} || ${STATE})`) },
  { id: 'quartermaster', title: '军需兑换', route: '/quartermaster', ready: done(`${HEAD} && (${rows} || ${STATE})`) },
  { id: 'index', title: '市场指数', route: '/index',
    ready: done(`${HEAD} && (document.querySelectorAll('.page .mk-card').length >= 1 || ${STATE})`) },
  { id: 'craft', title: '特勤处制造', route: '/craft',
    ready: done(`${HEAD} && (document.querySelectorAll('.page .hero').length >= 1 || ${STATE})`) },
  { id: 'loadout', title: '战备值差价', route: '/loadout', ready: done(`${HEAD} && (${rows} || ${STATE})`) },
  { id: 'paper', title: '子弹模拟盘', route: '/paper',
    ready: done(`${HEAD} && (document.querySelectorAll('.page .acc-equity').length >= 1 || ${STATE})`) },
  { id: 'secrets', title: '每日密码', route: '/secrets',
    ready: done(`${HEAD} && (document.querySelectorAll('.page .sec-grid').length >= 1 || ${STATE})`) },
  { id: 'keycards', title: '刷卡点', route: '/keycards',
    ready: done(`${HEAD} && document.querySelectorAll('.page .kc-mk').length >= 1`) },
  { id: 'ttk', title: 'TTK 排行', route: '/ttk',
    ready: done(`document.querySelectorAll('.ttk-page').length === 1 && document.querySelectorAll('.rk-row').length >= 1`) },
  { id: 'account', title: '账号（未登录）', route: '/account',
    ready: done(`document.querySelectorAll('.auth-stage').length >= 1 || document.querySelectorAll('.auth-card').length >= 1`) },
  // 已登录态：--token 注入 localStorage（没有可用会话则跳过并告警，不伪造）
  { id: 'account-in', title: '账号（已登录）', route: '/account', loggedIn: true,
    ready: done(`document.querySelectorAll('.wrap.account-page .who').length >= 1`) },
  { id: 'notfound', title: '404 提示页', route: '/wf-404-probe',
    ready: done(`document.querySelectorAll('.wrap.page.nf').length >= 1`) },
];

const SCALE = [10, 11, 12, 13, 14, 16, 20, 26, 30, 40]; // base.css --fs-* 字阶（px）

/* ---------- 页内量测（同步；在页面上下文执行，不得引用 Node 侧闭包） ---------- */
function PROBE() {
  const docEl = document.documentElement;
  const vw = docEl.clientWidth;
  const styleCache = new Map();
  const cs = (el) => { let s = styleCache.get(el); if (!s) { s = getComputedStyle(el); styleCache.set(el, s); } return s; };
  const ownText = (el) => { let s = ''; for (const n of el.childNodes) if (n.nodeType === 3) s += n.nodeValue; return s.replace(/[ \t\r\n]+/g, ' ').trim(); };
  // 直接文本节点的并集矩形（不含子元素、边框、内边距）：裁切 / 行高 / 对比度都以「字实际占的框」为准
  const textRect = (el) => {
    const rg = document.createRange();
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, n = 0;
    for (const node of el.childNodes) {
      if (node.nodeType !== 3 || !node.nodeValue.trim()) continue;
      rg.selectNodeContents(node);
      for (const r of rg.getClientRects()) {
        if (r.width < 0.5 && r.height < 0.5) continue;
        x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom); n++;
      }
    }
    return n ? { left: x0, top: y0, right: x1, bottom: y1, width: x1 - x0, height: y1 - y0 } : null;
  };
  const label = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    const cls = (el.getAttribute('class') || '').trim().split(/[\s]+/).filter(Boolean).slice(0, 3).join('.');
    if (cls) s += '.' + cls;
    const t = ownText(el).slice(0, 18);
    return t ? s + '「' + t + '」' : s;
  };
  const parseColor = (str) => {
    if (!str) return null;
    let m = /^rgba?\(([^)]+)\)$/.exec(str);
    if (m) {
      const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
      if (p.length < 3 || p.slice(0, 3).some(Number.isNaN)) return null;
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    m = /^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/.exec(str);
    if (m) return { r: +m[1] * 255, g: +m[2] * 255, b: +m[3] * 255, a: m[4] === undefined ? 1 : +m[4] };
    // oklab / oklch（color-mix 未写 in srgb 时的计算值）：转线性 sRGB，色域外裁剪，量级仍可用
    const c = /^oklch\(([\d.]+) ([\d.\-]+) ([\d.\-]+)(?: \/ ([\d.]+))?\)$/.exec(str);
    m = /^oklab\(([\d.]+) ([\d.\-]+) ([\d.\-]+)(?: \/ ([\d.]+))?\)$/.exec(str);
    if (!m && !c) return null;
    let L, A, B, a;
    if (m) { L = +m[1]; A = +m[2]; B = +m[3]; a = m[4] === undefined ? 1 : +m[4]; }
    else { const h = (+c[3] * Math.PI) / 180; L = +c[1]; A = +c[2] * Math.cos(h); B = +c[2] * Math.sin(h); a = c[4] === undefined ? 1 : +c[4]; }
    const l_ = L + 0.3963377774 * A + 0.2158037573 * B;
    const m_ = L - 0.1055613458 * A - 0.0638541728 * B;
    const s_ = L - 0.0894841775 * A - 1.291485548 * B;
    const l = l_ * l_ * l_, mm = m_ * m_ * m_, ss = s_ * s_ * s_;
    const lin = (v) => { v = Math.min(1, Math.max(0, v)); return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; };
    return {
      r: lin(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * ss) * 255,
      g: lin(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * ss) * 255,
      b: lin(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * ss) * 255,
      a,
    };
  };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
  const over = (fg, bg) => (fg.a >= 1 ? fg : { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
  const opCache = new Map();
  // 有效不透明度 = 祖先链乘积：.reveal 未入场 / 占位淡出的文字不参与度量
  const effOp = (el) => {
    let o = 1;
    for (let p = el; p && p.nodeType === 1; p = p.parentElement) {
      let v = opCache.get(p);
      if (v === undefined) { v = Number(cs(p).opacity); opCache.set(p, v); }
      o *= v;
      if (o === 0) break;
    }
    return o;
  };
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width >= 1 && r.height >= 1 && cs(el).visibility === 'visible' && effOp(el) >= 0.6; };

  const res = { vw, pageH: docEl.scrollHeight, overflow: { n: 0, by: 0, cut: false, offenders: [] }, clipped: [], cands: [],
    cramped: [], ellipsis: 0, spill: 0, smallTargets: 0, smallEg: [], tinyText: 0, tinyEg: [],
    sizes: {}, fonts: {}, weights: {}, h1: 0, headingSkips: 0, imgNoAlt: 0, unrevealed: 0, textEls: 0 };

  /* 页面级横向溢出：html / body 取宽者；被 overflow:hidden 切掉的记 cut（够不着的丢失更严重） */
  const sw = Math.max(docEl.scrollWidth, document.body.scrollWidth);
  const ox = cs(docEl).overflowX, box = cs(document.body).overflowX;
  const by = Math.max(0, sw - vw);
  res.overflow.by = Math.round(by);
  res.overflow.cut = by > 1 && (ox === 'hidden' || ox === 'clip' || box === 'hidden' || box === 'clip');
  if (by > 1) {
    res.overflow.n = 1;
    // 责任元素 = 伸出视口右缘、且不在任何横向可滚 / 裁切容器里的元素（文档序，外层在前）
    const inScroller = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (cs(p).overflowX !== 'visible') return true; return false; };
    for (const el of document.body.querySelectorAll('*')) {
      if (!(el instanceof HTMLElement)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > vw + 1 && !inScroller(el)) {
        res.overflow.offenders.push({ el: label(el), by: Math.round(r.right - vw) });
        if (res.overflow.offenders.length >= 8) break;
      }
    }
  }

  const els = document.body.querySelectorAll('*');
  const cands = []; // 对比度待复核元素（与 res.cands 下标对齐，异步复核用）
  for (const el of els) {
    if (!(el instanceof HTMLElement) || el.closest('.skip-link')) continue;
    const t = ownText(el);
    const o = cs(el);
    const isInline = o.display === 'inline' || o.display === 'contents';
    if (!t) continue;
    const tr = textRect(el);
    if (!tr || !shown(el)) continue;
    const fs = parseFloat(o.fontSize);
    if (!(fs >= 4)) continue;
    res.textEls++;
    res.sizes[fs] = (res.sizes[fs] || 0) + 1;
    const fam = /mono/i.test(o.fontFamily) ? 'mono' : 'sans';
    res.fonts[fam] = (res.fonts[fam] || 0) + 1;
    res.weights[o.fontWeight] = (res.weights[o.fontWeight] || 0) + 1;
    if (fs < 11.99) { res.tinyText++; if (res.tinyEg.length < 8) res.tinyEg.push({ fs, t: t.slice(0, 18), el: label(el) }); }

    /* 裁切：自身盒子 → 最近的可滚 / 裁切祖先；省略号与行数钳制算有意截断，记 ellipsis */
    let cutKind = '';
    if (!isInline) {
      const r = el.getBoundingClientRect();
      const left = r.left + el.clientLeft, right = left + el.clientWidth;
      const top = r.top + el.clientTop, bottom = top + el.clientHeight;
      const hx = o.overflowX === 'hidden' || o.overflowX === 'clip', hy = o.overflowY === 'hidden' || o.overflowY === 'clip';
      const clamp = !!o.webkitLineClamp && o.webkitLineClamp !== 'none';
      if (hx && (tr.right > right + 1 || tr.left < left - 1)) { if (o.textOverflow === 'ellipsis') res.ellipsis++; else cutKind = 'x'; }
      if (!cutKind && hy && tr.bottom > bottom + 1) { if (clamp) res.ellipsis++; else cutKind = 'y'; }
      if (!cutKind && o.overflowX === 'visible' && o.whiteSpace === 'nowrap' && tr.width > el.clientWidth + 1) res.spill++;
    }
    if (!cutKind) {
      for (let p = el.parentElement; p && p !== docEl; p = p.parentElement) {
        const op = cs(p).overflowX, opy = cs(p).overflowY;
        if (op === 'visible' && opy === 'visible') continue;
        const ar = p.getBoundingClientRect();
        // 盒子塌到 0 的容器 = 折叠态（grid 0fr 等），里面的字不算被裁
        if (ar.width >= 2 && ar.height >= 2 && shown(p)) {
          const cx = (op === 'hidden' || op === 'clip') && (tr.right > ar.right + 1 || tr.left < ar.left - 1);
          const cy = (opy === 'hidden' || opy === 'clip') && tr.bottom > ar.bottom + 1;
          if (cx || cy) { if (cx && !cy && cs(p).textOverflow === 'ellipsis') res.ellipsis++; else cutKind = cx ? 'x' : 'y'; }
        }
        break; // 只看最近一层：更外层的裁切够不到它
      }
    }
    if (cutKind) { if (res.clipped.length < 12) res.clipped.push({ dir: cutKind, t: t.slice(0, 18), el: label(el) }); else res.clipped.push(null); }

    /* 行高：多行才判；line-height 为 normal 的随字体走，不下结论。留 0.005 容差——
       --lh-tight 1.3 是令牌里的「紧凑」档，不算过紧，别被浮点误差误伤 */
    const lh = parseFloat(o.lineHeight);
    if (o.lineHeight !== 'normal' && lh > 0) {
      const lines = Math.round(tr.height / lh);
      if (lines >= 2 && lh / fs < 1.295) { if (res.cramped.length < 12) res.cramped.push({ lh: +(lh / fs).toFixed(2), t: t.slice(0, 18), el: label(el) }); else res.cramped.push(null); }
    }

    /* 对比度初筛：沿祖先链自根向下合成底色（忽略图片 / 渐变），不达标的留给异步复核证伪 */
    const fg0 = parseColor(o.color);
    const fill = o.webkitTextFillColor ? parseColor(o.webkitTextFillColor) : null;
    if (!fg0 || fg0.a === 0 || (fill && fill.a === 0) || o.mixBlendMode !== 'normal') continue;
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    const chain = [];
    for (let p = el; p && p.nodeType === 1; p = p.parentElement) chain.push(p);
    for (const p of chain.reverse()) { const c = parseColor(cs(p).backgroundColor); if (c && c.a > 0) bg = over(c, bg); }
    const cr = ratio(fg0.a >= 1 ? fg0 : over(fg0, bg), bg);
    const fw = Number(o.fontWeight) || 400;
    const large = fs >= 24 || (fs >= 18.66 && fw >= 700);
    if (cr < (large ? 3 : 4.5)) {
      const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
      res.cands.push({ cr: +cr.toFixed(2), need: large ? 3 : 4.5, fg: hex(fg0), bg: hex(bg), t: t.slice(0, 18), el: label(el) });
      cands.push(el);
    }
  }
  window.__llCands = cands;

  /* 可点目标 < 24px（WCAG 2.5.8 下限；正文行内链接属例外） */
  const small = [];
  for (const el of document.querySelectorAll('a[href],button,input,select,textarea,[role=button],[role=tab],[role=menuitem],[role=option],[role=switch],[role=checkbox],[role=radio]')) {
    if (!(el instanceof HTMLElement)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || !shown(el)) continue; // 1px 视觉隐藏的原生控件由 label 代为呈现
    if (el.tagName === 'A' && cs(el).display === 'inline') continue;
    if (r.width < 24 || r.height < 24) { res.smallTargets++; small.push({ w: Math.round(r.width), h: Math.round(r.height), el: label(el) }); }
  }
  res.smallEg = small.sort((a, b) => a.w * a.h - b.w * b.h).slice(0, 8); // 最小的排前面：它们才是真难点到的
  let prev = 0;
  for (const h of document.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    if (!shown(h)) continue;
    const lv = Number(h.tagName[1]);
    if (lv === 1) res.h1++;
    if (prev && lv > prev + 1) res.headingSkips++;
    prev = lv;
  }
  for (const img of document.images) { const r = img.getBoundingClientRect(); if (!img.hasAttribute('alt') && r.width >= 2 && r.height >= 2) res.imgNoAlt++; }
  const unrev = [];
  for (const e of document.querySelectorAll('.reveal:not(.in), .reveal-group:not(.in)')) { const r = e.getBoundingClientRect(); if (r.width >= 1 && r.height >= 1) { res.unrevealed++; unrev.push(label(e)); } }
  res.unrevealedEg = unrev.slice(0, 6); // 没入场的区块 opacity:0，其内文字量不到：列出以便判断覆盖面
  return res;
}

/* ---------- 对比度复核（异步）：把初筛候选滚进视口，用命中栈证伪「叠在图 / 渐变 / 被遮挡」的误报 ---------- */
async function VERIFY(cap) {
  const cands = window.__llCands || [];
  const keep = [];
  const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  for (let i = 0; i < Math.min(cands.length, cap); i++) {
    const el = cands[i];
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    await raf();
    const r = el.getBoundingClientRect();
    const stack = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const at = stack.findIndex((e) => e === el || e.contains(el) || el.contains(e));
    if (at < 0) continue; // 中心点取不到自己：被盖住或零尺寸，不下结论
    let ok = true;
    for (let k = at + 1; k < stack.length; k++) {
      const e = stack[k], s = getComputedStyle(e);
      // html / body 的背景（噪点 / 光晕）已按底色近似，不当作「叠在图上」
      if (e !== document.body && e !== document.documentElement && (s.backgroundImage !== 'none' || e.tagName === 'IMG' || e.tagName === 'CANVAS' || e.tagName === 'VIDEO')) { ok = false; break; }
      const m = /^rgba?\(([^)]+)\)$/.exec(s.backgroundColor);
      const p = m && m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
      if (p && p.length >= 3 && (p.length < 4 || p[3] >= 0.99)) break; // 第一个实底面之下的层不再影响
    }
    if (ok) keep.push(i);
  }
  window.scrollTo(0, 0);
  return keep;
}

/* ---------- 量测模式：逐页「导航 → 滚动触发懒加载 / 入场 → 三档视口全量体检 → 断点扫描」 ---------- */
// 原始量测 → 报告条目：裁切 / 行高超出示例上限的只留计数；对比度只留复核后站得住的
const pack = (raw, keep) => {
  const strip = (arr) => arr.filter(Boolean);
  return {
    vw: raw.vw, pageH: raw.pageH, overflow: raw.overflow,
    clipped: { n: raw.clipped.length, eg: strip(raw.clipped) },
    contrast: { n: keep.length, eg: keep.slice(0, 12).map((i) => raw.cands[i]) },
    cramped: { n: raw.cramped.length, eg: strip(raw.cramped) },
    ellipsis: raw.ellipsis, spill: raw.spill,
    smallTargets: raw.smallTargets, smallEg: raw.smallEg,
    tinyText: raw.tinyText, tinyEg: raw.tinyEg,
    fontSizes: Object.keys(raw.sizes).map(Number).sort((a, b) => a - b).map((size) => ({ size, n: raw.sizes[size] })),
    // 偏离字阶令牌的字号（base.css --fs-*：10 / 11 / 12 / 13 / 14 / 16 / 20 / 26 / 30 / 40）：出现即有裸字号
    offScale: Object.keys(raw.sizes).map(Number).filter((size) => !SCALE.includes(size)).sort((a, b) => a - b).map((size) => ({ size, n: raw.sizes[size] })),
    fonts: raw.fonts, weights: Object.keys(raw.weights).sort(),
    h1: raw.h1, headingSkips: raw.headingSkips, imgNoAlt: raw.imgNoAlt, unrevealed: raw.unrevealed, unrevealedEg: raw.unrevealedEg, textEls: raw.textEls,
  };
};

async function measure() {
  const BASE = (argv[0] || '').replace(/\/+$/, '');
  const OUT = argv[1];
  if (!BASE || !OUT) { console.error('用法见文件头：node scripts/layout-lint.mjs <baseUrl> <outJson> [--only a,b] [--sweep off] [--token jwt]'); process.exit(2); }
  const only = opt('--only', null);
  const want = only ? new Set(only.split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const sweepOn = opt('--sweep', 'on') !== 'off';
  const token = opt('--token', null);
  const started = Date.now();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  if (typeof WebSocket === 'undefined') { console.error('需要 Node >= 22（原生 WebSocket），当前 ' + process.version); process.exit(2); }

  const report = { meta: { base: BASE, generatedAt: new Date().toISOString(), sweep: sweepOn ? SWEEP : [] }, pages: [], warnings: [] };
  const profileDir = fs.mkdtempSync('/tmp/layout-lint-');
  let chrome, ws = null;
  try {
    let devtoolsWsUrl = null, stderrTail = '', spawnError = '';
    chrome = spawn(CHROME, [
      '--remote-debugging-port=0', '--headless=new',
      '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      `--user-data-dir=${profileDir}`, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    chrome.on('error', (e) => { spawnError = e.message; });
    chrome.stderr.on('data', (d) => {
      if (devtoolsWsUrl) return;
      stderrTail += d.toString();
      const m = stderrTail.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) devtoolsWsUrl = m[1];
    });
    for (let i = 0; i < 150 && !devtoolsWsUrl && !spawnError; i++) await sleep(100);
    if (spawnError) throw new Error('Chrome 起不来：' + spawnError + '（CHROME_PATH=' + CHROME + '）');
    if (!devtoolsWsUrl) throw new Error('Chrome DevTools 未就绪（stderr 无 listening 行）');

    ws = new WebSocket(devtoolsWsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP WebSocket 连接失败')); });
    let id = 0;
    const pend = new Map();
    const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
      const i = ++id;
      pend.set(i, { res, rej });
      ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    // sessionId → 去重后的 console 报错（口径同 shot.mjs：error 级日志 / 异常 / console.error）
    const errs = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) {
        const { res, rej } = pend.get(m.id); pend.delete(m.id);
        m.error ? rej(new Error(m.error.message)) : res(m.result); return;
      }
      if (!m.method || !m.sessionId) return;
      const bucket = errs.get(m.sessionId) || (errs.set(m.sessionId, []), errs.get(m.sessionId));
      const push = (s) => { s = String(s).slice(0, 200); if (bucket.length < 20 && !bucket.includes(s)) bucket.push(s); };
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
        push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      if (m.method === 'Runtime.exceptionThrown')
        push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
      // 本地 live 服务探活（127.0.0.1:8787）在 preview / dev 下恒失败，属预期环境噪声，不计（口径同 shot.mjs）
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !String(m.params.entry.url || '').startsWith('http://127.0.0.1:8787/'))
        push((m.params.entry.url || '') + ' ' + m.params.entry.text);
    };
    ws.onclose = () => { for (const { rej } of pend.values()) rej(new Error('CDP WebSocket 已关闭')); pend.clear(); };

    const evalIn = async (S, expression, awaitPromise = false) => {
      const r = await S('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
      if (r.exceptionDetails) throw new Error('页内脚本异常: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    };
    const waitReady = async (S, expr, tries = 66) => {
      for (let i = 0; i < tries; i++) {
        await sleep(300);
        try { if (await evalIn(S, expr)) return true; } catch { /* 导航瞬间 evaluate 可能抛错，继续轮询 */ }
      }
      return false;
    };
    const setView = (S, v) => S('Emulation.setDeviceMetricsOverride', { width: v.w, height: v.h, deviceScaleFactor: v.dsf, mobile: !!v.mobile });
    // 逐屏下滚再回顶：触发懒加载与 .reveal 入场（未入场的区块 opacity:0，不滚到就量不到）。
    // 必须 behavior:'instant'——html 开着 scroll-behavior:smooth，默认 scrollTo 是动画，
    // 110ms 一步的节奏下实际位置远远落后于目标，区块没真正进过视口
    const scrollPass = (S) => evalIn(S, `(async () => {
      const h = document.documentElement.scrollHeight, step = Math.max(200, window.innerHeight * 0.8);
      for (let y = 0; y <= h; y += step) { window.scrollTo({ top: y, behavior: 'instant' }); await new Promise((r) => setTimeout(r, 130)); }
      window.scrollTo({ top: 0, behavior: 'instant' }); await new Promise((r) => setTimeout(r, 450));
      return h; })()`, true);

    // 已登录态会话：--token 指定，否则注册一次性测试账号（失败只降级为跳过并告警，不伪造登录态）
    let session = null;
    const needLogin = !want || want.has('account-in');
    if (needLogin) {
      if (token) session = { token, user: { username: 'wfvis-token' } };
      else {
        // 用户名规则：2–16 字符、字母 / 数字 / 下划线（server/auth/store.mjs USERNAME_RE），不能用连字符
        const u = 'wfvis_' + Date.now().toString(36);
        try {
          const r = await fetch(`${BASE}/api/auth/register`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ username: u, password: 'Wfv-2026-visual' }),
          });
          if (r.ok) session = await r.json(); else report.warnings.push(`测试账号注册失败(HTTP ${r.status})，跳过已登录态`);
        } catch (err) { report.warnings.push('测试账号注册异常: ' + err.message + '，跳过已登录态'); }
      }
    }
    // 弹种详情页的路由参数：取行情快照第一颗弹
    let itemName = null;
    if (!want || want.has('ammo-item')) {
      try {
        const r = await fetch(`${BASE}/ammo/market.json`);
        if (r.ok) itemName = ((await r.json()).items || []).find((it) => it && it.name)?.name ?? null;
      } catch { /* 取不到快照则跳过详情页 */ }
    }

    for (const page of PAGES) {
      if (want && !want.has(page.id)) continue;
      let route = page.route;
      if (page.id === 'ammo-item') {
        if (!itemName) { report.warnings.push('取不到弹种名，跳过弹种详情页'); continue; }
        route = `/ammo/item/${encodeURIComponent(itemName)}`;
      }
      if (page.loggedIn && !session) { report.warnings.push('无可用会话，跳过 账号（已登录）'); continue; }
      const url = `${BASE}/#${route}`;
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      errs.set(sessionId, []);
      const S = (m, p) => send(m, p, sessionId);
      await S('Page.enable'); await S('Runtime.enable'); await S('Log.enable');
      await setView(S, VIEWS[0]);
      let nav;
      if (page.loggedIn) {
        // 先到目标源再写 localStorage（about:blank 上写不进目标域）。同 URL 再 navigate 只是同文档跳转、
        // 不会重载，应用读不到新会话——必须显式 reload
        await S('Page.navigate', { url });
        await sleep(1200);
        await evalIn(S, `localStorage.setItem('df.auth.token', ${JSON.stringify(session.token)}); localStorage.setItem('df.auth.user', ${JSON.stringify(JSON.stringify(session.user))}); true`);
        nav = await S('Page.reload', { ignoreCache: true });
      } else {
        nav = await S('Page.navigate', { url });
      }
      if (nav.errorText) { report.warnings.push(`${page.title} 导航失败: ${nav.errorText}`); await send('Target.closeTarget', { targetId }); continue; }
      const ready = await waitReady(S, page.ready);
      await sleep(900);
      const entry = { id: page.id, title: page.title, route, ready, views: {}, sweep: [] };
      for (const v of VIEWS) {
        await setView(S, v);
        await sleep(350);
        await scrollPass(S);
        // 还有区块没入场就再等再滚（最多两轮）：仍旧没入场的不是量测时机问题，是页面真没把它们显示出来
        let unrevealed = await evalIn(S, `document.querySelectorAll('.reveal:not(.in), .reveal-group:not(.in)').length`);
        for (let tries = 0; unrevealed > 0 && tries < 2; tries++) {
          await sleep(1500);
          await scrollPass(S);
          unrevealed = await evalIn(S, `document.querySelectorAll('.reveal:not(.in), .reveal-group:not(.in)').length`);
        }
        try { await evalIn(S, 'document.fonts.ready.then(() => true)', true); } catch { /* 字体就绪失败不阻断量测 */ }
        const raw = await evalIn(S, `(${PROBE})()`);
        let keep = [];
        if (raw.cands.length) {
          try { keep = await evalIn(S, `(${VERIFY})(60)`, true); }
          catch (err) { report.warnings.push(`${page.title}@${v.id} 对比度复核异常: ${err.message}`); }
        }
        entry.views[v.id] = pack(raw, keep);
      }
      if (sweepOn) {
        for (const w of SWEEP) {
          await setView(S, { w, h: 900, dsf: w <= 680 ? 2 : 1, mobile: w <= 680 });
          await sleep(230);
          const m = await evalIn(S, `(() => { const d = document.documentElement; return { vw: d.clientWidth, sw: Math.max(d.scrollWidth, document.body.scrollWidth) }; })()`);
          entry.sweep.push({ w, over: Math.max(0, m.sw - m.vw) });
        }
      }
      entry.consoleErrors = errs.get(sessionId) || [];
      report.pages.push(entry);
      const sc = score(entry), vs = Object.values(entry.views);
      console.log(`✓ ${page.title} ${route}${ready ? '' : '（ready 超时，按现状量测）'}｜溢出 ${sc.overflow}｜裁切 ${sc.clipped}｜对比度 ${sc.contrast}｜行高 ${sc.cramped}｜未入场 ${sc.unrevealed}｜省略号 ${vs.reduce((n, v) => n + v.ellipsis, 0)}｜小目标 ${vs.reduce((n, v) => n + v.smallTargets, 0)}｜console ${sc.console}`);
      await send('Target.closeTarget', { targetId });
    }
  } finally {
    try { ws && ws.close(); } catch { /* 忽略 */ }
    try { chrome && chrome.kill(); } catch { /* 忽略 */ }
    setTimeout(() => { try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* 忽略 */ } }, 300).unref();
  }
  report.meta.elapsedMs = Date.now() - started;
  fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
  const tot = report.pages.reduce((n, p) => n + Object.values(score(p)).reduce((a, b) => a + b, 0), 0);
  for (const w of report.warnings) console.log('告警: ' + w);
  console.log(`报告 ${OUT}：${report.pages.length} 页，六项门禁合计 ${tot}，耗时 ${Math.round(report.meta.elapsedMs / 1000)}s`);
}

/* ---------- 对比模式：逐页比六项门禁，只把「变多」判为回归 ---------- */
const GATES = ['overflow', 'clipped', 'contrast', 'cramped', 'unrevealed', 'console'];
function score(page) {
  const views = Object.values(page.views || {});
  const sum = (g) => views.reduce((n, v) => n + (v[g]?.n || 0), 0);
  return {
    overflow: sum('overflow') + (page.sweep || []).filter((s) => s.over > 1).length,
    clipped: sum('clipped'), contrast: sum('contrast'), cramped: sum('cramped'),
    unrevealed: views.reduce((n, v) => n + (v.unrevealed || 0), 0),
    console: (page.consoleErrors || []).length,
  };
}
const detailFor = (g, p) => {
  const out = [];
  for (const [vid, v] of Object.entries(p.views || {})) {
    if (g === 'overflow') {
      if (v.overflow?.n) out.push(`${vid}(${v.vw}px) 溢出 ${v.overflow.by}px${v.overflow.cut ? '·被切掉' : ''}${v.overflow.offenders.slice(0, 3).map((o) => ' ' + o.el).join('')}`);
      continue;
    }
    if (g === 'unrevealed') {
      if (v.unrevealed) out.push(`${vid} ${v.unrevealed} 个区块未入场（opacity:0 不可见）：${(v.unrevealedEg || []).slice(0, 3).join(' ')}`);
      continue;
    }
    const c = v[g];
    if (c?.n) out.push(`${vid} ${c.n} 处：${c.eg.slice(0, 2).map((e) => `${e.el}「${e.t}」${e.cr ? ` ${e.cr}:1（需 ${e.need}）` : ''}${e.dir ? `(${e.dir})` : ''}${e.lh ? ` 行高比 ${e.lh}` : ''}`).join('；')}`);
  }
  if (g === 'overflow') for (const s of p.sweep || []) if (s.over > 1) out.push(`宽 ${s.w}px 溢出 ${s.over}px`);
  return out.slice(0, 6);
};
function compare() {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) { console.error(`读不了报告 ${f}：${err.message}`); process.exit(2); } };
  const before = read(argv[1]), after = read(argv[2]);
  const total = Object.fromEntries(GATES.map((g) => [g, [0, 0]]));
  const reg = [], imp = [], added = []; // added：before 里没有、本轮新量到的页面（不算回归，如实列出）
  const bById = new Map(before.pages.map((p) => [p.id, p]));
  for (const p of after.pages) {
    const b = bById.get(p.id);
    if (!b) { added.push(`${p.id}（${p.title}）`); continue; }
    const sa = score(p), sb = score(b);
    for (const g of GATES) {
      total[g][0] += sb[g]; total[g][1] += sa[g];
      if (g === 'console') {
        const fresh = (p.consoleErrors || []).filter((m) => !(b.consoleErrors || []).includes(m));
        if (fresh.length) reg.push({ id: p.id, title: p.title, gate: g, text: `新增 ${fresh.length} 条报错`, detail: fresh.slice(0, 4) });
      } else if (sa[g] > sb[g]) reg.push({ id: p.id, title: p.title, gate: g, text: `${sb[g]} → ${sa[g]}`, detail: detailFor(g, p) });
      else if (sa[g] < sb[g]) imp.push(`[${g}] ${p.id} ${p.title} ${sb[g]} → ${sa[g]}`);
    }
    if (p.ready === false && b.ready !== false) reg.push({ id: p.id, title: p.title, gate: '就绪', text: '本轮页面未进入就绪态', detail: [] });
  }
  for (const b of before.pages) if (!after.pages.some((p) => p.id === b.id)) reg.push({ id: b.id, title: b.title, gate: '缺失', text: '本轮没有量到这一页', detail: [] });

  const lines = ['布局体检对比', `  before: ${argv[1]}`, `  after:  ${argv[2]}`, reg.length ? `回归 ${reg.length} 项：` : '回归 0 项'];
  // 每条回归带页面 id（形如 [overflow] trade（交易行全览）：…），方便上层工作流按页面派给对应负责人
  reg.forEach((r, i) => { lines.push(`  ${i + 1}. [${r.gate}] ${r.id}（${r.title}）：${r.text}`); for (const d of r.detail) lines.push(`     · ${d}`); });
  if (added.length) lines.push('新量到的页面（before 里没有，不计回归）：' + added.join('、'));
  lines.push(`改善 ${imp.length} 项${imp.length ? '：' + imp.join('；') : ''}`);
  lines.push('合计 ' + GATES.map((g) => `${g} ${total[g][0]}→${total[g][1]}`).join(' · '));
  lines.push(reg.length ? 'RESULT=REGRESSION' : 'RESULT=CLEAN');
  const text = lines.join('\n');
  console.log(text);
  const log = opt('--log', null);
  if (log) { fs.mkdirSync(path.dirname(log), { recursive: true }); fs.writeFileSync(log, text + '\n'); }
  process.exit(reg.length ? 1 : 0);
}

if (argv[0] === '--compare') compare();
else if (!argv.length || argv[0] === '--help') { console.error('用法见文件头注释；--compare <beforeJson> <afterJson> [--log txt] 做回归对比'); process.exit(2); }
else measure().catch((err) => { console.error('致命错误: ' + err.message); for (const w of err.warnings || []) console.error('告警: ' + w); process.exit(1); });
