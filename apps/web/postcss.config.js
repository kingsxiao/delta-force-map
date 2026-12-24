import tailwindcss from 'tailwindcss'

// Tailwind 只服务 components/ui（Inspira UI）的组件；入口是 src/assets/styles/tailwind.css，
// 基座约定（preflight 关闭、--ui-* 语义色、加载顺序）写在该文件头与 tailwind.config.js。
export default {
  plugins: [tailwindcss],
}
