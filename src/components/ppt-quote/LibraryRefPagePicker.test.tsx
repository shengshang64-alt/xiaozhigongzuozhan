// @vitest-environment jsdom
// 共享库参考页选择器：全部用假数据，不含真实机构/人物。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { LibraryRefPagePicker } from "./LibraryRefPagePicker"

const probeLibraryIndex = vi.fn()
const searchLibraryIndex = vi.fn()
const libraryThumbUrl = vi.fn((id: string) => `/thumb/${id}`)
const requestLibraryIndexRebuild = vi.fn()

vi.mock("@/pages/PptQuote/deckLibraryIndex", () => ({
  probeLibraryIndex: (...args: unknown[]) => probeLibraryIndex(...args),
  searchLibraryIndex: (...args: unknown[]) => searchLibraryIndex(...args),
  libraryThumbUrl: (id: string) => libraryThumbUrl(id),
  requestLibraryIndexRebuild: (...args: unknown[]) => requestLibraryIndexRebuild(...args),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

beforeEach(() => {
  probeLibraryIndex.mockResolvedValue({ ok: true, ready: true, hint: "已索引 2 页", pageCount: 2 })
  searchLibraryIndex.mockResolvedValue({
    ok: true,
    state: "ready",
    pageCount: 2,
    fileCount: 2,
    returned: 2,
    facets: {
      scene: [
        { value: "04-overall-architecture", label: "总体架构", fileName: "04-总体架构.pptx", n: 1 },
        { value: "11-rating-implementation", label: "评级实施", fileName: "11-评级实施.pptx", n: 1 },
      ],
      layoutTag: [{ value: "architecture", n: 1 }],
      year: [{ value: 2024, n: 1 }],
    },
    pages: [
      {
        id: "demo-p001",
        fileName: "04-总体架构.pptx",
        pageNo: 4,
        title: "平台分三层承载全部业务",
        chapter: "architecture",
        chapterLabel: "总体架构",
        sceneId: "04-overall-architecture",
        sceneLabel: "总体架构",
        sceneKind: "content",
        fileKind: "content",
        role: "content",
        layoutTag: "architecture",
        year: 2024,
        flags: [],
        warnings: [],
        hasThumb: true,
      },
      {
        id: "demo-p004",
        fileName: "11-评级实施.pptx",
        pageNo: 3,
        title: "证书材料页型示意",
        chapter: "rating",
        chapterLabel: "评级实施",
        sceneId: "11-rating-implementation",
        sceneLabel: "评级实施",
        sceneKind: "content",
        fileKind: "content",
        role: "content",
        layoutTag: "table",
        year: null,
        flags: ["credential"],
        warnings: ["该页可能含资质或证书，选用时请核对是否过期，不要当作普通参考页直接使用。"],
        hasThumb: false,
      },
    ],
  })
})

describe("LibraryRefPagePicker", () => {
  it("列出索引页，资质页带软提示，点选后回写 library-index", async () => {
    const onPick = vi.fn()
    render(<LibraryRefPagePicker onPick={onPick} onCancel={() => {}} />)
    await waitFor(() => expect(screen.getByText("平台分三层承载全部业务")).toBeInTheDocument())
    expect(screen.getByText("证书材料页型示意")).toBeInTheDocument()
    expect(screen.getByText(/请核对是否过期/)).toBeInTheDocument()
    fireEvent.click(screen.getByText("平台分三层承载全部业务"))
    expect(onPick).toHaveBeenCalled()
    const page = onPick.mock.calls[0][0]
    expect(page.source).toBe("library-index")
    expect(page.title).toBe("平台分三层承载全部业务")
    expect(page.pageNo).toBe(4)
    expect(page.sourceFile).toBe("04-总体架构.pptx")
  })

  it("索引未就绪时提示并提供重建，不伪造库数据", async () => {
    probeLibraryIndex.mockResolvedValue({ ok: false, ready: false, hint: "共享库页级索引尚未建立。", pageCount: 0 })
    render(<LibraryRefPagePicker onPick={() => {}} onCancel={() => {}} />)
    await waitFor(() => expect(screen.getByText(/本机还没有可用的页级索引/)).toBeInTheDocument())
    expect(screen.getByRole("button", { name: "重建索引" })).toBeInTheDocument()
    expect(screen.queryByTestId("library-ref-card")).not.toBeInTheDocument()
  })
})

  it("按场景文件分组展示，不用扁平章节标签代替", async () => {
    render(<LibraryRefPagePicker onPick={() => {}} onCancel={() => {}} />)
    await waitFor(() => expect(screen.getByText("平台分三层承载全部业务")).toBeInTheDocument())
    const groups = screen.getAllByTestId("library-scene-group").map((el) => el.textContent || "")
    expect(groups.some((g) => g.includes("总体架构") && g.includes("04-总体架构.pptx"))).toBe(true)
    expect(groups.some((g) => g.includes("评级实施") && g.includes("11-评级实施.pptx"))).toBe(true)
    expect(screen.getByLabelText("按场景文件筛选")).toBeInTheDocument()
  })

  it("带 preferredSceneId 时按该场景文件检索", async () => {
    render(
      <LibraryRefPagePicker
        onPick={() => {}}
        onCancel={() => {}}
        preferredSceneId="06-preferential-policy"
      />,
    )
    await waitFor(() => expect(searchLibraryIndex).toHaveBeenCalled())
    const query = searchLibraryIndex.mock.calls[0][0] as { scene?: string; fileKind?: string }
    expect(query.scene).toBe("06-preferential-policy")
    expect(query.fileKind).toBe("content")
  })
