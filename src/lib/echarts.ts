// ECharts 公共封装：统一按需注册图表/组件 + 与工作台主题一致的默认配色。
// 只注册首页与后续工作页用到的图表类型（bar/pie/funnel），避免全量引入撑大打包体积。
import * as echarts from "echarts/core"
import { BarChart, PieChart, FunnelChart, LineChart, RadarChart } from "echarts/charts"
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  GraphicComponent,
  TitleComponent,
} from "echarts/components"
import { CanvasRenderer } from "echarts/renderers"

echarts.use([
  BarChart,
  PieChart,
  FunnelChart,
  LineChart,
  RadarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  GraphicComponent,
  TitleComponent,
  CanvasRenderer,
])

// 与 index.css 主题令牌对应的十六进制色板（echarts 不读 CSS 变量，需显式给出）。
// 2026-11-25 首屏优化：色板本体已移到 lib/chartTheme.ts（零 echarts 依赖），此处
// 仅 re-export 保持既有 import 路径不变；历史上色板与本文件的 echarts 注册代码同居，
// 首页为读色板会把整个 echarts 运行时静态拉进首屏。
export { CHART_COLORS, FUNNEL_STAGE_COLORS } from "@/lib/chartTheme"

export { echarts }
