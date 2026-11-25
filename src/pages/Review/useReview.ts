// Z03 复核中心数据钩子：/api/reviews 列表 + 审批动作
// 服务端合同见 pocketbase/pb_hooks/deliverable_reviews.pb.js：
//   POST /api/reviews/{id}/approve | reject  body {expected_content_hash, comment}
//   GET  /api/reviews?status=pending&page=1&perPage=50
// 错误码：403 forbidden/author_self_review、410 REVIEW_STALE、400 comment_required、
//   409 CONTENT_CHANGED（提交侧）。UI 按 reason_code 决定动作，不统一“稍后重试”。
import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { getPocketBaseUrl } from "@/lib/pb"
import { getTeamToken } from "@/lib/teamAuth"

export type ReviewItem = {
  id: string
  project_id: string
  deliverable_type: string
  content_hash: string
  source_manifest_hash: string
  status: string
  submitted_by: string
  submitted_at: string
  reviewed_by: string
  reviewed_at: string
  comment: string
}

export type ReviewStatusFilter = "pending" | "approved" | "rejected" | "superseded"

export const REVIEW_STATUS_LABELS: Record<string, string> = {
  pending: "待复核",
  approved: "已通过",
  rejected: "已驳回",
  superseded: "已失效",
}

async function reviewFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${getPocketBaseUrl()}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(getTeamToken() ? { Authorization: `Bearer ${getTeamToken()}` } : {}),
      ...(init?.headers || {}),
    },
  })
}

export function useReview() {
  const [status, setStatus] = useState<ReviewStatusFilter>("pending")
  const [items, setItems] = useState<ReviewItem[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState("")
  const [decideBusyId, setDecideBusyId] = useState("")

  const load = useCallback(async (st: ReviewStatusFilter) => {
    setLoading(true)
    setLoadError("")
    try {
      const res = await reviewFetch(`/api/reviews?status=${encodeURIComponent(st)}&page=1&perPage=50`)
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string }
        setLoadError(data.message || `加载失败（${res.status}）`)
        setItems([])
        return
      }
      const data = (await res.json()) as { items?: ReviewItem[] }
      setItems(Array.isArray(data.items) ? data.items : [])
    } catch (err) {
      setLoadError(String(err instanceof Error ? err.message : err))
      setItems([])
    } finally {
      setLoading(false)
    }
  }, [])

  // 首次/筛选变化加载：先 await 再 setState（react-hooks/set-state-in-effect 要求），
  // 取消标志防竞态（快速切换筛选时旧响应不覆盖新状态）。
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await reviewFetch(`/api/reviews?status=${encodeURIComponent(status)}&page=1&perPage=50`)
        if (cancelled) return
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { message?: string }
          setLoadError(data.message || `加载失败（${res.status}）`)
          setItems([])
          return
        }
        const data = (await res.json()) as { items?: ReviewItem[] }
        setItems(Array.isArray(data.items) ? data.items : [])
        setLoadError("")
      } catch (err) {
        if (cancelled) return
        setLoadError(String(err instanceof Error ? err.message : err))
        setItems([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [status])

  const decide = useCallback(
    async (item: ReviewItem, action: "approve" | "reject", comment: string): Promise<boolean> => {
      if (decideBusyId) return false
      setDecideBusyId(item.id)
      try {
        const res = await reviewFetch(`/api/reviews/${encodeURIComponent(item.id)}/${action}`, {
          method: "POST",
          body: JSON.stringify({ expected_content_hash: item.content_hash, comment }),
        })
        const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; status?: string; already_final?: boolean }
        if (res.status === 410) {
          toast.error("复核已失效", { description: data.message || "内容已变化，请重新提交复核" })
          void load(status)
          return false
        }
        if (res.status === 403) {
          toast.error("无权执行该操作", { description: data.message || (data.error === "author_self_review" ? "不得审批自己提交的复核" : "仅复核员/管理员可审批") })
          return false
        }
        if (!res.ok) {
          toast.error("操作失败", { description: data.message || `（${res.status}）` })
          return false
        }
        if (data.already_final) {
          toast.info("该复核已是终态", { description: `当前状态：${REVIEW_STATUS_LABELS[data.status || ""] || data.status}` })
        } else {
          toast.success(action === "approve" ? "已通过复核" : "已驳回")
        }
        void load(status)
        return true
      } catch (err) {
        toast.error("网络异常", { description: String(err instanceof Error ? err.message : err) })
        return false
      } finally {
        setDecideBusyId("")
      }
    },
    [decideBusyId, load, status],
  )

  return {
    status,
    setStatus,
    items,
    loading,
    loadError,
    decideBusyId,
    decide,
    reload: () => load(status),
  }
}
