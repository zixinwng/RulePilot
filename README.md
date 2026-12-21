# RulePilot · AI 搜索干预规则编排与发布平台

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)

RulePilot 把 CaseLoop 问题簇、AI 规则建议、批量沙箱回放、质量门禁与 TrafficLab 灰度实验连成一条可审计的发布链路。AI 负责起草，人负责最后一步。

- 仓库：<https://github.com/zixinwng/RulePilot>
- 在线演示：<https://rulepilot.wangzixin1113.workers.dev>
- 设计与协作约定：[AGENTS.md](AGENTS.md)
- OpenSpec 变更与规格：[openspec/](openspec/)

## 在线演示

主页可免注册一键进入：

- **以管理员身份体验**：体验问题簇 → AI 建议 → 批量回放 → 采纳 → 版本/门禁/实验完整链路
- **以审批人身份体验**：体验双人审批与发布实验/生产流程
- 演示账号：`demo-owner@rulepilot.demo`（管理员）/ `demo-approver@rulepilot.demo`（审批人），密码 `rulepilot-demo`
- 演示环境启用确定性 AI 与 CaseLoop / QueryJudge / TrafficLab / SearchGateway 替身，不发起真实外部请求；破坏性操作会被 `demo_read_only` 拦截
- 演示数据按种子版本幂等初始化，当前 seed 版本见 `packages/worker/wrangler.jsonc` 的 `[env.demo]`

## 核心能力

| 能力 | 说明 |
| --- | --- |
| 7 原语规则引擎 | `rewrite` / `synonym` / `fallback` / `boost` / `bury` / `pin` / `block`，确定性执行内核与黄金向量 |
| AI 规则建议 | Workers AI / OpenAI 兼容提供方，结构化输出、置信度复核、低置信度人工确认 |
| 批量沙箱回放 | 最多 20 个查询的改前/改后对比、冲突分级与失败重试 |
| 发布状态机 | 不可变 `rp-<slug>-v<seq>` 版本、QueryJudge 门禁、双人审批、TrafficLab 灰度实验与回滚 |
| 紧急黑名单 | `gb-v<seq>` 全局敏感黑名单，绕过灰度立即生效并通知缓存失效 |
| 自动编排 | `autopilot.*` 可恢复状态机，从问题簇到实验步骤可追踪、可重试 |
| 系统集成 | CaseLoop 问题簇拉取与回写、QueryJudge 门禁回调、TrafficLab 实验结论、SearchGateway Delivery API |
| 开放接口 | Delivery API、Webhook、`rp` CLI、`rulepilot-mcp`（8 个工具）与 `@rulepilot/api-client` |
| 可视化运营台 | Vue 3 + Element Plus 9 页面运营台，明暗主题、响应式与 WCAG AA 守卫 |

## 技术栈与目录

pnpm Monorepo，TypeScript，Hono，Drizzle ORM（SQLite / D1），Vue 3 + Vite + Pinia + Vue Router + Vue I18n + Element Plus，Vitest，Node `>=22.12`，Cloudflare Workers。

| 包 | 说明 |
| --- | --- |
| `packages/core` | Hono app、Action 注册表、Auth/RBAC/Token、AES-256-GCM、Drizzle schema、规则引擎/运行内核、发布与集成、AI/自动编排、Demo 种子与守卫 |
| `packages/server` | Node 宿主（better-sqlite3） |
| `packages/worker` | Cloudflare Workers + D1 宿主，`wrangler.jsonc` 提供 `[env.demo]`（独立 D1、Workers AI、Demo 变量、静态资源 `assets`） |
| `packages/web` | Vue 3 运营台与公开落地页 |
| `packages/api-client` | 类型化客户端与共享 `query_hash` |
| `packages/cli` | `rp` 命令行 |
| `packages/mcp` | `rulepilot-mcp` stdio / HTTP JSON-RPC |
| `scripts/` | 客户端边界检查与夹具测试 |
| `.github/workflows/ci.yml` | 对齐 QueryJudge 的 CI：push/PR 跑 test + typecheck + build-web；`v*` tag 复用 main CI 产物并部署 Cloudflare `[env.demo]` |

## 本地开发

前置：Node `>=22.12`、pnpm `10.30.3`。

```bash
pnpm install

# 类型检查 / 全量测试 / 构建前端 / 边界检查
pnpm typecheck
pnpm test
pnpm build:web
pnpm check:client-boundary
```

启动 Node 后端（默认 `http://localhost:8787`）：

```bash
RULEPILOT_ENCRYPTION_KEY=$(openssl rand -hex 32) \
  pnpm --filter @rulepilot/server start
```

Web 开发服务器使用同源 `/api` 访问后端（本地可用代理把 `/api` 转发到 `http://localhost:8787`）：

```bash
pnpm --filter @rulepilot/web exec vite
```

### 环境变量

| 变量 | 说明 |
| --- | --- |
| `RULEPILOT_ENCRYPTION_KEY` | 必需；AES-256-GCM 主密钥（32 字节，base64 / hex / raw） |
| `RULEPILOT_DB_PATH` | SQLite 路径，默认 `./data/rulepilot.db` |
| `PORT` | 服务端口，默认 `8787` |
| `RULEPILOT_PUBLIC_BASE_URL` | QueryJudge / CaseLoop 回调地址前缀，默认 `http://localhost:8787` |
| `VITE_API_BASE_URL` | Web 构建/开发时的后端地址；留空表示同源 |
| `RULEPILOT_AI_PROVIDER` | `workers_ai` 或 `openai_compatible` |
| `RULEPILOT_AI_BASE_URL` / `RULEPILOT_AI_API_KEY` / `RULEPILOT_AI_MODEL` | OpenAI 兼容提供方配置 |
| `RULEPILOT_DEMO_MODE` / `RULEPILOT_DEMO_TENANT_SLUG` / `RULEPILOT_DEMO_SEED_VERSION` | Demo 模式、租户标识与种子版本 |

## Demo 部署（Cloudflare Workers）

`v*` tag 推送会触发 `.github/workflows/ci.yml` 的部署 job：复用同提交 `main` 的 `web-dist` 产物，解析/创建 D1 数据库 `rulepilot-demo` 并回填 id，然后以 `wrangler deploy --env demo` 部署到 Worker 项目 **`rulepilot`**（`rulepilot.<account>.workers.dev`）。

部署前需在 GitHub Secrets 配置：

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- 可选 `RULEPILOT_ENCRYPTION_KEY`（配置后 CI 会同步到 Worker secret；也可在 Cloudflare 侧手动 `wrangler secret put RULEPILOT_ENCRYPTION_KEY --env demo`）

手动部署：

```bash
pnpm --filter @rulepilot/worker deploy:demo
```

`packages/worker/wrangler.jsonc` 的 `assets` 会托管 `packages/web/dist`，`not_found_handling: "single-page-application"` 支持前端路由；演示环境通过 `RULEPILOT_DEMO_MODE=true` 与 `[env.demo]` 独立 D1 隔离生产数据。Worker 首次请求时自动执行幂等 D1 schema 迁移（`packages/core/src/db/migrate.ts`），无需额外 CI 迁移步骤。

## License

[AGPL-3.0-or-later](LICENSE)
