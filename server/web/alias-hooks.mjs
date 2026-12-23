/* ============================================================
   alias-hooks.mjs — Node 模块解析钩子：把 @shared/ 别名解析到仓库根 shared/
   ------------------------------------------------------------
   网页端源码经 vite 别名 @shared 引用 shared/js（apps/web/vite.config.js 的
   resolve.alias）。Node 里没有这层别名，直接 import 会报 ERR_MODULE_NOT_FOUND。
   selftest.mjs 用 module.register 挂上本文件后，@shared/js/x.js 与 vite 一样
   落到 <仓库根>/shared/js/x.js。只改写以 @shared/ 开头的说明符，其余说明符
   原样交给默认解析。
   ============================================================ */
const SHARED = new URL('../../shared/', import.meta.url)

export async function resolve(specifier, context, next) {
  if (specifier.startsWith('@shared/')) {
    return next(new URL(specifier.slice('@shared/'.length), SHARED).href, context)
  }
  return next(specifier, context)
}
