// Z03 复核中心（最小可用版）——列表 + 状态筛选 + 通过/驳回。
// 三栏内容审阅（条款/正文/来源）在 Z05 按第四章规范升级；本页先打通“提交→复核→驳回/通过→再提交”闭环。
// 设计约束（第四章）：状态 = 图标+文字+颜色；驳回必须填意见；内容哈希前 12 位可见；
// 审批动作前置提示“请先在标书工作台完成内容审阅”，不允许盲审。
import { useState } from "react"
import { CheckCircle2, RefreshCw, RotateCcw, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { can } from "@/lib/authz"
import { getCachedTeamProfile } from "@/lib/teamAuth"
import { REVIEW_STATUS_LABELS, useReview, type ReviewItem, type ReviewStatusFilter } from "./useReview"

const STATUS_TABS: { key: ReviewStatusFilter; label: string }[] = [
  { key: "pending", label: "待复核" },
  { key: "approved", label: "已通过" },
  { key: "rejected", label: "已驳回" },
  { key: "superseded", label: "已失效" },
]

function StatusBadge({ status }: { status: string }) {
  const cls =
    status === "approved"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : status === "rejected"
        ? "border-red-200 bg-red-50 text-red-700"
        : status === "superseded"
          ? "border-slate-200 bg-slate-100 text-slate-600"
          : "border-amber-200 bg-amber-50 text-amber-700"
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium ${cls}`}>
      {status === "approved" ? <CheckCircle2 className="h-3 w-3" aria-hidden /> : status === "rejected" ? <XCircle className="h-3 w-3" aria-hidden /> : status === "superseded" ? <RotateCcw className="h-3 w-3" aria-hidden /> : null}
      {REVIEW_STATUS_LABELS[status] || status}
    </span>
  )
}

export function ReviewPage() {
  const vm = useReview()
  const [decideTarget, setDecideTarget] = useState<{ item: ReviewItem; action: "approve" | "reject" } | null>(null)
  const [comment, setComment] = useState("")
  const profile = getCachedTeamProfile()
  const canDecide = can(profile?.role, "review.decide")

  const submitDecide = async () => {
    if (!decideTarget) return
    const ok = await vm.decide(decideTarget.item, decideTarget.action, comment)
    if (ok) {
      setDecideTarget(null)
      setComment("")
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1200px] p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">复核中心</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            复核绑定内容哈希：内容一旦修改，复核自动失效（已失效）。请先在标书工作台完成内容审阅，再回来执行审批。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => vm.reload()} disabled={vm.loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${vm.loading ? "animate-spin" : ""}`} aria-hidden />
          刷新
        </Button>
      </div>

      <div className="mb-4 flex gap-1.5" role="tablist" aria-label="按状态筛选复核记录">
        {STATUS_TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={vm.status === t.key}
            onClick={() => vm.setStatus(t.key)}
            className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
              vm.status === t.key
                ? "border-primary bg-primary/5 font-medium text-primary"
                : "border-border text-muted-foreground hover:bg-muted/50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {vm.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="flex items-center justify-between gap-3 py-4">
            <p className="text-sm text-destructive">加载失败：{vm.loadError}</p>
            <Button variant="outline" size="sm" onClick={() => vm.reload()}>重试</Button>
          </CardContent>
        </Card>
      ) : vm.items.length === 0 && !vm.loading ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {vm.status === "pending" ? "暂无待复核项——提交复核后会出现在这里" : "该状态下暂无记录"}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {vm.items.map((item) => (
            <Card key={item.id}>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-sm font-medium">
                      项目 {item.project_id.slice(0, 8)}… · {item.deliverable_type === "bid_project" ? "投标交付物" : item.deliverable_type}
                    </CardTitle>
                    <StatusBadge status={item.status} />
                  </div>
                  <span className="font-mono text-xs text-muted-foreground" title={item.content_hash}>
                    hash {item.content_hash.slice(0, 12)}
                  </span>
                </div>
                <CardDescription className="text-xs">
                  提交于 {item.submitted_at ? new Date(item.submitted_at).toLocaleString() : "—"}
                  {item.reviewed_by ? ` · 审批于 ${item.reviewed_at ? new Date(item.reviewed_at).toLocaleString() : "—"}` : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {item.comment ? (
                  <p className="rounded-md bg-muted/60 px-3 py-2 text-sm">
                    <span className="font-medium">复核意见：</span>
                    {item.comment}
                  </p>
                ) : null}
                {canDecide && item.status === "pending" ? (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => { setDecideTarget({ item, action: "approve" }); setComment("") }}
                      disabled={vm.decideBusyId === item.id}
                    >
                      通过复核
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-destructive/40 text-destructive hover:bg-destructive/5"
                      onClick={() => { setDecideTarget({ item, action: "reject" }); setComment("") }}
                      disabled={vm.decideBusyId === item.id}
                    >
                      驳回
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {decideTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal aria-label={decideTarget.action === "approve" ? "通过复核确认" : "驳回确认"}>
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle className="text-base">
                {decideTarget.action === "approve" ? "通过复核确认" : "驳回确认"}
              </CardTitle>
              <CardDescription className="text-xs">
                {decideTarget.action === "approve"
                  ? "通过后内容哈希冻结；此后的任何内容修改都会使本次审批失效。请确认已在标书工作台完成逐段审阅。"
                  : "驳回后项目回到草稿态；编写员修改后需重新提交复核。请填写具体意见并定位到章节/条款。"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="font-mono text-xs text-muted-foreground">内容哈希 {decideTarget.item.content_hash.slice(0, 12)}</p>
              <Textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={decideTarget.action === "approve" ? "复核说明（可选）" : "驳回意见（必填，请定位到具体章节/条款）"}
                rows={3}
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setDecideTarget(null)}>取消</Button>
                <Button
                  size="sm"
                  className={decideTarget.action === "reject" ? "bg-destructive hover:bg-destructive/90" : ""}
                  onClick={() => void submitDecide()}
                  disabled={vm.decideBusyId === decideTarget.item.id || (decideTarget.action === "reject" && !comment.trim())}
                >
                  {decideTarget.action === "approve" ? "确认通过" : "确认驳回"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  )
}
