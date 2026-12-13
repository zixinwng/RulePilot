# Design

## Context

RulePilot 当前是仅含 OpenSpec 与 `AGENTS.md` 的空仓库。姐妹项目 `CaseLoop` / `TrafficLab` 已验证 pnpm Monorepo（Hono + Drizzle + Action 注册表 + Vue 3 Web + CLI/MCP）可复用，因此本设计沿用同一套工程骨架。本变更只产出 OpenSpec 规格，不落地业务代码；所有实现细节用于指导 Batch 1–4。

**唯一功能范围基准**：`RulePilot 架构升级与实施蓝图`；**唯一跨项目字段基准**：`CONTRACTS.md` v2.0.1 第 1、2、3.3、3.4、3.5、3.6 节。

## Goals / Non-Goals

**Goals**
- 7 种规则原语具备精确定义、校验、冲突分级与确定性执行语义。
- RulePilot 沙箱与 SearchGateway 线上执行 100% 同源，用黄金测试向量锁定行为。
- 版本、发布、审批、门禁、实验、回滚构成一条可审计的状态机。
- 全局敏感黑名单拥有独立于规则版本的生命周期与最高仲裁权。
- 仅部署 RulePilot + SearchGateway 时，产品仍能独立闭环。
- 9 个页面覆盖运营、风控、审批、发布与管理，不出现手抄 `item_id`。

**Non-Goals**
- 不内嵌 LLM 推理：AI 起草由外部 Agent 经 MCP / Web / CLI 发起，RulePilot 负责确定性校验、模拟与版本管理。
- 不直接写回 ES / OpenSearch / Algolia，只通过 Delivery API 拉取。
- 不实现 TrafficLab 的统计、分桶与决策算法；不依赖 CaseLoop 已废弃的 `patrol` / `regression`。
- 不提供 PostgreSQL 双方言、Helm Chart 或多区域部署编排。

## Architecture

```
pnpm workspace
├─ packages/core       领域模型、7 原语引擎、冲突检测、Action 注册表、Drizzle schema、加密与签名
├─ packages/server     Node + better-sqlite3 HTTP 宿主（Hono）
├─ packages/worker     Cloudflare Workers + D1 HTTP 宿主（Hono）
├─ packages/web        Vue 3 + Pinia + Vue I18n 运营台（9 页面）
├─ packages/api-client 类型化 HTTP 客户端 + 共享 Zod schema
├─ packages/cli        `rp` 命令（规则、沙箱、发布、回滚、黑名单）
├─ packages/mcp        `rulepilot-mcp` stdio/HTTP MCP Server
└─ scripts/check-client-boundary.mjs  禁止 web/cli/mcp 绕过 api-client 直连 core 服务端实现
```

- `core` 同时被 `server` / `worker` / `web`（仅类型与纯函数）复用；`web` / `cli` / `mcp` 只允许经 `api-client` 访问后端。
- 沙箱执行器是 `core` 中的纯函数模块 `runtime/`，未来由 SearchGateway `@searchlab/runtime` 直接复用或逐字对齐。
- Action 注册表统一承载 REST 与 MCP/CLI 的能力目录，避免三套行为漂移。

## Identifier Contract

| 字段 | 规则 |
| :--- | :--- |
| `ruleset_id` | RulePilot 内部逻辑主键，如 `rs_main`；对外稳定。 |
| `ruleset_version` | 对外唯一版本标识，`rp-<ruleset_slug>-v<seq>`，`1..64` 字符，如 `rp-main-v12`。`seq` 为租户内该 Rule Set 的单调递增整数，仅内部排序。 |
| `blocklist_version` | `gb-v<seq>`，租户内单调递增，独立于规则版本。 |
| `query_hash` | `sha256(lowercase(collapseWhitespace(trim(NFKC(raw_query)))))`，64 位小写 hex。 |
| `gate_run_id` | QueryJudge 门禁运行主键，原样存储，不自行生成。 |
| `round_id` | QueryJudge 评测轮次主键，门禁请求可选携带 `baseline_round_id`。 |

- **禁止**：整数型对外版本、`evaluation_run_id`、`linked_rule_id`、`linked_exp_id`、`release_version`、`version` 等历史漂移字段。
- `ruleset_slug` 仅用于拼接版本号和 UI 展示，不作为跨项目字段；`GET /v1/delivery/rulesets/active` 的契约参数是 `ruleset_id`。

## Data Model

所有表带 `tenant_id` 并启用租户过滤；时间统一 UTC ISO-8601 字符串。

- `tenants`：`id`、`slug`、`name`、`settings_json`（含 `require_qj_gate_for_production`、`require_two_person_approval`）、`next_blocklist_seq`、`active_blocklist_version`、`created_at`。
- `users`：`id`、`email`、`password_hash`、`display_name`、`created_at`。
- `memberships`：`id`、`tenant_id`、`user_id`、`role`（`tenant_admin | approver | safety_operator | operator | viewer`）、`created_at`，唯一 `(tenant_id, user_id)`。
- `sessions`：`id`、`tenant_id`、`user_id`、`membership_id`、`token_hash`（仅存哈希）、`expires_at`、`created_at`；Cookie 只携带不透明会话令牌。
- `api_tokens`：`id`、`tenant_id`、`name`、`token_hash`、`scopes_json`、`last_used_at`、`revoked_at`、`created_at`。
- `audit_logs`：`id`、`tenant_id`、`actor_type`（`user | token | system`）、`actor_id`、`action`、`target_type`、`target_id`、`detail_json`、`ip`、`created_at`；仅追加，无更新/删除 Action。
- `search_connectors`：`id`、`tenant_id`、`name`、`type`（`rest_json | elasticsearch | opensearch | demo`）、`endpoint`、`config_json`、`credentials_encrypted`、`status`、`created_at`。
- `sister_links`：`id`、`tenant_id`、`type`（`caseloop | queryjudge | trafficlab | searchgateway`）、`name`、`endpoint`、`token_encrypted`、`config_json`（含 `all_decisions`、`gate_project_id` 等）、`enabled`、`last_checked_at`、`status`。
- `rule_sets`：`id`、`tenant_id`、`slug`（租户内唯一）、`name`、`connector_id`、`active_ruleset_version`、`next_seq`、`created_at`。
- `rules`：`id`、`tenant_id`、`ruleset_id`、`type`、`match_mode`、`match_pattern`、`priority`、`payload_json`、`starts_at`、`expires_at`、`enabled`、`source_cluster_id`、`source_case_id`、`created_at`、`updated_at`。
- `ruleset_releases`：`ruleset_version`（租户内唯一）、`tenant_id`、`ruleset_id`、`seq`、`target`（`trafficlab | production`）、`status`（`draft | pending_approval | published_experiment | active | superseded | rolled_back`）、`compiled_payload_json`、`conflict_summary_json`、`preview_snapshot_json`（审批用沙箱对比快照）、`gate_run_id`、`gate_mode`（`fast_llm | hybrid_async`）、`gate_verdict`（`pass | fail | inconclusive`）、`gate_result_json`（指标、失败检查、退化词）、`linked_experiment_id`、`approval_status`（`none | pending | approved | rejected`）、`approval_requested_by`、`approved_by`、`published_by`、`created_at`、`published_at`、`rolled_back_at`；同一 `ruleset_id` 最多一个 `active`。
- `global_blocklist_entries`：`id`、`tenant_id`、`dimension`（`blocked_query | blocked_item | blocked_shop | blocked_category`）、`value`、`match_mode`（查询维度为 `exact | contains`，其余固定 `exact`）、`reason`、`created_by`、`created_at`、`removed_at`、`removed_by`。
- `global_blocklist_releases`：`blocklist_version`（租户内唯一）、`tenant_id`、`seq`、`compiled_payload_json`、`entry_ids_json`、`reason`、`actor_id`、`created_at`；只追加，不修改历史行；租户 `active_blocklist_version` 指向当前生效版本。
- `webhook_deliveries`：`id`、`tenant_id`、`direction`（`inbound | outbound`）、`source`（`trafficlab | queryjudge | caseloop | searchgateway`）、`delivery_id`、`event`、`payload_sha256`、`status`、`attempts`、`last_error`、`created_at`，唯一 `(tenant_id, source, direction, delivery_id)`，保留 ≥7 天。

## Rule Domain Model

通用规则信封（持久化与编译后一致）：`rule_id`、`type`、`match: { mode, pattern }`、`priority`（整数，默认 0，大者优先）、`starts_at?`、`expires_at?`、`payload`。

### Authoring payloads（蓝图 §2.1）

| type | payload |
| :--- | :--- |
| `rewrite` | `{ target_query: string }` |
| `synonym` | `{ direction: "one_way" \| "two_way", terms: string[] }` |
| `fallback` | `{ min_results: number, strategy: "inject_items" \| "fallback_query", item_ids?: string[], fallback_query?: string }` |
| `boost` | `{ scope: "items" \| "categories" \| "brands" \| "attr", values: string[], attr_key?: string, mode: "multiply" \| "add", weight: number }` |
| `bury` | `{ scope: "items" \| "categories" \| "brands" \| "attr", values: string[], attr_key?: string, mode: "multiply" \| "demote_to_bottom", weight?: number }` |
| `pin` | `{ pins: Array<{ item_id: string, position: number }> }` |
| `block` | `{ scope: "items" \| "categories" \| "shops" \| "attr", values: string[], attr_key?: string }` |

### Compiled payloads（对齐 `CONTRACTS.md` §3.5.B）

编译期把 authoring 字段规范化为契约维度字段，不改变语义：

| type | compiled payload |
| :--- | :--- |
| `rewrite` | `{ target_query }` |
| `synonym` | `{ direction, terms }` |
| `fallback` | `{ min_results, strategy, fallback_item_ids?, fallback_query? }` |
| `boost` | `{ scope, item_ids? \| categories? \| brands? \| attr_match?, mode: "multiply" \| "add", multiplier?, add? }`（`weight` 映射为 `multiplier` 或 `add`） |
| `bury` | `{ scope, item_ids? \| categories? \| brands? \| attr_match?, mode: "multiply" \| "demote_to_bottom", multiplier? }` |
| `pin` | `{ pins: [{ item_id, position }] }` |
| `block` | `{ item_ids? \| categories? \| shops? \| attr_match? }` |

- `attr` 维度必须提供 `attr_key`，编译为 `attr_match: { [attr_key]: value }`；多值以 `values[]` 展开为数组。
- 编译规则：同一 release 中相同 `type + match + payload` 不合并，保持原 `rule_id`，便于审计与冲突定位。
- 编译输出规则按 `priority` 降序、`rule_id` 升序稳定排序。

### Validation & matching

- `match.mode = "any"` 时 `pattern` 必须为空或省略；其余模式 `pattern` 必填。
- Query 匹配前统一执行 NFKC + trim + collapseWhitespace + lowercase；`exact` 比较规范化后全等，`contains` 包含子串，`regex` 作用于规范化后 Query。
- `synonym.terms` ≥2 个去重非空字符串；`one_way` 以 `terms[0]` 为源词扩展到其余词，`two_way` 任意词互扩。
- `boost.multiply`：`1.0 < weight <= 10.0`；`boost.add`：`0 < weight <= 1000`。
- `bury.multiply`：`0.01 <= weight < 1.0`；`demote_to_bottom` 忽略 `weight`。
- `pin.position` 为 1-based 正整数；`fallback.min_results` ≥1，默认 1；`strategy = inject_items` 时 `item_ids` 必填且非空，`fallback_query` 时该字段必填。
- 规则生效窗口 `[starts_at, expires_at)`；`expires_at <= now` 视为过期，执行期跳过。
- 同一 Query 多条匹配规则按 `priority` 降序、`rule_id` 升序依次应用；所有列表保持稳定排序（分数降序，同分按上游 rank 升序）。

## Deterministic Execution Pipeline

严格按 `CONTRACTS.md` §3.5.B 执行，RulePilot 沙箱与 SearchGateway 共用：

1. **Pre-Search**
   1. `global_blocklist.blocked_queries`：命中即返回 `items: []`、`total: 0`、`policy_blocked: true`，**不请求上游**。
   2. `rewrite`：应用优先级最高的 rewrite；同 match 多条不同目标属 `blocking`，正常发布版本不会出现。
   3. `synonym`：产出扩展词组，供适配器多路查询或二次召回。
2. **Upstream Query**：`top_k` 实际抓取 `min(top_k * 2, 100)` 条，保证过滤/重排后坑位充足。
3. **Post-Search**
   4. `global_blocklist.items / categories / shops`：强制剔除，优先级最高。
   5. `block`：按 items / categories / shops / attr 过滤。
   6. `fallback`：过滤后条数 `< min_results` 时注入 `fallback_item_ids` 或执行 `fallback_query` 二次召回；与现有结果按 `item_id` 去重，保留较高分，缺元数据项跳过并记录告警。
   7. `boost` / `bury`：确定性调分；`demote_to_bottom` 移至非沉底结果之后；随后稳定重排。
   8. `pin`：按 `position` 升序钉入 1-based 坑位；从候选集提取或经 Adapter 补查元数据，补查失败则跳过并记录 `pin_missing` 告警；若命中全局黑名单则黑名单胜出并记录告警。同商品多坑位时最小 `position` 生效。
- 执行结果附带 `policy_blocked`、`blocklist_version`、`ruleset_version`、`simulated_mode`（仅沙箱）与告警列表。
- 所有阈值/乘数处理使用固定精度（分数保留 6 位小数）避免跨运行时浮点漂移。

## Conflict Engine

冲突结果结构：`{ severity: "blocking" | "warning", code, rule_ids, match, detail }`。

**Blocking（阻断发布，HTTP 422 `conflict_blocking`）**
1. `rewrite_target_conflict`：同一 match 的多条 rewrite 指向不同 `target_query`。
2. `pin_block_conflict`：同一 match 对同一 `item_id` 同时存在 `pin` 与 `block`。
3. `pin_position_conflict`：同一 match 的不同规则对同一 `position` 指定不同 `item_id`。
4. `invalid_regex` / `redos_risk`：正则非法或存在 ReDoS 风险。
   - 限制：长度 ≤256；禁止反向引用 `\1`、后行断言；拒绝嵌套量词（如 `(a+)+`）与重叠选择分支（如 `(a|aa)+`）；执行前再次做安全模式检查。

**Warning（允许发布，前端高亮）**
1. `pin_globally_blocked`：被 pin 的商品当前命中全局黑名单（提示「将被全局黑名单覆盖」）。
2. `boost_bury_stacking`：同一对象叠加多条 boost/bury（展示最终复合倍率）。
3. `rule_expiring_soon`：`expires_at` 已过期或距今 `<1 小时`。

- 校验入口：`rule.create/update`、`ruleset.validate`、`release.*` 提交前、`/gates` 前。
- `conflict_summary_json` 随 release 持久化；发布时重新计算，防止草稿修改后漏检。
- `workbench.searchPreview` 返回当前草稿冲突状态，前端显示 Blocking/Warning 徽标。

## Release State Machine

```
draft
 ├─(publish target=trafficlab)────────────────────────→ published_experiment
 └─(requestApproval, target=production)──→ pending_approval
                                               ├─(reject)──→ draft
                                               └─(approve + publish)──→ active

published_experiment
 ├─(trafficlab rollout)──→ active
 └─(trafficlab rollback / manual rollback)──→ rolled_back

active
 ├─(new version active)──→ superseded
 └─(manual rollback / trafficlab rollback)──→ rolled_back
```

- **创建快照**：`release.create`（内部也可由 publish 隐式触发）为草稿生成 `draft` release，计算 `seq`、`ruleset_version`、编译 JSON 与冲突摘要；同一版本内容不可变，重新生成必须使用新 `seq`；`seq` 分配、版本唯一约束与快照写入在同一事务内完成。
- **草稿与快照分离**：`rules` 的编辑不会修改已生成的 release；创建 release 后如需变更规则，必须重新 `release.create` 生成新 `seq`，旧 `draft` 仅可查看或丢弃。
- **TrafficLab 发布**：`release.publish` 且 `target: "trafficlab"`，要求无 blocking 冲突、已配置并启用 TrafficLab link，状态 `published_experiment`，可写入 `linked_experiment_id`。
- **生产审批**：
  - `require_two_person_approval = true`（默认）：`release.requestApproval` 进入 `pending_approval`；`release.approve` 只能由 `approver` / `tenant_admin` 执行，且 `approved_by != approval_requested_by`（否则 403 `self_approval_forbidden`）；批准后 `approval_status = approved`，再 `release.publish` 进入 `active`。
  - `require_two_person_approval = false`：`approver` / `tenant_admin` 可直接 `release.publish` 到生产（仍禁止 Agent Token 自批自发）。
  - 租户开启 `require_qj_gate_for_production` 时，`gate_verdict` 必须为 `pass`，否则 409 `gate_not_passed`。
- **生产晋升**：TrafficLab `experiment.concluded` 且 `decision: "rollout"` 时，`published_experiment → active`，并更新 `rule_sets.active_ruleset_version`，原 `active` 变为 `superseded`。
- **回滚**：`release.rollback` 由 `approver` / `tenant_admin` 执行，目标为同 Rule Set 的 `superseded` / 历史 `active` 版本；当前 `active` 变 `rolled_back`，目标版本重新置为 `active`，更新指针并写审计。内容不可变，仅状态与指针变化。
- **非法迁移**统一 409 `invalid_transition`；所有迁移写 `audit_logs`（actor、from、to、reason）。
- `published_experiment` 只能由 TrafficLab 结论或人工回滚离开；`draft` 不可直接 `active`（单步生产发布也需经过 publish 动作记录审批人）。

## Global Blocklist（Emergency Bypass）

- **维度**：`blocked_query`（`exact | contains`，默认 `contains`）、`blocked_item`、`blocked_shop`、`blocked_category`（ID 精确匹配）。
- **生命周期**：新增/移除都生成新的 `gb-v<seq>` release；历史 release 不可变。`rollback` 以历史快照内容生成**新** `gb-v<seq>`，不复活旧版本号。`publishEmergency` 支持一次提交多条变更并原子生成单个新版本（UI 的「紧急新增屏蔽」走此入口）。
- **权限与审计**：仅 `tenant_admin` / `safety_operator`；新增、移除、回滚都强制 `reason`（trim 后 ≥5 字符）；记录操作者、变更条目、版本与时间；审计不可删改。
- **生效路径**：提交即生效（跳过 TrafficLab 灰度、QueryJudge 门禁与生产审批），更新租户 `next_blocklist_seq` 与 `active_blocklist_version`，异步通知 SearchGateway：`POST <searchgateway.endpoint>/internal/cache/invalidate`，Header 使用 `x-searchlab-signature` + `x-searchlab-delivery-id`，超时 5000ms；失败不回滚本地事务，写审计并标记通知失败，Gateway 侧 `max-age=5` 兜底。
- **仲裁**：执行期全局黑名单永远先于 `pin` / `boost` / `fallback`；被 pin 商品命中黑名单时剔除并记录告警；发布前校验给出 `pin_globally_blocked` warning。
- **凭据隔离**：Delivery 输出不包含 `reason` / `actor_id` 等敏感审计字段。
- **Delivery 字段映射**：`blocked_query` → `blocked_queries[]`（对象 `{ entry_id, mode, pattern }`，保留 `match_mode`），`blocked_item` → `blocked_items[]`，`blocked_shop` → `blocked_shops[]`，`blocked_category` → `blocked_categories[]`；严格使用 `CONTRACTS.md` §3.5.B.5 的复数维度名，不新增同义概念。

## Delivery API

- 鉴权：Bearer Token 必须具备 `delivery:read` scope，租户隔离；缺失 401 `unauthorized`，scope 不足 403 `forbidden_scope`。
- 所有 Delivery 响应统一输出 `Vary: Authorization`（或由部署层使用等价租户感知缓存键），否则同名 `ruleset_version` / 固定 blocklist 路径在共享 CDN 上可能串租户。
- **Compiled Ruleset Envelope（与 `CONTRACTS.md` §3.5.B.5 逐字段一致）**：
  ```json
  {
    "schema_version": "2.0",
    "ruleset_id": "rs_main",
    "ruleset_slug": "main",
    "ruleset_version": "rp-main-v13",
    "status": "active",
    "compiled_at": "2026-12-13T06:00:00Z",
    "rules": [
      {
        "rule_id": "rul_01",
        "type": "rewrite",
        "match": { "mode": "exact", "pattern": "iphone16pro" },
        "priority": 100,
        "starts_at": null,
        "expires_at": null,
        "payload": { "target_query": "苹果16 pro" }
      }
    ]
  }
  ```
- `GET /v1/delivery/rulesets/:ruleset_version`
  - 返回该不可变版本的完整 Compiled Ruleset Envelope，`status` 为该 release 的当前状态（`published_experiment` 或 `active`）。
  - `ETag` 由 `ruleset_version + compiled_payload_sha256` 生成；支持 `If-None-Match` → 304。
  - `Cache-Control: private, max-age=31536000, immutable`；若使用共享缓存则必须为 `public, max-age=31536000, immutable` 且同时输出 `Vary: Authorization`。
  - 未找到 404 `release_not_found`；未发布版本 404。
- `GET /v1/delivery/rulesets/active?ruleset_id=rs_main`
  - 返回与版本接口一致的信封结构，`status: "active"`；无 active 返回 404 `no_active_release`。
  - 主参数 `ruleset_id`，同时兼容便捷别名 `?ruleset_slug=main`；二者同时提供以 `ruleset_id` 为准。
  - 短缓存 `Cache-Control: private, max-age=60`（共享缓存场景为 `public, max-age=60` + `Vary: Authorization`）+ ETag。
- `GET /v1/delivery/rulesets?status=published_experiment,active`
  - 只读列出可用规则版本，供 TrafficLab 变体表单自动补全；`delivery:read` 鉴权、租户隔离。
  - 返回 `{ "items": [{ "ruleset_id": "rs_main", "ruleset_slug": "main", "ruleset_version": "rp-main-v13", "status": "published_experiment", "created_at": "2026-12-13T06:00:00Z" }] }`；`status` 为逗号分隔白名单，缺省等同 `published_experiment,active`。
  - `Cache-Control: private, max-age=60`（或 `public, max-age=60` + `Vary: Authorization`）+ ETag。
- **Compiled Global Blocklist Envelope（与 `CONTRACTS.md` §3.5.B.5 逐字段一致）**：
  ```json
  {
    "schema_version": "2.0",
    "blocklist_version": "gb-v42",
    "compiled_at": "2026-12-13T06:00:00Z",
    "blocked_queries": [{ "entry_id": "gbe_01", "mode": "contains", "pattern": "违禁测试词" }],
    "blocked_items": ["sku_bad_1"],
    "blocked_categories": ["违禁类目"],
    "blocked_shops": ["shop_bad_1"]
  }
  ```
- `GET /v1/delivery/blocklist/active`
  - 返回上述 Compiled Global Blocklist Envelope；初始化无条目时返回 `gb-v0` 空集合，不返回 404。
  - `Cache-Control: private, max-age=5`（共享缓存场景为 `public, max-age=5` + `Vary: Authorization`）+ ETag；支持 RulePilot 主动失效缓存。
  - 不包含 `reason`、`actor_id` 等审计字段；维度名严格使用契约复数名 `blocked_items` / `blocked_categories` / `blocked_shops`。
- 所有交付读取不触发规则执行、不写业务审计（仅可选访问日志）。

## Cross-Project Integrations

### QueryJudge gate

- `release.submitGate` 调 `POST <queryjudge.endpoint>/v1/projects/:project_id/gates`，`project_id` 来自 `sister_links.config_json.gate_project_id`。
- 请求严格复用契约：`idempotency_key`（`<ruleset_version>-gate-<n>`，同一 release 稳定）、`source_ref: { system: "rulepilot", ruleset_id, ruleset_version, cluster_ids }`、`mode`（`fast_llm | hybrid_async`）、`baseline_round_id?`、`thresholds: { max_ndcg_drop, max_single_query_drop, max_zero_result_rate_increase, min_improved_target_queries_ratio }`、`callback_url`、`queries[]`。
- `queries[]` 由沙箱预览生成：`query`、`role`（按 QJ 契约，如 `target`）、`baseline_items[]`、`candidate_items[]`；`item_id` 映射为 QJ 的 `product_id`，保留 rank/title/category/price。
- 响应写入 `gate_run_id`；`llm_calibration_required` 等错误原样透出为 409；`gate_verdict` 初始未设置（NULL），回调后更新。
- `release.refreshGate` 调 QueryJudge `GET /v1/gates/:gate_run_id`，用于回调丢失时刷新 `gate_verdict` 与指标；`/gates` 页面手动刷新触发。
- 入站 `POST /v1/webhooks/queryjudge`：接受 `x-searchlab-signature`（兼容 `x-qj-signature`）、`x-searchlab-delivery-id`（兼容 `x-qj-delivery-id`），事件 `gate.completed`；验签、幂等、按 `gate_run_id` 更新 release 的 `gate_verdict` / `metrics` 摘要；重复投递 200 无副作用。

### TrafficLab conclusion

- 入站 `POST /v1/webhooks/trafficlab`：`x-trafficlab-event`、`x-trafficlab-delivery-id`、`x-trafficlab-signature`；也接受标准 `x-searchlab-*` 头。
- Payload 字段严格按契约：`experiment_id`、`decision`、`variant_key`、`ruleset_version`、`config_version`、`human_confirmed`、`concluded_at`。
- `rollout`：`published_experiment → active`；`human_confirmed !== true` 时忽略并审计，返回 200；`decision` 非 `rollout | rollback` 时默认忽略并审计；即使 link 配置 `all_decisions: true`，也只记录事件/审计，绝不改变发布状态。
- `rollback`：`published_experiment` / `active → rolled_back`；若回滚的是当前 active，则自动回退到上一稳定 `active`（无则置空指针并告警）。
- 未知 `ruleset_version`：记录 delivery 为 `ignored`、返回 200 `{ ignored: true }` 并写审计告警，避免无效重试风暴。

### CaseLoop

- 拉取：`caseloop.listClusters` / `caseloop.getCluster` 代理 `GET /v1/clusters` 与 `/v1/clusters/:cluster_id`，默认 `status=open,attributed&sort=affected_pv_desc&limit=20` 并允许覆盖，透传分页/排序；未配置 link 返回 409 `integration_not_configured`，UI 隐藏入口。
- 回写：发布到 `trafficlab` / `production` 或回滚时，向 `POST <caseloop.endpoint>/v1/webhooks/rulepilot` 发送 `ruleset.published` / `ruleset.rolled_back`，携带 `ruleset_id`、`ruleset_version`、`target`、`cluster_ids`、`case_ids`、`published_at`；HMAC 标准头 + delivery id；best-effort，不阻塞本地事务。
- CaseLoop 侧由此维护 `linked_ruleset_version` / `linked_experiment_id`；RulePilot 不写对方数据库。

### SearchGateway

- 交付规则与黑名单；黑名单发布主动失效缓存。
- 沙箱与线上共用执行内核和黄金向量；`simulated_mode: "connector_query"` 表示重跑了改写后的查询，`"local_rerank"` 表示仅对已取回的候选本地应用规则。

## Action & Integration Surface

- **Action 目录**（REST 与 CLI/MCP 共用）：
  - `connector.create | list | get | update | delete | test`
  - `link.create | list | get | update | delete | test`
  - `ruleset.create | list | get | update | validate`、`rule.create | update | list | delete | batchEnable | batchDisable`
  - `workbench.searchPreview | itemSearch`
  - `blocklist.list | add | remove | publishEmergency | rollback | versions`
  - `release.create | submitGate | refreshGate | requestApproval | approve | reject | publish | rollback | list | get`
  - `caseloop.listClusters | getCluster`
- **HTTP 端点**：`/api/auth/*`、`/v1/delivery/rulesets/:ruleset_version`、`/v1/delivery/rulesets/active`、`/v1/delivery/blocklist/active`、`/v1/webhooks/trafficlab`、`/v1/webhooks/queryjudge`；出站 `POST /internal/cache/invalidate`、`POST /v1/webhooks/rulepilot`、`POST /v1/projects/:project_id/gates`。
- **CLI `rp`**：规则草稿与校验、沙箱模拟、门禁提交、TrafficLab 发布、生产审批申请、回滚、黑名单紧急操作；所有命令复用 Action 目录。
- **MCP `rulepilot-mcp`**：`rulepilot_list_clusters`、`rulepilot_draft_rule`、`rulepilot_validate_conflicts`、`rulepilot_simulate`、`rulepilot_submit_qj_gate`、`rulepilot_publish_experiment`、`rulepilot_request_production_approval`、`rulepilot_rollback`；stdio 与 HTTP 两种传输。

## Auth, RBAC & Secrets

| 能力 | tenant_admin | approver | safety_operator | operator | viewer |
| :--- | :-: | :-: | :-: | :-: | :-: |
| 查看规则/发布/门禁 | ✓ | ✓ | ✓ | ✓ | ✓ |
| 草稿与编辑规则 | ✓ | ✓ |  | ✓ |  |
| 提交沙箱/门禁 | ✓ | ✓ |  | ✓ |  |
| 发布 TrafficLab | ✓ | ✓ |  | ✓ |  |
| 审批/发布生产、回滚规则版本 | ✓ | ✓ |  |  |  |
| 全局黑名单增删/回滚 | ✓ |  | ✓ |  |  |
| Connector / Link / Token 管理 | ✓ |  |  |  |  |
| 审计日志 | ✓ | ✓ | ✓ |  |  |

- 密码使用强哈希；会话 Cookie `HttpOnly` + `SameSite=Lax`；写操作校验 CSRF 或同源。
- API Token 只存哈希，明文仅创建时返回一次；Scopes：`delivery:read`、`rules:write`、`mcp:agent`。`mcp:agent` 可草稿/校验/模拟/提交门禁/发 TrafficLab/申请生产审批，**不可**批准、直发生产或回滚生产版本。
- Connector 凭据与 Link Token/Secret 使用 AES-256-GCM 加密（密钥来自 `RULEPILOT_ENCRYPTION_KEY` 环境变量，32 字节），读取 API 只返回 `has_credentials` / `has_token` 布尔与掩码提示。
- 所有写操作与状态迁移写审计；审计查询仅 `tenant_admin` / `approver` / `safety_operator`。

## Web UI Architecture

- Vue 3 + Pinia + Vue Router + Vue I18n；所有请求经 `api-client`；路由守卫按角色与登录态控制。
- 页面：`/workbench`、`/rulesets`、`/rulesets/:id`、`/blocklist`、`/gates`、`/approvals`、`/releases`、`/admin/connectors`、`/admin/integrations`、`/admin/tokens`、`/admin/audit`（9 个页面组；`/rulesets/:id` 为详情子路由，`/admin/tokens` 与 `/admin/audit` 同属第 9 个管理页）。
- `/workbench` 状态：选中 Rule Set（草稿）→ 选中 Connector → 输入 Query / 导入簇代表词 → `workbench.searchPreview` 返回基线 + 应用草稿后的结果。左栏规则抽屉、中栏商品卡片流（悬停按钮：置顶到第 N 位、加权、降权、本词屏蔽、加入全局黑名单）、右栏 Diff（新上榜、上升、下降、被屏蔽、新增/移除、`simulated_mode`、冲突徽标）。
- 商品选择器调用 `workbench.itemSearch`，支持关键字与 `item_id` 检索，返回缩略图/标题/类目/品牌/价格，杜绝手抄 ID。
- 降级：无 CaseLoop 隐藏簇导入；无 QueryJudge 隐藏门禁入口且不展示必需开关；无 TrafficLab 隐藏发布实验入口；无 SearchGateway 展示「缓存主动失效不可用，Gateway 将在 5 秒内拉取」。
- 通用状态：加载骨架、空状态、错误重试、403 只读提示、离线/未连接徽标；危险操作二次确认；黑名单弹窗必填原因并展示生效版本。

## Standalone Degradation Matrix

| 缺失组件 | 行为 |
| :--- | :--- |
| CaseLoop | 隐藏簇导入与回写；规则仍可手动填写 `source_cluster_id` / `source_case_id` 作为不透明来源标识。 |
| QueryJudge | 隐藏门禁页与「必须通过门禁」开关；生产发布走人工审批。 |
| TrafficLab | 隐藏灰度发布/实验绑定；生产审批发布仍可用；回滚走人工。 |
| SearchGateway | 黑名单仍即时生效；仅缺少主动缓存失效，依赖 5 秒 TTL。 |
| 全部姐妹系统 | `/workbench`、`/rulesets`、`/blocklist`、`/approvals`、`/releases` 与 Delivery API 全可用（Demo Connector 提供基线数据）。 |

## Testing Strategy

- **TDD**：每个 Batch 先写契约/单元测试（Red），确认失败原因，再最小实现（Green），最后重构。
- **黄金向量**：`packages/core/test/fixtures/runtime-golden-vectors.json` 覆盖 7 原语、执行顺序、黑名单覆盖 pin、fallback、稳定排序、浮点精度；与 SearchGateway 共享/镜像同一份向量。
- **契约测试**：状态机迁移矩阵、审批双人/自批拒绝、HMAC 验签与幂等、ETag/304、缓存头、Scope/租户隔离、AES-GCM 加解密与脱敏。
- **沙箱一致性**：同一输入在 `core` 引擎与（Wave 2）`@searchlab/runtime` 上输出逐字段一致。
- **UI 测试**：Vue Test Utils 覆盖 workbench 三栏、悬停干预、选择器、Diff 徽标、角色禁用与未连接降级。
- **验收命令**：`pnpm -r test`、`pnpm -r typecheck`、`pnpm build:web`、`pnpm check:client-boundary`、`openspec validate rulepilot-mvp --strict`。

## Contract Alignment

| 契约段落 | 落地位置 |
| :--- | :--- |
| §1 标识字典 | `Identifier Contract`；统一字符串 `ruleset_version` / `blocklist_version`，`query_hash` 纯函数与黄金向量。 |
| §2 安全与 Webhook | HMAC-SHA256、`x-*-delivery-id` 幂等、7 天保留、5000ms best-effort、AES-256-GCM 与脱敏输出。 |
| §3.3 CaseLoop | `caseloop.listClusters` / `getCluster`、`POST /v1/webhooks/rulepilot` 出站、`source_cluster_id` / `source_case_id` 来源。 |
| §3.4 QueryJudge | `POST /v1/projects/:project_id/gates`、`fast_llm` / `hybrid_async`、`gate.completed` 回调、`gate_run_id` / `gate_verdict`。 |
| §3.5.A Adapter | `SearchRequest` / `SearchResponse` 归一化与 `rest_json` / `elasticsearch` / `opensearch` / `demo` 适配器。 |
| §3.5.B Delivery | 三个 ruleset/blocklist Delivery 端点（含 `rulesets?status=` 列表）、精确 Compiled Envelope（`schema_version` / `status` / `blocked_queries[]` / `blocked_items` 等）、ETag/304、`Vary: Authorization`、7 原语执行顺序、全局黑名单最高优先级、over-fetch、pin/fallback 语义。 |
| §3.6 TrafficLab | `/v1/webhooks/trafficlab` 验签幂等、`rollout` 晋升、`rollback` 回退、`all_decisions` 兼容。 |

## Risks / Trade-offs

- **沙箱与线上漂移**：以共享内核 + 黄金向量 + 固定浮点精度缓解；连接器差异通过 `simulated_mode` 显式标注。
- **ReDoS**：正则长度/结构限制 + 运行期二次检查；仍无法完全等价 RE2，Worker 环境需保守。
- **黑名单误杀**：强制原因、双角色限制、不可变版本与一键回滚降低风险；`contains` 默认可能误伤，UI 提示优先精确词。
- **缓存失效失败**：5 秒短 TTL 兜底，审计可见；不因通知失败回滚黑名单事务。
- **审批绕过**：Agent Token 与生产发布路径分离，服务端强制角色校验，不依赖前端隐藏。
- **Webhook 重放/丢失**：幂等表 + 7 天保留 + 审计 + 可选退避重试；未知版本按 ignored 处理。
- **契约字段漂移**：以 `CONTRACTS.md` 为准，版本字段只允许字符串；authoring → compiled 的映射集中在编译层，禁止散落。
- **交付缓存串租户**：契约要求 versioned ruleset 使用 `public, immutable` 缓存，而版本号仅保证租户内唯一；必须输出 `Vary: Authorization` 或使用租户感知缓存键，否则共享 CDN 可能跨租户命中。
- **编译信封字段定版**：`CONTRACTS.md` v2.0.1 §3.5.B.5 已冻结 Compiled Ruleset / Global Blocklist Envelope；实现与文档必须逐字段对齐 `schema_version`、`status`、`blocked_queries[]` 与 `blocked_*` 复数维度名，禁止另造同义字段。
- **UI 复杂度**：9 页面一次性落地风险高，Batch 4 按页面拆分并以组件测试和构建验证兜底。

## Migration / Rollout

1. Batch 1：文档升级 + Monorepo/Auth/Connectors，建立测试与边界检查基线。
2. Batch 2：规则引擎/冲突/黑名单/沙箱，先锁定黄金向量，再开放 UI 预览。
3. Batch 3：发布状态机/门禁/Delivery/Webhook/CLI/MCP，完成跨项目联调。
4. Batch 4：9 页面 UI，全量验证并更新 `AGENTS.md`。
- Batch 1 已修改 `openspec/changes/rulepilot-mvp/`、新增 `packages/` 源码与 `scripts/` 检查，并同步 `AGENTS.md`；`openspec/specs/` 基线保持为空。Batch 2–4 继续按任务清单推进。
