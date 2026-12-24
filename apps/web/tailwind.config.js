import animate from 'tailwindcss-animate'
import { addBackgrounds } from '@inspira-ui/plugins'
import palette from 'tailwindcss/colors'

/* 把主题里的 Tailwind 默认调色板注册成 :root 变量（--blue-500 等），供极光等背景组件取色。
   官方 setupInspiraUI 做的是同一件事，但它会把全部主题色都写进 :root，其中 card / accent
   与项目 base.css 的令牌同名，而本文件的输出排在 base.css 之后，会按源序覆盖掉项目令牌。
   这里只放行默认调色板的族名，语义色键（指向 --ui-*）一律不注册。 */
function addPaletteVariables() {
  return {
    handler: ({ addBase, theme }) => {
      const vars = {}
      const walk = (obj, prefix) => {
        for (const [key, value] of Object.entries(obj)) {
          const name = prefix + (key === 'DEFAULT' ? '' : `-${key}`)
          if (value && typeof value === 'object') walk(value, name)
          else vars[name] = value
        }
      }
      const families = {}
      for (const family of Object.keys(palette)) {
        const value = theme(`colors.${family}`)
        if (value !== undefined) families[family] = value
      }
      walk(families, '--')
      addBase({ ':root': vars })
    },
  }
}

/* Inspira UI（shadcn-vue 风格的复制源码组件，apps/web/src/components/ui）的样式基座。
   只服务这些组件；现有页面的样式仍全部走 base.css / motion.css 与各视图 scoped。
   · preflight 关闭：Tailwind 的元素重置会覆盖全站手写样式所依赖的浏览器默认值，
     组件需要的默认值改由 tailwind.css 的 .ui-scope 作用域补回
   · 语义色一律指向 --ui-* 前缀变量（定义在 tailwind.css）：Inspira 文档的
     hsl(var(--card)) 写法与项目令牌 --card / --accent / --border 同名，照搬会互相覆盖
   · 圆角对接 base.css 的 --radius（8px）：lg 即项目卡片圆角档
   · content 扫描全部页面源码：现有 class 与工具类同名时工具类也会生成并排在后面加载。
     已排查（/tmp 一次性脚本，逐类人工核对）只有区块类 block 与 display:block 同名，
     三处使用都是 <section>，本身即块级，不受影响；block 又是 Inspira 组件常用类，
     不能屏蔽。给现有元素新加 Tailwind 类时注意它与 scoped 样式的层叠关系
   · 本文件是 ESM，开发服务器进程会缓存它：改完必须重启 npm run dev 才生效 */
export default {
  darkMode: 'selector',
  content: ['./index.html', './src/**/*.{vue,js,ts}'],
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        border: 'var(--ui-border)',
        input: 'var(--ui-input)',
        ring: 'var(--ui-ring)',
        background: 'var(--ui-background)',
        foreground: 'var(--ui-foreground)',
        primary: { DEFAULT: 'var(--ui-primary)', foreground: 'var(--ui-primary-foreground)' },
        secondary: { DEFAULT: 'var(--ui-secondary)', foreground: 'var(--ui-secondary-foreground)' },
        muted: { DEFAULT: 'var(--ui-muted)', foreground: 'var(--ui-muted-foreground)' },
        accent: { DEFAULT: 'var(--ui-accent)', foreground: 'var(--ui-accent-foreground)' },
        destructive: { DEFAULT: 'var(--ui-destructive)', foreground: 'var(--ui-destructive-foreground)' },
        card: { DEFAULT: 'var(--ui-card)', foreground: 'var(--ui-card-foreground)' },
        popover: { DEFAULT: 'var(--ui-popover)', foreground: 'var(--ui-popover-foreground)' },
      },
      borderRadius: {
        xl: 'calc(var(--radius) + 4px)',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
    },
  },
  plugins: [animate, addBackgrounds, addPaletteVariables()],
}
