import { createContext } from "react"
import type { RhAccountInfo } from "@/lib/rhLogin"

/**
 * 壳级账号信息 context：RhAccountMenu 挂在壳顶栏，
 * 页面 View 可 useContext(ShellAccountContext) 读取账号展示名。
 *
 * 单独成文件的原因：WorkbenchShell.tsx 只允许导出组件
 * （react-refresh/only-export-components）；context 与组件同文件会让
 * fast-refresh 在该文件全部失效。
 */
export const ShellAccountContext = createContext<RhAccountInfo | null>(null)
