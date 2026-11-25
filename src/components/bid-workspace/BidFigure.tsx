import { useEffect, useMemo, useState } from "react"
import type { FigureSpec } from "@/pages/SolutionStudio/solutionTypes"
import { renderMermaidToSvg } from "@/pages/BidWorkspace/mermaidFigure"
import { buildFigureSvg, tokenPalette } from "./bidFigureSvg"
/** 位图内联渲染体（<img> 加载，失败显示占位提示）——图片来自章节内上传/图模板库 */
function ImageFigureBody({ url, title }: { url: string; title: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <div className="flex h-32 items-center justify-center bg-background text-xs text-muted-foreground">
        配图加载失败（「{title}」），可在章节内重新上传替换
      </div>
    )
  }
  return (
    <div className="bg-background p-2">
      <img
        src={url}
        alt={title}
        loading="lazy"
        className="mx-auto max-w-full rounded-md"
        onError={() => setFailed(true)}
      />
    </div>
  )
}

/** T16：mermaid 型内联渲染体（异步 mermaid.render → SVG；渲染失败显示占位提示，不抛错） */
function MermaidFigureBody({ code, title }: { code: string; title: string }) {
  const [svg, setSvg] = useState("")
  // 渲染结果按 code 缓存：code 变化时旧 svg 由下面的渲染结果覆盖，
  // 不再在 effect 里同步 setSvg("")（那会被 react-hooks/set-state-in-effect 判为「effect 同步置 state」）。
  const [renderedFor, setRenderedFor] = useState("")
  useEffect(() => {
    let alive = true
    renderMermaidToSvg(code).then((markup) => {
      if (alive) {
        setSvg(markup)
        setRenderedFor(code)
      }
    })
    return () => {
      alive = false
    }
  }, [code])
  // code 与已渲染的 code 不一致时视为「渲染中」，避免把上一张图当成本图
  if (!svg || renderedFor !== code) {
    return (
      <div className="flex h-32 items-center justify-center bg-background text-xs text-muted-foreground">
        关系图渲染中…（「{title}」）
      </div>
    )
  }
  return <div className="overflow-x-auto bg-background p-2" dangerouslySetInnerHTML={{ __html: svg }} />
}

/** mermaid 图型的展示标签：gantt 源码识别为甘特图，其余关系图（模块内私有，避免 fast-refresh 导出限制） */
function mermaidFigureLabel(spec: Extract<FigureSpec, { type: "mermaid" }>): string {
  return spec.code.trim().startsWith("gantt") ? "甘特图" : "关系图"
}

/** 章节内配图卡片：标题 + 内联 SVG / mermaid / 位图 */
export function BidFigure({ spec }: { spec: FigureSpec }) {
  const markup = useMemo(() => (spec.type === "mermaid" || spec.type === "image" ? "" : buildFigureSvg(spec, tokenPalette())), [spec])
  const typeLabel =
    spec.type === "architecture"
      ? "架构图"
      : spec.type === "flow"
        ? "流程图"
        : spec.type === "table"
          ? "表格"
          : spec.type === "iconGrid"
            ? "要点矩阵"
            : spec.type === "mermaid"
            ? mermaidFigureLabel(spec)
            : spec.type === "image"
              ? "配图"
              : "界面示意"
  return (
    <figure className="overflow-hidden rounded-lg border border-border bg-card shadow-md">
      <figcaption className="flex min-h-10 items-center justify-between gap-2 border-b border-border px-3 py-2">
        <span className="truncate text-xs font-semibold text-foreground">{spec.title}</span>
        <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{typeLabel}</span>
      </figcaption>
      {spec.type === "mermaid" ? (
        <MermaidFigureBody code={spec.code} title={spec.title} />
      ) : spec.type === "image" ? (
        <ImageFigureBody url={spec.url} title={spec.title} />
      ) : (
        <div className="bg-background p-2" dangerouslySetInnerHTML={{ __html: markup }} />
      )}
    </figure>
  )
}
