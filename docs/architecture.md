# 架构与实现说明

本文说明 RulePilot 的代码架构、规则语义、发布状态机、数据模型、安全边界、Web 运营台与已知限制。部署步骤见 [部署与运行指南](quickstart.md)，接口与集成见 [接入与集成指南](integration.md)。

## 架构总览

```text
pnpm workspace
├─ packages/core         领域模型、7 原语引擎、冲突检测、Action 注册表、Drizzle schema、迁移、加密/签名、AI/自动编排、Demo
├─ packages/server       Node 22 + better-sqlite3 HTTP 宿主；同进程托管构建后的 Web 静态资源
├─ packages/worker       Cloudflare Workers + D1 HTTP 宿主；assets 托管 Web 静态资源
├─ packages/web          Vue 3 + Vite + Pinia + Vue Router + Vue I18n + Element Plus 运营台与公开落地页
├─ packages/api-client   类型化 HTTP 客户端，复用 @rulepilot/core/client 的 ACTION_NAMES / ERROR_CODES / query_hash
├─ packages/cli          rp 命令行（MIT）
├─ packages/mcp          rulepilot-mcp stdio / HTTP JSON-RPC（MIT）
├─ scripts/              check-client-boundary.mjs 与夹具测试
└─ .github/workflows/    CI：测试 / 边界检查 / 类型检查 / Web 构建 / v* tag Demo 部署
```

### 分层与边界

- `packages/core/src/app.ts` 创建 Hono 应用并注册所有 Action；`packages/core/src/actions/*` 按领域注册 Action，统一经过 `ActionRegistry.dispatch` 做角色/Scope 校验、Demo 守卫、输入 Zod 解析、错误映射与审计。
- `packages/server` 与 `packages/worker` 只负责运行时适配：数据库驱动（SQLite / D1）、密钥与 AI 提供方注入、静态资源。
- `packages/web`、`packages/cli`、`packages/mcp` 只允许经 `@rulepilot/api-client` 访问后端；`scripts/check-client-boundary.mjs` 与夹具测试在 CI 中强制检查，禁止直接 import `core` 的服务端实现（类型与纯函数 `core/client` 除外）。
- 沙箱执行器 `packages/core/src/runtime/engine.ts` 是纯领域函数，不依赖数据库或 HTTP，SearchGateway 可复用同一执行语义与黄金测试向量。

### 运行时

| 宿主 | 数据库 | AI | 静态资源 |
| --- | --- | --- | --- |
| `packages/server`（Node 22） | better-sqlite3，`RULEPILOT_DB_PATH` 默认 `./data/rulepilot.db`；首次启动自动迁移 | OpenAI 兼容 HTTP | `withStaticAssets` 包装应用：非 `/api`、`/v1` 的 GET/HEAD 请求从 `RULEPILOT_STATIC_DIR`（默认 `packages/web/dist`）读取；带扩展名的缺失文件返回 404，无扩展名路径回退 `index.html`；`assets/*` 不可变长缓存，HTML `no-cache` |
| `packages/worker`（Cloudflare Workers） | D1，首次请求懒迁移（按 D1 实例缓存迁移 Promise） | 优先 Workers AI `env.AI`，可回退 OpenAI 兼容配置 | `assets` 绑定 `../web/dist`，`single-page-application` 回退 |

## 规则领域模型

### 7 原语

所有规则共享信封：`type`、`match: { mode, pattern }`、`priority`（整数 −1,000,000..1,000,000，默认 0，大者优先）、`payload`、`starts_at?`、`expires_at?`、`enabled`、`source_cluster_id?`、`source_case_id?`。

| 类型 | 作用 | payload（authoring） | 校验约束 |
| --- | --- | --- | --- |
| `rewrite` | 查询改写 | `{ target_query }` | `target_query` 非空，≤256 字符 |
| `synonym` | 同义词扩展 | `{ direction: "one_way" \| "two_way", terms: string[] }` | `terms` 2..20 个、去重非空；单向时 `terms[0]` 为源词 |
| `fallback` | 结果不足兜底 | `{ min_results, strategy: "inject_items" \| "fallback_query", item_ids?, fallback_query? }` | `min_results` 1..100（默认 1）；`inject_items` 需要非空 `item_ids`（≤100），`fallback_query` 需要非空查询 |
| `boost` | 加权 | `{ scope: "items" \| "categories" \| "brands" \| "attr", values[], attr_key?, mode: "multiply" \| "add", weight }` | `values` 1..100；`attr` 必填 `attr_key`；`multiply` 权重 `(1, 10]`，`add` 权重 `(0, 1000]` |
| `bury` | 降权 | `{ scope, values[], attr_key?, mode: "multiply" \| "demote_to_bottom", weight? }` | `multiply` 权重 `[0.01, 1)`；`demote_to_bottom` 忽略权重 |
| `pin` | 置顶 | `{ pins: [{ item_id, position }] }` | `position` 为 1-based 正整数；同商品多坑位取最小 `position` |
| `block` | 过滤 | `{ scope: "items" \| "categories" \| "shops" \| "attr", values[], attr_key? }` | `attr` 必填 `attr_key` |

匹配模式：`exact`（规范化后全等）、`contains`（规范化后包含）、`regex`（作用于规范化查询）、`any`（`pattern` 必须为空）。全局黑名单维度为 `blocked_query`（`exact` / `contains`，默认 `contains`）、`blocked_item`、`blocked_shop`、`blocked_category`（精确匹配）。

### 规范化与查询指纹

`normalizeQuery(raw) = NFKC → trim → 连续空白折叠 → 小写`；`query_hash = sha256(normalizeQuery(raw))`（64 位小写 hex），由 `@rulepilot/core/client` 与 `@rulepilot/api-client` 共享。

### 生效窗口

规则生效区间为 `[starts_at, expires_at)`；`expires_at <= now` 视为过期并跳过。编译时按 `priority` 降序、`rule_id` 升序稳定排序。

## 确定性执行管线

`packages/core/src/runtime/engine.ts` 的 `executeRuleset` 严格按以下顺序执行：

1. **Pre-Search**
   - 全局黑名单 `blocked_queries` 命中：直接返回 `items: []`、`total: 0`、`policy_blocked: true`，不请求上游搜索源。
   - `rewrite`：应用优先级最高的 rewrite 得到有效查询（同 match 多个不同目标属阻塞冲突）。
   - `synonym`：按单向/双向扩展生成 `expanded_queries`，供适配器二次召回。
2. **Upstream Query**：按 `min(top_k * 2, 100)` 抓取候选（保证过滤/重排后坑位充足）。
3. **Post-Search**
   - 全局黑名单 `blocked_items` / `blocked_categories` / `blocked_shops` 强制剔除。
   - `block`：按 `items` / `categories` / `shops` / `attr` 过滤。
   - `fallback`：过滤后数量小于 `min_results` 时注入 `fallback_item_ids` 或执行 `fallback_query` 二次召回，按 `item_id` 去重、保留较高分；缺失元数据会跳过并记录告警。
   - `boost` / `bury`：确定性调分；`demote_to_bottom` 移至非沉底结果之后；随后稳定重排。
   - `pin`：按 `position` 升序钉入 1-based 坑位；可从候选集或适配器补齐元数据，补查失败记录 `pin_missing` 告警；命中全局黑名单时黑名单胜出并记录 `pin_globally_blocked` 告警。
4. 分数与乘数按 6 位小数取整，避免跨运行时浮点漂移。

返回字段包括 `items`、`total`、`policy_blocked`、`blocklist_version`、`ruleset_version`、`effective_query`、`expanded_queries`、`warnings`、`simulated_mode`（`connector_query` 表示重跑了改写/扩展查询，`local_rerank` 表示仅本地重排）、`blocked_item_ids`。

## 冲突检测

`packages/core/src/rules/conflicts.ts` 输出 `{ severity, code, rule_ids, match, detail }`，在规则保存、规则集校验、发布、沙箱预览和门禁提交前复用。

**Blocking（阻断发布，HTTP 422 `conflict_blocking`）**

- `rewrite_target_conflict`：同一匹配条件下多条 rewrite 指向不同目标。
- `pin_block_conflict`：同一匹配条件下对同一商品同时 `pin` 与 `block`。
- `pin_position_conflict`：同一匹配条件下多个不同商品抢占同一位置。
- `invalid_regex` / `redos_risk`：正则非法或存在 ReDoS 风险（长度 ≤256，禁止反向引用与后行断言，拒绝嵌套量词与重叠选择分支；执行前再次检查）。

**Warning（允许发布，页面高亮）**

- `pin_globally_blocked`：被置顶商品命中当前全局黑名单。
- `boost_bury_stacking`：同一对象叠加多条 boost/bury，附复合乘数与加成。
- `rule_expiring_soon`：规则已过期或 1 小时内过期。

黄金向量 `packages/core/test/fixtures/runtime-golden-vectors.json` 锁定 7 原语、执行顺序、黑名单覆盖 pin、fallback、pin 边界、稳定排序与 6 位精度。

## 发布状态机

状态枚举：`draft`、`pending_approval`、`published_experiment`、`active`、`superseded`、`rolled_back`；允许迁移定义在 `packages/core/src/releases/store.ts`：

```text
draft              → pending_approval | published_experiment | active
pending_approval   → draft | active
published_experiment → active | rolled_back
active             → superseded | rolled_back
superseded         → active
rolled_back        → （终态）
```

- **版本标识**：`ruleset_version = rp-<ruleset_slug>-v<seq>`，租户内唯一；`seq` 单调递增，版本创建后编译内容不可修改（数据库触发器禁止更新关键字段）。
- **创建快照**：`release.create` 冻结当前草稿为不可变编译信封、冲突摘要与可选 `preview_snapshot`；同一版本号不可覆盖。
- **草稿与发布分离**：后续编辑规则不会改动已有版本，必须创建新版本。
- **门禁**：
  - `release.submitGate` 调 QueryJudge 提交门禁，写入 `gate_run_id`、`gate_mode`、尝试次数与结果；
  - 默认阈值 `max_ndcg_drop=0.01`、`max_single_query_drop=0.15`、`max_zero_result_rate_increase=0.005`、`min_improved_target_queries_ratio=0.5`；
  - `gate.completed` 回调或 `release.refreshGate` 更新 `gate_verdict` 与结果；
  - 租户设置 `require_qj_gate_for_production=true` 时，生产发布要求 `gate_verdict === "pass"`，否则 409 `gate_not_passed`。
- **审批**：
  - 默认 `require_two_person_approval=true`：`requestApproval` 进入 `pending_approval`，审批人（`approver` / `tenant_admin`，不能是 Token）`approve` 后退回可发布状态，且 `approval_requested_by !== actor.id`；
  - 关闭双人审批后，审批人/管理员可直接发布生产，但仍禁止 Token 执行生产发布；
  - `reject` 将版本退回 `draft` 并记录原因。
- **TrafficLab 发布**：`release.publish` 且 `target=trafficlab` 调用真实 `POST /v1/experiments`，成功后状态变为 `published_experiment` 并写入 `linked_experiment_id`；失败不会伪造实验编号。
- **生产晋升**：TrafficLab `experiment.concluded` + `decision=rollout` + `human_confirmed=true` 时 `published_experiment → active`，旧 `active` 变为 `superseded`；`rollback` 时变为 `rolled_back` 并回退上一稳定版本。
- **人工回滚**：`release.rollback` 将当前 `active` 置为 `rolled_back`，目标历史稳定版本重新 `active` 并更新 `rule_sets.active_ruleset_version`。
- **发射守卫**：发布前重新计算冲突，存在 blocking 冲突时拒绝；TrafficLab/生产发布与回滚均写审计并 best-effort 通知 CaseLoop。

## 全局黑名单

- 独立于规则版本的生命周期：每次新增、移除、恢复、紧急批量变更都生成新的不可变 `gb-v<seq>` 发布快照，`mutation` 使用数据库事务/顺序更新 `tenants.active_blocklist_version`。
- 仅 `tenant_admin` / `safety_operator` 可读写，且仅人类会话（Token 无匹配 Scope）；新增/移除/恢复必须提供 `reason`（5..500 字符），新增值 ≤256 字符。
- `blocklist.publishEmergency` 支持一次最多 100 条 add/remove 变更并原子生成单个新版本。
- 恢复历史版本不会改写旧版本，而是以所选快照生成**新的** `gb-v<seq>`；旧条目记录保留 `removed_at` / `removed_by`。
- 生效后 best-effort 向 SearchGateway `<endpoint>/internal/cache/invalidate` 发送 HMAC 签名通知（5s 超时）；失败不回滚本地事务，写审计并依赖 Delivery `max-age=5` 兜底。
- Delivery 输出只含编译字段，不含 `reason` / `created_by` 等审计信息；执行期黑名单优先级高于 pin / boost / fallback。

## AI 规则生成与自动编排

### AI 提供方

- `packages/core/src/ai/provider.ts` 定义统一 `AiProvider` 接口（`generateStructured`）。
- `workers-ai.ts`：调用 `env.AI.run(model, ...)`，默认模型 `@cf/meta/llama-3.1-8b-instruct`。
- `openai.ts`：调用 `<baseUrl>/chat/completions`，默认模型 `gpt-4o-mini`。
- 统一 20s 超时、最多重试 1 次（网络/5xx）；JSON 提取后经 Zod 校验；错误映射 `ai_timeout`、`ai_invalid_response`、`upstream_error`、`ai_not_configured`。
- 选择顺序：请求 `ai_provider` → 租户设置 → 环境 `RULEPILOT_AI_PROVIDER` → Worker `AI` 绑定 → OpenAI 兼容配置。
- 审计只记录提供方、模型、耗时、token 用量、规则数与来源摘要，不保存提示词原文或 API Key。

### AI 建议

- `ai.suggestRules` 输入问题簇或异常查询，输出 `suggestion_id`、`source`、`model`、`rules[]`（仅 7 原语，附 `confidence` 0..1、`reason`、`needs_review`、`source_case_id`）、`warnings`、`confidence_max`。
- 默认置信度阈值 0.6；`confidence < threshold` 标记 `needs_review`。
- `ai.acceptSuggestion` 在目标规则集草稿中创建规则，并复用与人工规则相同的 schema、ReDoS 校验与冲突检测；含 `needs_review` 规则时必须显式 `confirm_low_confidence: true`，否则 409 `low_confidence_confirmation_required`。重复采纳返回已有结果（`duplicate: true`）。
- 建议持久化在 `ai_suggestions`，支持按问题簇查询最新建议。

### 自动编排

`autopilot_runs` 持久化状态机：`AUTOPILOT_STEPS` 为 `generating`、`validating`、`previewing`、`adoption`、`version`、`gate`、`experiment`；状态枚举包括排队、执行中、等待人工采纳、等待门禁、已完成与各类失败/取消。

- `autopilot.start`：生成建议 → 校验候选冲突 → 批量回放（代表查询最多 20 条）→ 停在 `awaiting_adoption` 等待人工确认；相同 `(ruleset_id, source, actor)` 复用已有运行（幂等键）。
- `autopilot.continue`：采纳所选规则 → 创建不可变版本 → 提交门禁；若门禁同步返回通过则继续创建实验，否则停在 `waiting_gate` / `gate_failed`。
- `autopilot.refreshGate` 主动刷新门禁；QueryJudge 回调 `gate.completed` 会调用 `resumeAutopilotAfterGate` 自动推进或标记失败。
- 实验步骤通过 `createExperimentAndPublish` 真实创建 TrafficLab 实验；失败停在 `experiment_failed`，`autopilot.retry` 在已拿到 `experiment_id` 时只对账本地状态，不重复创建实验。
- `autopilot.cancel` 取消未终态运行；所有 AI 流程都不包含自动生产发布。

### 批量回放

`workbench.batchPreview`：

- 输入 `ruleset_id`、可选 `connector_id`、`queries` 1..20 条、`top_k` 1..100（默认 20）。
- 对查询做 NFKC 去重并返回 `duplicate_count`；逐查询查前/改后结果、Diff（promoted / demoted / blocked / added / removed）、冲突与告警。
- 汇总 `improved_queries`、`regressed_queries`、`unchanged_queries`、`zero_result_queries`、`avg_latency_ms`；单查询失败进入 `failures` 可重试，全部失败返回 502 `upstream_error`。

## 数据模型

迁移集中在 `packages/core/src/db/migrate.ts`，所有业务表带 `tenant_id` 并启用租户过滤，时间为 UTC ISO-8601 字符串。

| 表 | 用途 |
| --- | --- |
| `tenants` | 租户、设置 JSON（门禁/双人审批开关）、黑名单序列与生效版本 |
| `users` / `memberships` / `sessions` | 用户、租户角色、会话（仅存 token 哈希） |
| `api_tokens` | Scoped Token（仅存哈希） |
| `audit_logs` | 只追加审计（触发器禁止 UPDATE/DELETE） |
| `search_connectors` | 搜索连接器配置与加密凭据 |
| `sister_links` | CaseLoop / QueryJudge / TrafficLab / SearchGateway 集成（同类型仅一个启用） |
| `rule_sets` / `rules` | 规则集、草稿规则、生效版本指针与来源追溯 |
| `global_blocklist_entries` / `global_blocklist_releases` | 黑名单条目与不可变版本快照 |
| `ruleset_releases` | 不可变规则版本、门禁/审批/实验/回滚字段（触发器保护内容不可变） |
| `webhook_deliveries` | 入站/出站投递去重与状态记录 |
| `ai_suggestions` | AI 建议、模型、置信度与采纳状态 |
| `autopilot_runs` | 自动编排运行、步骤 JSON、门禁与实验引用 |
| `demo_seed_state` | 演示种子版本标记 |

## 安全与权限

- **密码**：PBKDF2-SHA256，120,000 次迭代，16 字节随机盐（`packages/core/src/auth/password.ts`）。
- **会话**：Cookie `rp_session` 仅携带随机不透明 token，库中保存 SHA-256 哈希，`HttpOnly` + `SameSite=Lax`，默认 7 天有效；演示会话 2 小时。
- **API Token**：明文只在创建响应出现一次；支持 `delivery:read`、`rules:write`、`mcp:agent`；`requiresHuman` 动作（`tenant.updateSettings`、`release.approve/reject/rollback`、`link.testCacheInvalidation` 等）拒绝 Token。
- **凭据加密**：`AES-256-GCM`，信封格式 `v1:<iv b64>:<tag b64>:<ciphertext b64>`；主密钥来自 `RULEPILOT_ENCRYPTION_KEY`（32 字节 base64/hex/raw），缺失或不合法直接启动失败。连接器凭据与 Link token 加密落库，Drizzle/mapper 响应只返回 `has_credentials` / `has_token` 布尔。
- **Webhook 安全**：HMAC-SHA256 签名常量时间比较；入站按 delivery id 幂等去重；未知版本/非终态结论记审计并返回 200。
- **审计**：所有 Action 可声明审计元数据，自动记录 actor、动作、目标与摘要；审计查询仅 `tenant_admin` / `approver` / `safety_operator`，最多 200 条/页。
- **租户隔离**：所有查询带 `tenant_id`，Delivery 响应输出 `Vary: Authorization` 防止共享缓存串租户。

## Web 运营台

- 技术栈：Vue 3 + Vite + Pinia + Vue Router + Vue I18n + Element Plus（`packages/web`）。
- 路由：公开 `/`（落地页）、`/login`、`/forbidden`；认证壳层 `/workbench`（AI 修复驾驶舱，含 `?mode=ai|manual|suggestions|autopilot` 入口）、`/rulesets`、`/rulesets/:id`、`/blocklist`、`/gates`、`/approvals`、`/releases`、`/admin/connectors`、`/admin/integrations`、`/admin/tokens`、`/admin/audit`（共 9 个页面组；`/admin/audit` 对 `tenant_admin` / `approver` / `safety_operator` 开放，其余管理页仅管理员）。
- 路由守卫在进入认证页面前检查会话，按页面要求的角色跳转 `/forbidden`；所有后端调用经 `api-client`。
- 共享壳层 `src/layouts/AppShell.vue` 包装 `src/ui-kit/` 的 `AppShell`（56px 顶栏、220px/184px 分组侧栏、三断点抽屉、右上角 `DemoStatusChip`）；公共原语（PageHeader、FilterBar、EmptyState、ErrorState、AppSkeleton、StatusBadge）以兼容 Props/Slots/Emits 的包装保留。
- 设计系统：`tokens.css` / `theme.css` / `layout.css` 定义靛紫主题（Light `#6D28D9` / Dark `#A78BFA`）、明暗切换（`localStorage` 键 `rp-theme`，首屏脚本避免闪烁）、响应式布局；深色与浅色关键色对由 `themeContrast.test.ts` 守卫 WCAG AA。
- 文案：全部用户可见文案收敛到 `packages/web/src/locales/zh-CN.ts`；`terminology.test.ts` 扫描 `.vue` 中硬编码中文、禁用词、缺失 key 与页面标题覆盖。
- 落地页：`src/pages/LandingPage.vue` 与 `src/components/landing/*`（V3HeroProof、V3RunConsole、V3Results、V3ModeCards 等），核心文案在 `zhCN.landing`，演示入口由 `/api/demo/status` 驱动，示例数据明确标注。
- UI Kit 约束：`packages/web/src/ui-kit/` 由工作区上级 `_shared/ui-kit/` 单向同步生成，仓库内禁止手改；修改共享原语需在 `_shared` 进行后运行同步脚本并校验零漂移（命令见 [部署与运行指南](quickstart.md)）。

## 测试策略

- 单元/契约测试位于 `packages/core/test`（Action 目录、认证、RBAC、Token、规则 schema、冲突、运行时黄金向量、黑名单、发布状态机、门禁、TrafficLab、CaseLoop handoff、Webhook、AI、批量回放、自动编排、Demo、设置、连接器、D1 适配、迁移等）。
- `packages/server/test` 覆盖 Node 宿主启动、加密密钥 fail-fast、构建产物静态托管与 SPA 回退、路径穿越防护。
- `packages/web/test` 使用 Vue Test Utils + jsdom 覆盖页面契约、AI 驾驶舱、发布链路、落地页、壳层/原语、主题对比度与术语守卫。
- `scripts/test` 覆盖客户端边界检查夹具；`packages/api-client` 与 `packages/worker` 各有测试。
- 常用命令见 [部署与运行指南](quickstart.md#本地开发与验收命令)。

## 已知限制与非目标

- **数据库**：仅支持 SQLite（Node）与 Cloudflare D1（Worker），不提供 PostgreSQL 或 Helm 编排。
- **搜索写入**：不直接写回 Elasticsearch / OpenSearch / Algolia 等引擎，只通过 Delivery API 提供编译后的规则版本与黑名单；沙箱通过连接器读取搜索源。
- **实验算法**：不实现 TrafficLab 的统计、分桶与决策算法，只创建实验并消费 `experiment.concluded` 结论。
- **正则安全**：采用长度与结构启发式检查（阻断 ReDoS 常见模式），不等价于 RE2 完整保证；Worker 环境需保守使用正则。
- **AI 依赖**：AI 起草依赖外部模型提供方；未配置时相关入口返回 `ai_not_configured`，人工规则、沙箱、发布与黑名单仍可独立使用。
- **演示环境**：演示数据按种子版本幂等补齐，没有定时重置任务；AI 使用 `[env.demo]` 绑定的 Workers AI，外部系统使用确定性替身，演示写入受只读守卫限制。
- **Webhook 保留**：`WEBHOOK_DELIVERY_RETENTION_DAYS = 7` 常量已定义，但当前未实现自动清理过期 `webhook_deliveries` 的后台任务。
- **账户能力**：当前没有找回密码 / 邮件邀请流程；公开注册接口默认创建 `viewer`，成员管理 UI 不在当前范围内。
- **国际化**：Web 文案目前仅提供 `zh-CN` 单一语言。
- **部署产物**：仓库提供 Dockerfile 与 `deploy:demo` 脚本，但未发布官方镜像、npm 包或二进制发行版；Docker 镜像需本地构建；`v*` tag 部署依赖自行配置 Cloudflare Secrets。
- **外部依赖降级**：缺少 CaseLoop / QueryJudge / TrafficLab / SearchGateway 时功能按降级矩阵隐藏对应入口，不影响其余链路；本地 Node 宿主未自动启用 Demo 配置（Demo 以 Worker `[env.demo]` 为准）。
