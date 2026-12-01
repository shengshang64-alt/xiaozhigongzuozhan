# sidecar 服务端秘密存储

本目录用于存放**只在本机 sidecar 进程读取**的密钥，禁止提交仓库、禁止写入前端或测试夹具。

## Gamma 官方架构图生图

把官方 API 密钥写入本目录下的 `gamma-api-key` 文件（纯文本一行，不要加引号），或设置环境变量 `ZX_GAMMA_API_KEY`。

- 密钥只给 `POST/GET https://public-api.gamma.app/v1.0/images` 使用，且仅用于架构图。
- 不要把密钥贴进聊天、文档、`.env`（若会被提交）、截图或日志。
- 产品界面、资质和 Logo 继续用本地原图，不要走这条通道。
