<template>
  <!-- 本地适配三处（原组件面向营销页居中的 hero 大标题）：
       ① 逐字元素由 h1 改为 span——原样每个字渲染一个 h1，放进内容页会出现多个一级标题；
       ② 根容器接 props.class，使用处传 PULLUP_INHERIT（@/lib/utils）即可取消居中并让字号、
          颜色、字距、行高全部继承外层标题；同一组 class 会同时落在根容器与每个字上，
          所以那里只能放对两者都无害的属性，尤其不能传 inline-block（会顶掉根容器的 flex，
          标题被排成竖排）；
       ③ v-for 的 key 由字面改下标——原样以字符为 key，标题里有重复字就会撞 key -->
  <div :class="cn('flex justify-center', props.class)">
    <div
      v-for="(letter, index) in letters"
      :key="index"
    >
      <Motion
        as="span"
        :initial="reducedMotion ? false : pullupVariant.initial"
        :animate="pullupVariant.animate"
        :transition="{
          delay: index * (props.delay ? props.delay : 0.05),
        }"
        :class="
          cn(
            // inline-block 是上方 h1 改 span 的配套：逐字上浮靠 transform，行内盒上不生效
            'inline-block font-display text-center text-4xl font-bold tracking-[-0.02em] text-black drop-shadow-sm md:text-4xl md:leading-[5rem]',
            props.class,
          )
        "
      >
        <span v-if="letter === ' '">&nbsp;</span>
        <span v-else>{{ letter }}</span>
      </Motion>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Motion } from "motion-v";
import { cn } from "@/lib/utils";

interface LetterPullupProps {
  class?: string;
  words: string;
  delay?: number;
}

const props = defineProps<LetterPullupProps>();

// 本地适配：reduced-motion 下不做逐字上浮，文字直接到位
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const letters = props.words.split("");

const pullupVariant = {
  initial: { y: 100, opacity: 0 },
  animate: {
    y: 0,
    opacity: 1,
  },
};
</script>
