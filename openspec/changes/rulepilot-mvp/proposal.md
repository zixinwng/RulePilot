# Proposal

## Why

RulePilot 是 SearchLab 矩阵（`QueryJudge -> CaseLoop -> RulePilot -> TrafficLab`）中缺失的「执行之手」：CaseLoop 诊断出的问题簇如果只能停留在报表里，就无法转化为可审计、可沙箱验证、可灰度上线的搜索干预。旧版 `rulepilot-mvp` 规划仅有 4 个页面、5 种语义未闭环的原语、纯 JSON 下发、未接 QueryJudge 门禁、也缺少全局敏感黑名单，无法支撑真实运营与风控场景。

本次变更把 `rulepilot-mvp` 升级为完整 MVP：**「所见即所得的可视化搜索运营干预台（主干）+ 紧急风控黑名单快通道 + 不可变规则版本中心 + Agent/MCP 批量副驾驶」**。即使客户不部署 QueryJudge / CaseLoop / TrafficLab，仅凭 RulePilot + SearchGateway 也能获得类似 Algolia Merchandising Studio 的独立能力：可视化检索商品 → 置顶/加权/降权/屏蔽 → 沙箱对比 → 审批发布 / 一键回滚；风控人员可秒级全站屏蔽敏感商品或敏感词。

## What Changes

- **七大规则原语闭环**：`rewrite`、`synonym`、`fallback`（召回层），`boost`、`bury`、`pin`（排序层），`block`（过滤层），统一 `match`（`exact | contains | regex | any`）、`priority`、`starts_at` / `expires_at` 定时窗口与 `cluster_id` / `case_id` 来源追溯。
- **冲突分级引擎**：发布前检测 4 类 `blocking` 冲突（互斥 rewrite、pin/block 矛盾、坑位抢占、非法/ReDoS 正则）与 3 类 `warning`（命中全局黑名单、boost/bury 叠加、即将/已过期），阻断发布返回 `422 conflict_blocking`。
- **紧急全局敏感黑名单**：独立 `global_blocklist_entries` / `global_blocklist_releases` 与 `gb-v<seq>` 版本，支持敏感词、商品、店铺、类目四维；仅 `tenant_admin` / `safety_operator` 可操作且必填 `reason`（≥5 字符）；跳过 TrafficLab 灰度直接生效、强审计，并主动通知 SearchGateway 失效缓存。执行优先级永远高于 `pin` / `boost` / `fallback`。
- **统一版本与发布状态机**：对外版本统一为 `ruleset_version = rp-<slug>-v<seq>`；状态机统一为 `draft -> pending_approval -> published_experiment -> active -> superseded -> rolled_back`，彻底消除旧版 `proposal.md` / `design.md` 的枚举与版本字段冲突。
- **QueryJudge 发布前门禁**：支持 `fast_llm` / `hybrid_async` 两种模式提交 `POST /v1/projects/:project_id/gates`，接收 `gate.completed` 回调并落 `gate_run_id` / `gate_verdict`；租户可配置「发生产前必须通过 QJ 门禁」。
- **Delivery API 与三方 Webhook**：提供 `GET /v1/delivery/rulesets/:ruleset_version`、`GET /v1/delivery/rulesets/active`（`ruleset_id` 主参数 + `ruleset_slug` 别名）、`GET /v1/delivery/rulesets?status=published_experiment,active` 与 `GET /v1/delivery/blocklist/active`（ETag + 分层缓存 + `Vary: Authorization`，统一 `schema_version: "2.0"` 编译信封）；实现 TrafficLab `experiment.concluded`、QueryJudge `gate.completed` 入站验签幂等，以及 CaseLoop `ruleset.published` / `ruleset.rolled_back` 出站通知。
- **可视化运营台（9 页面）**：`/workbench`（三栏所见即所得：规则抽屉 + 实时商品卡片流 + Before/After Diff）、`/rulesets`、`/blocklist`、`/gates`、`/approvals`、`/releases`，以及 `/admin/connectors`、`/admin/integrations`、`/admin/tokens` + `/admin/audit`。
- **工程基线**：初始化 7 包 pnpm Monorepo（`core`、`server`、`worker`、`web`、`api-client`、`cli`、`mcp`），TypeScript、Hono、Drizzle SQLite/D1、Vue 3、Vitest、Node `>=22.12`，并加入 `scripts/check-client-boundary.mjs`；沙箱执行器与 SearchGateway `@searchlab/runtime` 共享同一份规则语义与黄金测试向量。
- **明确不在本次范围**：RulePilot 内嵌 LLM 推理/自动改写闭环；向 ES/Algolia 直接写回插件；PostgreSQL 双方言与 Helm Chart；CaseLoop 历史 `patrol` / `regression` 模块；TrafficLab 统计与决策算法本身。

## Capabilities

### New Capabilities
- `auth-and-connectors`: 多租户认证、5 角色 RBAC、Scoped API Token、AES-256-GCM 凭证加密、Search Connector（REST JSON / ES / OpenSearch / Demo）与姐妹系统 Link 管理、不可篡改审计。
- `rules-and-conflicts`: Rule Set 与 7 原语 CRUD、触发/优先级/定时窗口、CaseLoop 来源追溯、Blocking/Warning 冲突分级与正则安全校验。
- `rule-execution-and-sandbox`: 与 `CONTRACTS.md` §3.5.B 完全一致的确定性执行顺序、共享 `query_hash`、黄金测试向量、沙箱 Before/After 预览与商品检索选择器。
- `global-blocklist`: 紧急敏感黑名单四维屏蔽、`gb-v<seq>` 独立不可变版本、角色与强制原因、最高优先级仲裁、秒级生效与 Gateway 缓存失效。
- `release-gates-and-delivery`: 不可变 `ruleset_version` 快照、统一发布状态机、双人审批、QueryJudge 门禁、TrafficLab 结论闭环、CaseLoop 回写、Delivery API 与回滚。
- `workbench-and-admin-ui`: 9 个页面（含 `/workbench` 三栏运营台的悬停干预、商品选择器、实时 Diff）以及只读/角色受限/未连接降级等交互状态。

### Modified Capabilities
<!-- None: greenfield repository, `openspec/specs/` 为空基线。 -->

## Impact

- **New Monorepo**：`packages/core`（领域模型、规则引擎、冲突检测、Action 注册表、Drizzle schema）、`packages/server`（Node + better-sqlite3）、`packages/worker`（Cloudflare Workers + D1）、`packages/web`（Vue 3 + Pinia + Vue I18n）、`packages/api-client`、`packages/cli`（`rp`）、`packages/mcp`（`rulepilot-mcp`）。
- **Database**：新增 `tenants`、`users`、`memberships`、`api_tokens`、`audit_logs`、`search_connectors`、`sister_links`、`rule_sets`、`rules`、`ruleset_releases`、`global_blocklist_entries`、`global_blocklist_releases`、`webhook_deliveries`。
- **Public APIs**：`/v1/delivery/*` 交付接口、`/v1/webhooks/trafficlab`、`/v1/webhooks/queryjudge`、Action 目录（`connector.*`、`link.*`、`ruleset.*`、`rule.*`、`workbench.*`、`blocklist.*`、`release.*`、`caseloop.*`）。
- **Sister Projects**：
  - `CaseLoop`：拉取 `cluster_id` / `case_id` / 代表查询上下文，回写 `linked_ruleset_version` / `linked_experiment_id` 关联事件。
  - `QueryJudge`：提交 `gate_run_id` 门禁并消费 `gate.completed`。
  - `TrafficLab`：发布 `ruleset_version` 到实验、消费 `experiment.concluded` 的 `rollout` / `rollback`。
  - `SearchGateway`：交付编译规则与 `blocklist_version`，并接收主动缓存失效通知；共享 `@searchlab/runtime` 执行语义。
- **Contracts**：严格对齐 `CONTRACTS.md` v2.0.1 第 1、2、3.3、3.4、3.5、3.6 节；对外只使用字符串 `ruleset_version`、`blocklist_version`、`gate_run_id`、`cluster_id`、`experiment_id` 等标准字段，不新增跨项目同义字段。
