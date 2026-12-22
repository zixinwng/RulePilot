# Changelog

本文件记录 RulePilot 的重要变更。格式参考 Keep a Changelog，版本号遵循仓库 Git tag（`v0.1.x`）；日期为本地发布日期。

## [Unreleased]

### Added

- 新增根目录 `Dockerfile` 与 `.dockerignore`：单容器完成 Web 构建并由 Node 宿主同端口托管 API 与静态资源，支持一行 `docker build && docker run` 自部署。
- Node 宿主（`packages/server`）新增静态资源托管：`/api/*` 与 `/v1/*` 保持后端处理，其余 GET/HEAD 请求按构建产物返回并支持 SPA 回退、`assets/*` 不可变缓存与路径穿越防护；可通过 `RULEPILOT_STATIC_DIR` 覆盖静态目录。
- 新增 [docs/quickstart.md](docs/quickstart.md)、[docs/integration.md](docs/integration.md)、[docs/architecture.md](docs/architecture.md)，将部署、环境变量、Action 目录、Delivery API、Webhook、CLI/MCP、架构与已知限制从 README 拆出。
- 新增 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CHANGELOG.md](CHANGELOG.md)。
- 重写 [README.md](README.md) 为产品向叙事：补充在线演示双角色入口、一行 Docker 启动、5 分钟首次使用路径、为什么选择我们、人机分工、产品能力全景、研发流程融合、部署与数据归属与 FAQ；补齐 AI 驾驶舱、自动编排、真实 TrafficLab 实验创建、CaseLoop handoff、租户门禁/审批开关、缓存失效验证、审计日志、共享 UI Kit 与主题/术语守卫等近期能力。

### Changed

- `packages/server/test/static.test.ts` 增加静态托管与路径穿越测试。

## [0.1.2] - 2026-12-21

### Fixed

- 为 Cloudflare Worker 开启 `nodejs_compat` 兼容标志，修复 Demo Worker 部署后的运行时兼容问题。

## [0.1.1] - 2026-12-21

### Changed

- CI 将 Demo Worker 统一命名为 `rulepilot`；当 `wrangler.jsonc` 仍为占位 id 时，通过 Cloudflare API 按名称查找或创建 `rulepilot-demo` D1 并回填 id。
- CI 支持在配置 `RULEPILOT_ENCRYPTION_KEY` Secret 时同步 Worker 加密密钥。

## [0.1.0] - 2026-12-21

### Added

- OpenSpec v2.0.1 蓝图与 `AGENTS.md` 协作约定；7 包 pnpm Monorepo（`core`、`server`、`worker`、`web`、`api-client`、`cli`、`mcp`）。
- 多租户认证与 RBAC（空间管理员 / 审批人 / 安全运营 / 运营人员 / 只读访客）、Scoped API Token（`delivery:read`、`rules:write`、`mcp:agent`）、AES-256-GCM 凭据加密、审计日志与客户端边界检查。
- 7 原语规则引擎（`rewrite` / `synonym` / `fallback` / `boost` / `bury` / `pin` / `block`）、确定性执行内核与黄金测试向量。
- Blocking / Warning 冲突分级、正则安全校验与沙箱预览（`workbench.searchPreview` / `workbench.batchPreview` / `workbench.itemSearch`）。
- 全局敏感黑名单 `gb-v<seq>`：四维屏蔽、强制原因、不可变版本、历史恢复、SearchGateway 缓存失效与测试。
- 不可变 `rp-<slug>-v<seq>` 发布状态机、双人审批与 Agent 生产守卫、QueryJudge 门禁提交/回调/手动刷新、TrafficLab 实验创建（`POST /v1/experiments` + `Idempotency-Key`）与结论消费、CaseLoop 问题簇拉取/回写/`cluster.handoff`、Delivery API、`rp` CLI、`rulepilot-mcp` 8 工具与 `@rulepilot/api-client`。
- AI 规则建议（Workers AI / OpenAI 兼容提供方、置信度复核、低置信度人工确认、输出安全校验）与 `autopilot.*` 可恢复编排状态机。
- Cloudflare `[env.demo]` 演示环境：独立 D1、Workers AI、幂等种子、双角色快捷登录、只读守卫与确定性外部系统替身。
- Vue 3 + Element Plus 运营台：公开落地页 V3、AI 修复驾驶舱与完整发布链路、9 个页面组、明暗主题与 WCAG AA/术语守卫、单一 `zh-CN` 文案源、共享 `ui-kit` 同步。
- AGPL-3.0 根许可证、主题化 Logo/favicon 与 GitHub 仓库入口。
- CI：push/PR 运行测试、客户端边界检查、类型检查与 Web 构建；`v*` tag 复用 `main` 产物的门控 Demo 部署。

[Unreleased]: https://github.com/zixinwng/RulePilot/compare/v0.1.2...main
[0.1.2]: https://github.com/zixinwng/RulePilot/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/zixinwng/RulePilot/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/zixinwng/RulePilot/releases/tag/v0.1.0
