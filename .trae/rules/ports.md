---
description: 本地三端口（8000 前端 / 7000 PocketBase / 7001 sidecar）的启动、探活与改动生效规则。涉及启动脚本、代理、hook、sidecar 时必须遵守。
globs: ["vibex-local/**", "pocketbase/**", "src/lib/sidecarClient.ts", "*.cmd", "*.ps1", "vite*.ts"]
---

# 本地三端口

| 端口 | 服务 | 启动方式 | 停掉会怎样 | 备注 |
|---|---|---|---|---|
| **8000** | 前端 Vite dev server | `start-local.cmd`（用 `vibex-local/vite.local.config.ts`，带 `/__pb` 代理） | 页面打不开 | `npm run dev` 用的是**根**配置、**没有代理**，界面能开但数据全空；两者都声明 `port 8000 + strictPort`，不能同时起 |
| **7000** | PocketBase（数据库 + 全部自定义 API） | `start-local.cmd` 一并拉起 | 全站数据为空、所有 `/api/*` 404 | **JSVM hooks（`pb_hooks/*.pb.js`）不热加载**，改 hook 必须重启本端口才生效 |
| **7001** | Node sidecar（AI 生图 / 渲染等重活） | `vibex-local/sidecar/server.mjs` 独立进程 | 「AI 插画」「PPT 渲染」类功能报错，其它不受影响 | 端口在前端 `src/lib/sidecarClient.ts` 硬编码 7001；服务端可用 `ZX_SIDECAR_PORT` 覆盖，**两者必须一致** |

## 起停

- 一键起停：`start-local.cmd` / `stop-local.cmd`。
- **`stop-local.cmd` 会同时停 7000 和 8000**，只想停一个时注意别把另一个带走。
- 日常开发一律走 `start-local.cmd`；不要用裸 `npm run dev` 做数据验证，会得到"界面正常、数据全空"的假象。

## 探活

```
curl -s -o NUL -w "%{http_code}" http://127.0.0.1:8000/
curl -s -o NUL -w "%{http_code}" http://127.0.0.1:7000/api/health
```

## 改动生效规则

- 改 `pb_hooks/*.pb.js` → 必须重启 7000。启动时执行 `addField` 建的列，只对**本次启动之后**的 hook 生效；进程早于 hook 改动时，字段不存在，PATCH 会返回 200 但静默丢弃（B48 就是这种，被它坑过）。
- 改 `src/lib/sidecarClient.ts` 的端口 → 必须同步改 sidecar 服务端或 `ZX_SIDECAR_PORT`。
- 改 `vite.local.config.ts` 的端口/proxy → 与根 `vite.config.ts` 保持一致，否则会起冲突。

## 前端报错先看哪里

优先看页面控制台的报错与 `/__pb` 代理请求状态码，再判断是前端问题还是 7000 没起、hook 没生效。不要先怀疑代码。
