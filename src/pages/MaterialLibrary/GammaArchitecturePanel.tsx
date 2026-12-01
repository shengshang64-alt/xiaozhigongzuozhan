// 素材库 · Gamma 官方架构图生图
// 状态说明在「库设置」，生成入口在「导入」。密钥只在 sidecar 服务端，本组件不提供 Key 输入。
import { useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import { Loader2, Sparkles } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  GAMMA_ARCHITECTURE_CREDIT_HINT,
  GAMMA_SIZE_OPTIONS,
  GAMMA_TYPE_OPTIONS,
  canUseGammaForArchitecture,
  generateGammaArchitecture,
  probeGammaArchitecture,
  type GammaArchitectureHealth,
  type GammaImageType,
  type GammaSizePreset,
} from "@/lib/gammaArchitecture"

export type GammaIngestInput = {
  dataUrl: string
  name: string
  prompt: string
  width?: number
  height?: number
}

type Props = {
  variant: "status" | "generate"
  onIngest?: (input: GammaIngestInput) => Promise<{ duplicated: boolean }>
}

export function GammaArchitecturePanel({ variant, onIngest }: Props) {
  const navigate = useNavigate()
  const [health, setHealth] = useState<GammaArchitectureHealth | null>(null)
  const [healthLoading, setHealthLoading] = useState(true)
  const [prompt, setPrompt] = useState("")
  const [name, setName] = useState("")
  const [type, setType] = useState<GammaImageType>("illustration")
  const [sizePreset, setSizePreset] = useState<GammaSizePreset>("slide")
  const [busy, setBusy] = useState(false)

  const refresh = async () => {
    setHealthLoading(true)
    try {
      setHealth(await probeGammaArchitecture())
    } finally {
      setHealthLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  const configured = Boolean(health?.configured)
  const ready = Boolean(health?.ok)

  const runGenerate = async () => {
    const guard = canUseGammaForArchitecture(prompt, name)
    if (!guard.ok) {
      toast.warning(guard.reason)
      return
    }
    if (!onIngest) return
    setBusy(true)
    try {
      const result = await generateGammaArchitecture({ prompt, name, type, sizePreset })
      if (!result.ok) {
        toast.error(result.reason)
        if (result.notConfigured) void refresh()
        return
      }
      const itemName = name.trim() || prompt.trim().slice(0, 40) || "Gamma 架构图"
      const ingested = await onIngest({
        dataUrl: result.dataUrl,
        name: itemName,
        prompt,
        width: result.width,
        height: result.height,
      })
      if (ingested.duplicated) {
        toast.warning("这张架构图与库里已有素材重复，已跳过入库")
      } else {
        const credit =
          result.credits && Number.isFinite(result.credits.deducted)
            ? `（本次约消耗 ${result.credits.deducted} 分${
                Number.isFinite(result.credits.remaining) ? `，剩余 ${result.credits.remaining} 分` : ""
              }）`
            : ""
        toast.success(`已生成并入库到「01_架构图」${credit}`)
      }
      setPrompt("")
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "架构图生成失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-lg border border-border bg-card shadow-sm">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
        <Sparkles className="h-4 w-4 text-primary" />
        <h3 className="text-[15px] font-semibold text-foreground">Gamma 官方架构图生图</h3>
        {healthLoading ? (
          <Badge variant="neutral">正在检查配置</Badge>
        ) : ready ? (
          <Badge variant="success">服务端已配置</Badge>
        ) : configured ? (
          <Badge variant="warning">已配置但格式异常</Badge>
        ) : (
          <Badge variant="neutral">未配置</Badge>
        )}
      </header>
      <div className="space-y-3 px-4 py-3.5">
        <p className="text-[11.5px] leading-relaxed text-muted-foreground">{GAMMA_ARCHITECTURE_CREDIT_HINT}</p>
        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
          {healthLoading ? "正在检查服务端是否已配置密钥（不会消耗积分，也不会展示密钥）。" : health?.hint}
        </p>
        {variant === "status" ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="h-8" onClick={() => void refresh()} disabled={healthLoading}>
              {healthLoading ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
              重新检查
            </Button>
            <Button size="sm" className="h-8" onClick={() => navigate("/materials?tab=import")} disabled={!ready}>
              去导入页生成架构图
            </Button>
          </div>
        ) : (
          <>
            <div>
              <span className="mb-1 block text-[11.5px] font-medium text-foreground">架构图名称（可选）</span>
              <Input
                className="h-8 text-xs"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：区域全民健康信息平台总体架构"
                disabled={busy}
              />
            </div>
            <div>
              <span className="mb-1 block text-[11.5px] font-medium text-foreground">架构图描述</span>
              <Textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="用中文说明分层、系统边界、对接关系和需要突出的模块。不要描述产品界面、Logo 或资质。"
                disabled={busy}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <div>
                <span className="mb-1 block text-[11.5px] font-medium text-foreground">风格</span>
                <Select value={type} onValueChange={(v) => setType(v as GammaImageType)} disabled={busy}>
                  <SelectTrigger className="h-8 w-44 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GAMMA_TYPE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <span className="mb-1 block text-[11.5px] font-medium text-foreground">画幅</span>
                <Select value={sizePreset} onValueChange={(v) => setSizePreset(v as GammaSizePreset)} disabled={busy}>
                  <SelectTrigger className="h-8 w-44 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GAMMA_SIZE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="self-end">
                <Button size="sm" onClick={() => void runGenerate()} disabled={busy || !ready || !prompt.trim()}>
                  {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1 h-3.5 w-3.5" />}
                  {busy ? "正在生成（异步出图，请稍候）" : "生成并入库到 01_架构图"}
                </Button>
              </div>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              生成是异步的，通常需要数秒到一两分钟。未配置密钥或描述触及禁区时不会向 Gamma 发出生图请求。入库后可在「素材总览」按「01_架构图」查看，供标书和 PPT 配图使用。
            </p>
          </>
        )}
      </div>
    </section>
  )
}
