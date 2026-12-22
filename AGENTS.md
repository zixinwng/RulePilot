# RulePilot — AGENTS.md

## 项目概览与技术栈

- **定位**：AI 驱动的搜索/推荐干预规则生成、沙箱回放与策略执行引擎。
  - **边界说明**：承接来自 `CaseLoop` 的问题簇/根因归因 → 7 原语规则（`rewrite` / `synonym` / `fallback` / `boost` / `bury` / `pin` / `block`）与冲突分级 → 不可变 `ruleset_version` 发布（QueryJudge 门禁 + 人工/TrafficLab 审批）→ Delivery API / Webhook 供 `SearchGateway` 消费；内置独立 `gb-v<seq>` 全局敏感黑名单紧急快通道与 9 页面可视化运营台。
- **当前状态**：OpenSpec v2.0.1 蓝图 + **Batch 1–4 全部落地（Wave 1 可交付）**（7 包 Monorepo、多租户 Auth/RBAC、Scoped Token、AES-256-GCM、Connector/Link、审计与客户端边界检查；7 原语规则引擎、编译器、Blocking/Warning 冲突分级、`gb-v<seq>` 紧急全局黑名单与 Gateway 缓存失效、确定性沙箱与黄金向量、`workbench.searchPreview` / `itemSearch`；不可变 `rp-<slug>-v<seq>` 发布状态机、双人审批与 Agent 生产守卫、QueryJudge 门禁/回调、TrafficLab 结论消费、CaseLoop 拉取与回写、Delivery API、`rp` CLI 与 `rulepilot-mcp` 8 工具；9 页面可视化运营台、租户门禁设置、SearchGateway 缓存失效测试与全量验收）+ **`ux-ai-autopilot` 阶段 1（后端 / api-client / Demo）**：Workers AI / OpenAI 兼容提供方、`ai.suggestRules` / `ai.acceptSuggestion`、`workbench.batchPreview`、`autopilot.*` 可恢复编排、真实 TrafficLab `POST /v1/experiments`、CaseLoop `cluster.handoff` Webhook、Cloudflare `[env.demo]` 幂等种子/双角色快捷登录/破坏性操作拦截/确定性外部替身。
  - **`ux-ai-autopilot` 阶段 2（Web / 设计系统 / 落地页）已落地**：`openspec/changes/ux-ai-autopilot/` 的 QueryJudge 同款 Element Plus 壳层与靛紫明暗主题（WCAG AA 守卫）、AI 自动修复驾驶舱（问题簇/异常词 → `ai.suggestRules` → 批量回放 → 一键采纳 → `autopilot` 时间线）、完整发布链路（创建版本/提交门禁/审批/发布实验与生产）、公开落地页 `/`（已按 QueryJudge V3 结构/样式重做，`src/components/landing/` 承载 HeroProof / RunConsole / Results / ModeCards / LandingIcon / LandingThemeToggle，`public/` 提供对齐主题色的明暗 Logo Lockup 与 favicon，仓库根新增 AGPL-3.0 `LICENSE` 与 GitHub 入口）与双角色 Demo 入口、`locales/zh-CN.ts` 单一文案源与 `terminology.test.ts` 守卫均已实现。
- **技术栈**：pnpm Monorepo、TypeScript、Hono、Drizzle ORM（SQLite/D1）、Vue 3 + Vite + Pinia + Vue Router + Vue I18n + Element Plus、Vitest + Vue Test Utils + jsdom、Node `>=22.12`、Cloudflare Workers。
- **目录结构**：
  - `openspec/specs/`：基线规格文档（Living Specs，当前为空基线）
  - `openspec/changes/`：进行中的 OpenSpec 变更（`rulepilot-mvp/` 已落地但尚未归档；`ux-ai-autopilot/` 阶段 1 后端/api-client/Demo 与阶段 2 Web 壳层/驾驶舱/落地页/文案守卫均已实施）与历史归档（`archive/`）
  - `packages/core/`：Hono app、Action 注册表、Auth/RBAC/Token、AES-256-GCM、Drizzle schema、SQL 迁移、Demo/REST/ES/OpenSearch 适配器、审计；`src/client.ts` 为纯共享类型与 `query_hash`；`src/rules/` 7 原语 schema/匹配/编译/冲突检测，`src/runtime/` 确定性执行内核，`src/blocklist/` 黑名单编译与 Delivery 信封，`src/releases/` 不可变版本快照与状态机，`src/integrations/` QueryJudge/TrafficLab Webhook、CaseLoop 回写/拉取、`trafficlab.ts` 实验创建适配层，`src/webhooks.ts` HMAC 验签/投递幂等，`src/signing.ts` HMAC-SHA256；`src/ai/` 提供方抽象（Workers AI / OpenAI 兼容）/提示词/输出安全与建议持久化，`src/autopilot/` 编排状态机与实验发布管线，`src/demo/` 演示配置/种子/守卫/状态/替身数据，`src/actions/ai.ts`、`src/actions/autopilot.ts`、`workbench.batchPreview`、`/v1/webhooks/caseloop` 与 `/api/demo/*`；`src/actions/settings.ts` 提供 `tenant.getSettings` / `tenant.updateSettings`（门禁与双人审批开关），`link.testCacheInvalidation` 验证 SearchGateway 缓存失效
  - `packages/core/test/fixtures/runtime-golden-vectors.json`：7 原语、执行顺序、黑名单覆盖 pin、fallback、pin 边界、稳定排序与 6 位精度黄金向量
  - `packages/server/`：Node 宿主（Hono + better-sqlite3），`pnpm --filter @rulepilot/server start`；默认托管 `packages/web/dist`（`RULEPILOT_STATIC_DIR` 可覆盖，`/api/*` 与 `/v1/*` 始终走后端）
  - `packages/worker/`：Cloudflare Workers + D1 宿主；`wrangler.jsonc` 提供 `[env.demo]`（独立 D1、`AI` 绑定、Demo 变量与 `deploy:demo` 脚本）、`.dev.vars.example` 说明本地密钥；`src/index.ts` 注入 Workers AI / OpenAI 兼容配置与 Demo 开关
  - `packages/web/`：Vue 3 + Vite + Element Plus 运营台（公开落地页 `/` + 认证壳层 9 页面组：`/workbench` AI 驾驶舱、`/rulesets[/:id]`、`/blocklist`、`/gates`、`/approvals`、`/releases`、`/admin/connectors`、`/admin/integrations`、`/admin/tokens` + `/admin/audit`）；`src/layouts/AppShell.vue` 包装 `src/ui-kit/` 的共享 `AppShell`（56px 顶栏、220px/184px 分组侧栏、三断点抽屉、顶栏右上角 `DemoStatusChip` 演示状态胶囊），`src/ui-kit/` 由 `../_shared/ui-kit` 单向同步生成（tokens.css、shell.css、AppShell、DemoStatusChip、PageHeader、FilterBar、EmptyState、ErrorState、AppSkeleton、StatusBadge），`src/styles/{tokens,theme,layout}.css` 提供 QueryJudge 同款令牌/明暗主题/布局，`src/components/` 提供 BrandLockup（`public/logo-lockup*.svg` 明暗双图）、AppButton、DataTable、TechnicalDetails、ItemCard、ItemPicker、RuleDrawer、DiffPanel、ConfirmDialog 等业务组件，`src/components/landing/` 提供落地页 V3 子组件，其中 PageHeader / FilterBar / EmptyState / ErrorState / AppSkeleton / StatusBadge 为保留既有 Props/Slots/Emits 的共享原语包装，`src/locales/zh-CN.ts` 为唯一文案源；Pinia session store、Vue Router 登录/角色守卫、Vue I18n、`api-client` 注入、403 页面与 Standalone 降级；`test/` 覆盖页面契约、AI 驾驶舱、发布链路、落地页、壳层/原语与主题/术语守卫（`pnpm --filter @rulepilot/web test`）
  - `packages/api-client/`：类型化客户端（Action 目录、Delivery、错误码、Token 注入）并复用 `@rulepilot/core/client` 的 `query_hash`；`packages/cli/`（`rp`）覆盖草稿/校验/模拟/门禁/发布/审批/回滚/黑名单；`packages/mcp/`（`rulepilot-mcp`）提供 8 工具与 stdio/HTTP JSON-RPC
  - `scripts/check-client-boundary.mjs` + `scripts/test/` + `scripts/fixtures/`：禁止 `web`/`cli`/`mcp` 绕过 `api-client` 直连 `core` 服务端实现
  - `docs/`：技术文档拆分（`quickstart.md` 部署与运行、`integration.md` 接入与集成、`architecture.md` 架构与实现）；`README.md` 仅保留产品向叙事与入口；`CHANGELOG.md`、`CONTRIBUTING.md`、`AGENTS.md` 与 `openspec/` 为协作与规格资料
  - `Dockerfile` + `.dockerignore`：单容器构建 Web 并由 Node 宿主同端口托管 Web + API（`RULEPILOT_DB_PATH=/data/rulepilot.db`，`RULEPILOT_STATIC_DIR=/app/packages/web/dist`）
- **环境变量**：`RULEPILOT_ENCRYPTION_KEY`（必需，解码后 32 字节，base64/hex/raw）、`RULEPILOT_DB_PATH`（默认 `./data/rulepilot.db`）、`RULEPILOT_PUBLIC_BASE_URL`（QueryJudge/CaseLoop 回调地址前缀，默认 `http://localhost:8787`）、`PORT`（默认 `8787`）、`RULEPILOT_STATIC_DIR`（Node 宿主 Web 静态目录，默认 `packages/web/dist`）、`RULEPILOT_DEBUG`（设为 `1` 输出内部错误日志）、`VITE_API_BASE_URL`（Web 构建/开发时后端地址，默认同源）；AI：`RULEPILOT_AI_PROVIDER`（`workers_ai` / `openai_compatible`）、`RULEPILOT_AI_BASE_URL`、`RULEPILOT_AI_API_KEY`、`RULEPILOT_AI_MODEL`（Worker 优先使用 `AI` 绑定，Node 仅 OpenAI 兼容）；Demo：`RULEPILOT_DEMO_MODE`、`RULEPILOT_DEMO_TENANT_SLUG`、`RULEPILOT_DEMO_SEED_VERSION`。
- **常用构建与测试命令**：
  - `pnpm install` / `pnpm test`（全 workspace + 边界夹具测试 + 规则引擎黄金向量 + Web 页面契约测试）
  - `pnpm -r test` / `pnpm -r typecheck` / `pnpm check:client-boundary` / `pnpm build:web`
  - `pnpm --filter @rulepilot/core test`（含 `ai`、`batch-preview`、`autopilot`、`trafficlab`、`caseloop-handoff`、`demo` 契约测试）
  - `pnpm --filter @rulepilot/api-client test` / `pnpm --filter @rulepilot/worker test`
  - `pnpm --filter @rulepilot/web test`（Vue Test Utils + jsdom：workbench AI 驾驶舱、rulesets、blocklist、gates/approvals、releases、admin、落地页、壳层/原语、角色与降级、`theme.test.ts` / `themeContrast.test.ts` / `terminology.test.ts` 守卫）
  - `node ../_shared/sync-ui-kit.mjs --target "$(pwd)"`（同步跨项目共享 UI Kit 到 `packages/web/src/ui-kit/`）/ `node ../_shared/sync-ui-kit.mjs --check --target "$(pwd)"`（零漂移校验）
  - `pnpm --filter @rulepilot/worker deploy:demo`（通过 `pnpm dlx wrangler` 执行；需替换 `wrangler.jsonc` 中的 D1 id 并配置 `RULEPILOT_ENCRYPTION_KEY` secret）
  - CI：`.github/workflows/ci.yml`（对齐 QueryJudge；push/PR 跑 test + client boundary + typecheck + `build-web`，`v*` tag 在配置 `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` 后复用 main 的 `web-dist` 部署 `[env.demo]`，Worker 通过 `assets` 托管 `packages/web/dist`）
  - `openspec validate rulepilot-mvp --strict`（规格只读校验）
  - `openspec validate ux-ai-autopilot --strict`（AI 驾驶舱提案规格只读校验）

---

## 1. 事实来源与上下文边界（Source of Truth）

- 本项目的**唯一事实来源**是 `openspec/specs/` 与当前实际源码及测试用例。
- `openspec/changes/archive/` 及历史归档目录仅供追溯，**严禁作为新功能开发的依据**。

## 2. 知识库检索规范（Codebase Memory MCP First）

- 探索不熟悉的模块、追踪调用链（callers/callees）、分析跨模块影响面时，**必须优先调用 `codebase-memory-mcp`**（`get_architecture`、`search_graph`、`trace_path`、`get_code_snippet`）进行图谱结构化查询，禁止一上来就全仓库盲目 `grep` 或整文件通读以节省上下文配额（注：当前为空仓库，待首个脚手架落地后需先执行 `index_repository` 构建图谱）。
- 得出结论后，再用精确源码片段做最终核验再动手修改。

## 3. 迭代工作流（OpenSpec Workflow）

- 所有新需求与架构变更统一走 OpenSpec 增量流程：
  1. 方案探索（`/opsx:explore` / `openspec-explore`）
  2. 生成提案与增量规格（`/opsx:propose` / `openspec-propose`）
  3. 按任务清单实施（`/opsx:apply` / `openspec-apply-change`）
  4. 验收后合并规格并归档（`/opsx:archive` / `openspec-archive-change`）
- **实施阶段 TDD 纪律（Red-Green-Refactor）**：执行 `apply` 阶段修改代码时，必须先编写失败测试（Red）并确认失败原因，再编写最小实现使测试通过（Green），最后做必要局部重构（Refactor）并复跑测试；遇到复杂 Bug 或高风险模块时，可按需触发独立 TDD / 调试技能。
- **证据优先（Evidence over claims）**：任何改动完成前，必须附上真实跑通的测试、类型检查或构建日志输出作为完成证据。

## 4. Andrej Karpathy LLM 编码行为准则（Karpathy Guidelines）

- **先想后写（Think Before Coding）**：不要默默猜测需求或隐藏假设；遇到需求歧义、多解方案或潜在冲突时，先停下来说明假设与权衡并向用户确认。
- **简洁优先（Simplicity First）**：只写满足当前需求所需的最小代码；绝不过度设计、不提前搞不必要的抽象，不添加未被要求的功能或配置开关。
- **外科手术式修改（Surgical Changes）**：只修改与当前任务直接相关的代码行；不要顺手重构无关代码、不乱改已有风格或注释；仅清理自己本次修改产生的无用导入或死代码。
- **目标驱动验证（Goal-Driven Execution）**：动手改代码前，先把需求转化为可验证的完成标准（如先写复现问题的测试或检查脚本），持续迭代直到全部验证通过。

## 5. 执行纪律与文档自维护

- **隔离分支与现场保护**：在独立特性分支或 Git Worktree 中执行变更；严禁直接修改主分支或跨出本仓库目录修改外部文件；任务失败或验证未通过时，严禁执行 `git reset --hard` 销毁现场。
- **自维护项目地图**：首个脚手架落地及后续每次新增/变更核心目录、技术栈、常用构建/测试命令或职责边界时，**必须顺手更新本文件顶部「项目概览与技术栈」**，保持文档与代码一致。
- **精简结构化回执**：任务结束时，请按以下精简格式汇报：
  - **改动摘要**：列出关键变更点与涉及模块（1-5 条）。
  - **验证结果**：列出实际运行的测试/类型检查/构建命令及通过情况。
  - **文档同步**：说明是否更新了本仓库 `AGENTS.md` 或相关 `openspec/specs/`。

## 6. 共享 UI Kit 约束（`packages/web/src/ui-kit/`）

- `packages/web/src/ui-kit/` 由工作区根目录 `_shared/ui-kit/` 通过 `_shared/sync-ui-kit.mjs` **单向生成**，文件头带有 `GENERATED FROM _shared/ui-kit — DO NOT EDIT IN SUBPROJECT` 与哈希清单。
- **严禁在本子项目内手动编辑 `packages/web/src/ui-kit/` 的任何文件**；需要修改公共壳层、Token 或通用展示原语时，只改 `../_shared/ui-kit/`，再运行 `node ../_shared/sync-ui-kit.mjs --target "$(pwd)"` 同步。
- 每次前端改动验收前必须运行 `node ../_shared/sync-ui-kit.mjs --check --target "$(pwd)"`，确保零漂移；RulePilot 仅保留自身品牌主题覆盖（`--accent*` / `--focus` / `--rp-*` 映射）与业务插槽/逻辑。
