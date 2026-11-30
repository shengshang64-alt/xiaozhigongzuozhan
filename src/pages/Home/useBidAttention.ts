// 总览「标书要事」与「最近投标截止」共用的投标项目拉取。
// 只读 bid_projects（含开标日），不走首页手工 projects.deadline。
import { useEffect, useState } from "react"
import { getPocketBaseUrl } from "@/lib/pb"
import { vibexAuthHeaders } from "@/lib/rhLogin"
import type { BidAttentionRow } from "./bidAttention"

function rhUid(): string {
  const h = vibexAuthHeaders() as Record<string, string>
  return h["X-Rh-User-Id"] || "local-user"
}

export function useBidAttention(): {
  loading: boolean
  rows: BidAttentionRow[]
  hidden: boolean
} {
  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState<BidAttentionRow[]>([])
  const [hidden, setHidden] = useState(false)

  useEffect(() => {
    let alive = true
    fetch(`${getPocketBaseUrl()}/api/bid_projects?rh_user_id=${encodeURIComponent(rhUid())}&page=1&perPage=200`, {
      headers: { "Content-Type": "application/json", ...vibexAuthHeaders() },
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: { items?: BidAttentionRow[] }) => {
        if (!alive) return
        setRows((data.items ?? []).filter((b) => !b.deleted_at))
        setLoading(false)
      })
      .catch(() => {
        if (alive) setHidden(true)
      })
    return () => {
      alive = false
    }
  }, [])

  return { loading, rows, hidden }
}
