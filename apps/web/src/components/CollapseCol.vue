<script setup>
// 折叠列（全站统一）：结构沿袭 legacy 的 .col / .col-head / .col-body / .col-inner，
// 动画用 grid-template-rows 0fr → 1fr（legacy index.html 与 ttk.html 同构实现）。
// open 状态由父组件持有（便于默认展开/联动），点击时 emit('toggle')。
defineProps({
  open: { type: Boolean, default: false },
  label: { type: String, required: true },
  note: { type: String, default: '' },
})

defineEmits(['toggle'])
</script>

<template>
  <div class="col" :class="{ open }">
    <button class="col-head" type="button" :aria-expanded="open" @click="$emit('toggle')">
      <span class="col-label">{{ label }}</span>
      <span v-if="note" class="col-note">{{ note }}</span>
      <svg class="chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          d="M4 6l4 4 4-4"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>
    <div class="col-body">
      <div class="col-inner">
        <slot />
      </div>
    </div>
  </div>
</template>

<style scoped>
.col {
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--card);
  overflow: hidden;
  box-shadow: var(--edge-light);
  transition: border-color var(--t-med) var(--ease), box-shadow var(--t-med) var(--ease);
}
.col + .col { margin-top: var(--sp-3); }
.col:hover {
  border-color: var(--line-hover);
  box-shadow: var(--edge-hover);
}
/* 展开态：提亮描边，折叠列表里一眼可辨哪些已展开 */
.col.open {
  border-color: var(--accent-dim);
  box-shadow: var(--edge-hover);
}
.col-head {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  width: 100%;
  padding: 13px 16px;
  background: none;
  border: 0;
  color: var(--tx-strong);
  cursor: pointer;
  text-align: left;
  font-size: var(--fs-md);
  font-weight: 600;
  line-height: var(--lh-tight); /* 长标题折行时行距不塌缩（button 默认 line-height:normal） */
  transition: background var(--t-med) var(--ease);
}
.col-head:hover { background: var(--row-hover); }
/* 按下态：面再抬一档（--lift），触屏无 hover 时按压可见 */
.col-head:active { background: var(--lift); }
/* 焦点环内缩：.col 有 overflow:hidden（裁圆角与折叠溢出），.col-head 又铺满卡片
   宽——全局 :focus-visible 的 outline 外扩 2px 会被卡片四边裁掉，键盘用户只见
   残环。改画盒内侧（-2px，同顶栏 .tab 的 SiteHeader 手法），环完整可见 */
.col-head:focus-visible { outline-offset: -2px; }
.col-label { flex: 1; min-width: 0; }
.col-note {
  font-size: var(--fs-xs);
  font-weight: 400;
  color: var(--faint);
  white-space: nowrap;
  min-width: 0; /* 窄屏放不下时 note 先于 label 收缩并省略号截断（AmmoTable 的
                   「口径 · N 弹 · 枪名清单」很长），防整行溢出被 .col 裁掉 */
  overflow: hidden;
  text-overflow: ellipsis;
}
.chev {
  flex: none;
  color: var(--faint);
  /* 箭头统一 --t-slow .22s（MOTION.md §3-C 收编三档并存）：略快于折叠体 .25s，
     先转后合，读作同一动作的前导 */
  transition: transform var(--t-slow) var(--ease), color var(--t-fast) var(--ease);
}
.col.open .chev { transform: rotate(180deg); color: var(--accent); }
.col-body {
  display: grid;
  grid-template-rows: 0fr;
  /* 高度动画走 grid-rows 0fr→1fr（只动布局轨，不动画 height）；时长取状态切换档
     --t-panel .25s（--t-collapse 同值历史别名，新代码一律写新名，MOTION.md §2.1） */
  transition: grid-template-rows var(--t-panel) var(--ease);
}
.col.open .col-body { grid-template-rows: 1fr; }
/* 裁剪 + 可见性双保险：仅 overflow 裁剪时内容仍在可访问性树里——收起后读屏器照读、
   键盘还能 Tab 进不可见内容（AmmoTable 现价按钮 / BalanceLog 重试按钮是活的），与
   头部 aria-expanded=false 矛盾。visibility 参与过渡时按 visible 插值：展开即时可见、
   收起等 0fr 动画播完才隐藏，动画观感不变；时长对齐 .col-body 的高度动画 */
.col-inner {
  overflow: hidden;
  visibility: hidden;
  transition: visibility var(--t-panel) var(--ease);
}
.col.open .col-inner { visibility: visible; }
/* RM 下折叠瞬开瞬合：.col-inner 的可见性过渡一并关掉，随 0fr/1fr 瞬时切换 */
@media (prefers-reduced-motion: reduce) {
  .col-head, .chev, .col-body, .col-inner, .col { transition: none; }
}
</style>
