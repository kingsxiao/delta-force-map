<script setup>
/* PageBackdrop — 页头背景带：Inspira Meteors（components/ui）的流星从容器中线上方向左下划过。
   宿主页把本组件放在根容器的第一个子节点，并给根容器挂 .page-fx-host（position: relative，
   各页 scoped 自行声明）。纯装饰、对读屏器隐藏、不占布局、不拦截指针。
   流星的水平起点是相对自身左缘 −400～400px 的随机值（组件原样如此，面向居中的 hero），
   所以这里包一层零宽的中线锚点，让流星铺在容器中央 800px 内，而不是挤在左缘。
   循环动画：系统开启 reduced-motion 时整个不渲染 */
import { useMediaQuery } from '@vueuse/core'
import Meteors from './ui/meteors/Meteors.vue'

defineProps({ count: { type: Number, default: 12 } })

const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
</script>

<template>
  <div v-if="!reducedMotion" class="page-backdrop" aria-hidden="true">
    <div class="fx-origin"><Meteors :count="count" /></div>
  </div>
</template>

<style scoped>
.page-backdrop {
  position: absolute; top: 0; left: 0; right: 0; height: 150px;
  overflow: hidden; pointer-events: none;
  z-index: -1; /* 落在页面所有内容之下、页面底色之上 */
}
.fx-origin { position: absolute; left: 50%; top: 0; width: 0; height: 100%; }
</style>
