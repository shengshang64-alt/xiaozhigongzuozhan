// 图表色板：纯常量、零运行时依赖，从 lib/echarts.ts 拆出。
//
// 为什么单独成文件：首页的商机漏斗 / 胜负复盘两张卡只需要色板来拼 option，
// 但色板原先与 `echarts/core` 的注册代码同文件，导致「只画一张小图」的首页
// 必须把 echarts 运行时（约 570KB raw）静态拖进首屏。色板独立后，首页可以
// 静态引色板、把真正的图表组件改成点击不可见时才动态加载。
// lib/echarts.ts 仍 re-export 本文件的常量，既有 import 路径与取值逐字不变。

// 与 index.css 主题令牌对应的十六进制色板（echarts 不读 CSS 变量，需显式给出）。
export const CHART_COLORS = {
  primary: "#0E7C99",
  primaryDeep: "#0A5D76",
  ink: "#122A31",
  ink3: "#4A6169",
  danger: "#D9534F",
  dangerSoft: "#F3D9D7",
  warn: "#E8973C",
  track: "#E2ECEE",
} as const

// 商机漏斗（阶段分布）配色：由浅青灰渐变到品牌青蓝，阶段越靠后越深。
export const FUNNEL_STAGE_COLORS = [
  "#C6DCE3",
  "#9CC9D4",
  "#7FBAC8",
  "#3CAEC4",
  "#0E7C99",
] as const
