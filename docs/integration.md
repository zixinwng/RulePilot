# 接入与集成指南

本文覆盖 RulePilot 的 HTTP API 约定、认证与 Scope、Action 目录、Delivery API、Webhook、搜索连接器、AI 配置、`rp` CLI、`rulepilot-mcp` 与 `@rulepilot/api-client`。部署与运行见 [部署与运行指南](quickstart.md)，实现细节见 [架构与实现说明](architecture.md)。

## API 约定

### 响应信封

业务 JSON API 使用统一信封：

```json
{ "data": { "...": "..." } }
```

错误响应：

```json
{
  "error": {
    "code": "conflict_blocking",
    "message": "Rule set has blocking conflicts",
    "details": { "blocking": [] }
  }
}
```

Delivery API 直接返回编译信封（不再包一层 `data`），Webhook 也使用各自约定的响应体。

### 端点

| 端点 | 说明 |
| --- | --- |
| `GET /api/health` | 健康检查，返回 `{ "data": { "status": "ok" } }` |
| `POST /api/auth/setup` | 初始化空间与首个 `tenant_admin`，返回会话 Cookie |
| `POST /api/auth/register` | 向已有空间注册，默认角色 `viewer` |
| `POST /api/auth/login` | 登录并设置 `rp_session` Cookie（`HttpOnly`、`SameSite=Lax`） |
| `POST /api/auth/logout` / `GET /api/auth/me` | 退出 / 当前身份 |
| `GET /api/demo/status` / `POST /api/demo/session` | 演示可用性与一键角色会话（仅 demo 模式） |
| `POST /api/actions/:name` | Action 注册表统一入口，JSON body，成功返回 `{ data }` |
| `GET /v1/delivery/*` | Delivery API，需要 `delivery:read` API Token |
| `POST /v1/webhooks/*` | 入站 Webhook（QueryJudge / TrafficLab / CaseLoop） |

### 认证方式

- **浏览器会话**：登录后写入 `rp_session` Cookie；Web 运营台全部通过 `@rulepilot/api-client` 调用。
- **API Token**：请求头 `Authorization: Bearer <token>`；Token 由 `token.create` 创建，明文只在创建响应返回一次，库中只保存 SHA-256 哈希。
- **作用域**：`delivery:read`、`rules:write`、`mcp:agent`。Token 调用 Action 时必须具备该 Action 声明的 Scope；`requiresHuman` 的 Action 会以 `403 production_publish_requires_human` 拒绝 Token。

### 角色矩阵

五种角色：`tenant_admin`（空间管理员）、`approver`（审批人）、`safety_operator`（安全运营）、`operator`（运营人员）、`viewer`（只读访客）。

| 能力 | tenant_admin | approver | safety_operator | operator | viewer |
| --- | :-: | :-: | :-: | :-: | :-: |
| 查看规则 / 发布 / 门禁 / 设置 | ✓ | ✓ | ✓ | ✓ | ✓ |
| 规则草稿、编辑、校验、提交门禁 | ✓ | ✓ |  | ✓ |  |
| 沙箱预览与商品检索 | ✓ | ✓ | ✓ | ✓ |  |
| 提交发布 / 申请审批 | ✓ | ✓ |  | ✓ |  |
| 审批、拒绝、发布生产、回滚规则版本 | ✓ | ✓ |  |  |  |
| 全局黑名单增删、紧急发布、恢复版本 | ✓ |  | ✓ |  |  |
| 查看连接器与外部系统集成列表 | ✓ | ✓ | ✓ | ✓ | ✓ |
| 管理连接器、外部系统集成、API Token | ✓ |  |  |  |  |
| 修改租户门禁/双人审批设置 | ✓ |  |  |  |  |
| 查看审计日志 | ✓ | ✓ | ✓ |  |  |

补充约束：

- `blocklist.*` 不声明 Token Scope，只允许人类会话调用。
- 生产发布：`release.publish` 对 Token 强制拒绝（`production_publish_requires_human`）；角色仅 `approver` / `tenant_admin`。
- 默认 `require_two_person_approval=true`：必须 `release.requestApproval` → 另一审批人 `release.approve` → `release.publish`；`approval_requested_by === actor.id` 时返回 `403 self_approval_forbidden`。
- 可用 `tenant.getSettings` / `tenant.updateSettings` 查看或修改 `require_qj_gate_for_production` 与 `require_two_person_approval`（后者仅管理员且 `requiresHuman`）。
- 演示租户额外执行只读守卫，拦截配置类写操作、黑名单写操作与生产发布（`demo_read_only`）。

### 错误码

完整清单见 `packages/core/src/client.ts` 的 `ERROR_CODES`。常见错误码：

| 错误码 | 典型 HTTP | 说明 |
| --- | --- | --- |
| `unauthorized` / `forbidden` / `forbidden_scope` | 401 / 403 | 未登录、角色不足、Token Scope 不足 |
| `invalid_params` / `not_found` / `conflict` | 400 / 404 / 409 | 参数、资源不存在、唯一冲突 |
| `conflict_blocking` | 422 | 存在阻塞性规则冲突或非法正则 |
| `integration_not_configured` | 409 | 需要的连接器或外部系统尚未配置 |
| `duplicate_ruleset_version` / `duplicate_ruleset_slug` | 409 | 版本或标识重复 |
| `invalid_transition` | 409 | 当前发布状态不允许该操作 |
| `approval_required` / `self_approval_forbidden` | 403 | 缺少已批准记录 / 审批人与申请人相同 |
| `gate_not_passed` / `gate_not_submitted` | 409 | 生产门禁未通过 / 未提交门禁 |
| `llm_calibration_required` | 409 | QueryJudge 要求先完成 LLM 校准（透传上游错误） |
| `ai_not_configured` / `ai_timeout` / `ai_invalid_response` / `ai_invalid_rule` | 409 / 502 / 422 | AI 能力与生成错误 |
| `low_confidence_confirmation_required` | 409 | 低置信度建议缺少显式确认 |
| `invalid_signature` | 401 | Webhook HMAC 验签失败 |
| `no_active_release` / `release_not_found` / `no_rollback_target` | 404 | 交付或回滚目标不存在 |
| `local_transition_failed` | 502 | 外部实验已创建但本地状态更新失败 |
| `demo_read_only` | 403 | 演示空间禁止该写操作 |
| `upstream_error` / `internal_error` | 502 / 500 | 上游或服务端异常 |

## Action 目录

所有 Action 通过 `POST /api/actions/:name` 调用，与 Web 运营台、`rp` CLI、`rulepilot-mcp` 共用。Action 类型定义见 `@rulepilot/api-client`。

### 连接器与外部系统

- `connector.create` / `list` / `get` / `update` / `delete` / `test`
- `link.create` / `list` / `get` / `update` / `delete` / `test`
- `link.testCacheInvalidation`：向启用的 SearchGateway 发送 `blocklist.updated` 缓存失效请求并返回状态、耗时与 delivery id（管理员的 `requiresHuman` 操作）
- `token.create` / `list` / `revoke`
- `audit.list`

### 规则与规则集

- `ruleset.create` / `list` / `get` / `update` / `validate` / `compile`
- `rule.create` / `update` / `list` / `delete` / `batchEnable` / `batchDisable`

规则集标识 `slug` 在租户内唯一；发布版本统一为 `rp-<slug>-v<seq>`，Blocklist 版本统一为 `gb-v<seq>`。规则支持 `exact | contains | regex | any` 匹配、`priority`、`starts_at` / `expires_at` 生效窗口与 `source_cluster_id` / `source_case_id` 来源追溯。

### 沙箱与 AI

- `workbench.searchPreview`：单查询改前/改后预览（`top_k` 1..100，默认 20）
- `workbench.batchPreview`：1..20 个查询批量回放（`top_k` 1..100，默认 20）；返回 `summary`（改善/回归/无变化/零结果查询数与平均耗时）、逐查询 `items`、`failures` 与冲突摘要
- `workbench.itemSearch`：按关键词或 `item_id` 检索商品（`limit` 1..50，默认 20）
- `ai.suggestRules`：输入 `cluster_id` 或 `query`（二选一），可带 `case_ids`（最多 20）、`ruleset_id`、`connector_id`、`ai_provider`
- `ai.acceptSuggestion`：选择 `rule_indexes` 写入草稿；含低置信度规则时必须传 `confirm_low_confidence: true`

AI 输出只允许 7 种原语，与人工规则共用 Zod schema、ReDoS 检查与冲突检测。默认 `confidence < 0.6` 标记 `needs_review`；采纳时在同一租户内校验冲突，重复采纳返回已有结果（`duplicate: true`）。

### 自动编排

- `autopilot.start` / `continue` / `refreshGate` / `retry` / `cancel` / `get` / `list`

状态覆盖 `queued → generating → validating → previewing → awaiting_adoption → version_created → submitting_gate → waiting_gate → creating_experiment → experiment_created → completed`，失败状态包括 `generation_failed`、`validation_failed`、`preview_failed`、`version_failed`、`gate_failed`、`experiment_failed`、`cancelled`。每步记录耗时、尝试次数、错误与 `output_ref`；`retry` 从失败步骤恢复，`cancel` 不可用于已完成/已取消运行。

### 黑名单

- `blocklist.list` / `add` / `remove` / `publishEmergency` / `rollback` / `versions`

维度为 `blocked_query`、`blocked_item`、`blocked_shop`、`blocked_category`；仅查询词支持 `contains`（默认）或 `exact`，其余维度固定精确匹配。新增、移除、恢复都必须提供 `reason`（5–500 字符）；每次变更生成新的不可变 `gb-v<seq>`，`rollback` 基于历史快照生成新版本而非复活旧版本号。`publishEmergency` 一次最多 100 条增删变更，原子生成单个版本，成功后 best-effort 通知 SearchGateway 失效缓存（5 秒超时；失败写审计但不回滚本地事务）。

### 发布、门禁与审批

- `release.create` / `list` / `get` / `publish` / `requestApproval` / `approve` / `reject` / `rollback`
- `release.submitGate` / `release.refreshGate`

发布状态机：

```text
draft ──requestApproval──▶ pending_approval ──approve──▶ (publish) active
  │                              │ reject
  │                              ▼
  │                            draft
  ├──publish(target=trafficlab)──▶ published_experiment ──rollout──▶ active
  │                                      │ rollback
  │                                      ▼
  │                                 rolled_back ◀── manual rollback / trafficlab rollback
  └──publish(target=production, 需满足审批与门禁设置)──▶ active
active ──new active──▶ superseded ──rollback──▶ active（重新生效）
```

- `release.create` 冻结当前草稿为不可变快照 `rp-<slug>-v<seq>`；也可显式传入符合格式的 `ruleset_version` 但不得重复。
- `release.submitGate` 支持 `fast_llm` / `hybrid_async`；默认阈值 `max_ndcg_drop=0.01`、`max_single_query_drop=0.15`、`max_zero_result_rate_increase=0.005`、`min_improved_target_queries_ratio=0.5`；`queries` 1..500 条，缺省时从发布 `preview_snapshot.queries` 读取。
- `release.requestApproval` 可由运营/审批人/管理员提交；`release.approve` / `reject` / `rollback` 需要 `approver` 或 `tenant_admin` 且不能是 Token；`publish` 到生产默认检查已批准与门禁（若租户开启强制门禁）。
- 发布到实验会真实调用 TrafficLab，见下文。

### CaseLoop 与租户设置

- `caseloop.listClusters` / `getCluster`
- `tenant.getSettings` / `updateSettings`

## Delivery API

供 SearchGateway 消费，所有请求需要 `Authorization: Bearer <token>` 且 Token 含 `delivery:read`。响应带 `ETag` 与 `Vary: Authorization`，支持 `If-None-Match` → `304`。

### `GET /v1/delivery/rulesets/:ruleset_version`

返回指定不可变版本的编译信封（仅 `active` 或 `published_experiment` 可读，其余 404 `release_not_found`）：

```json
{
  "schema_version": "2.0",
  "ruleset_id": "rs_main",
  "ruleset_slug": "main",
  "ruleset_version": "rp-main-v13",
  "status": "active",
  "compiled_at": "2026-12-13T06:00:00.000Z",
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

- `Cache-Control: private, max-age=31536000, immutable`（共享缓存需改用 `public` 并保留 `Vary: Authorization`）。

### `GET /v1/delivery/rulesets/active`

- 查询参数 `ruleset_id`（主）或 `ruleset_slug`（兼容别名）；二者同时提供时以 `ruleset_id` 为准。
- 返回当前 `active` 版本；无生效版本返回 `404 no_active_release`。
- `Cache-Control: private, max-age=60`。

### `GET /v1/delivery/rulesets?status=published_experiment,active`

列出可交付版本（默认 `published_experiment,active`，仅允许这两个值）：

```json
{
  "items": [
    {
      "ruleset_id": "rs_main",
      "ruleset_slug": "main",
      "ruleset_version": "rp-main-v13",
      "status": "published_experiment",
      "created_at": "2026-12-13T06:00:00.000Z"
    }
  ]
}
```

- `Cache-Control: private, max-age=60`。

### `GET /v1/delivery/blocklist/active`

返回生效的全局黑名单编译信封；无黑名单历史时返回 `gb-v0` 空集合：

```json
{
  "schema_version": "2.0",
  "blocklist_version": "gb-v42",
  "compiled_at": "2026-12-13T06:00:00.000Z",
  "blocked_queries": [{ "entry_id": "gbe_01", "mode": "contains", "pattern": "违禁测试词" }],
  "blocked_items": ["sku_bad_1"],
  "blocked_categories": ["违禁类目"],
  "blocked_shops": ["shop_bad_1"]
}
```

- 不包含 `reason`、`actor_id` 等审计字段。
- `Cache-Control: private, max-age=5`；SearchGateway 也可被主动通知失效缓存。

## Webhook

### 签名与幂等约定

- 签名算法：`sha256=<hex(HMAC_SHA256(secret, rawBody))>`，常量时间比较。
- 出站头：`x-searchlab-signature`、`x-searchlab-delivery-id`、`x-searchlab-event`；超时 5000ms，失败记录 `webhook_deliveries` 并由调用方审计，不回滚本地事务。
- 入站按 `(tenant_id, source, delivery_id)` 去重，重复投递返回 200 `{ duplicate: true }` 或 `{ ignored: true }`；`webhook_deliveries` 记录方向、事件、payload SHA-256、状态与错误，常量 `WEBHOOK_DELIVERY_RETENTION_DAYS = 7`（当前未实现自动清理任务）。
- 入站验签不会直接信任 body 中的租户信息，而是遍历启用的对应类型 Link 的加密 secret 定位租户。

### QueryJudge 质量门禁

**出站提交**（`release.submitGate`）：

- `POST <queryjudge.endpoint>/v1/projects/<config.gate_project_id>/gates`
- 请求头 `Authorization: Bearer <link token>`、`content-type: application/json`
- 请求体字段：`idempotency_key`（默认 `<ruleset_version>-gate-<attempts>`）、`source_ref: { system: "rulepilot", ruleset_id, ruleset_version, cluster_ids? }`、`mode`、`baseline_round_id?`、`thresholds`、`callback_url`（默认 `<RULEPILOT_PUBLIC_BASE_URL>/v1/webhooks/queryjudge`）、`queries[]`（含 `query`、`role`、`baseline_items`、`candidate_items`，其中 `item_id` 映射为 `product_id`）
- 响应 `gate_run_id` 写入发布记录；`llm_calibration_required` 透传为 409
- 回调丢失时可用 `release.refreshGate` 调 `GET <queryjudge.endpoint>/v1/gates/<gate_run_id>`

**入站回调** `POST /v1/webhooks/queryjudge`：

- 事件：`gate.completed`
- 头：`x-searchlab-signature`（兼容 `x-qj-signature`）、`x-searchlab-delivery-id`（兼容 `x-qj-delivery-id`）、`x-searchlab-event`（兼容 `x-qj-event`）或 body.event
- 关键字段：`gate_run_id`、`verdict`（`pass | fail | inconclusive | null`）、`round_id`、`status`、`mode`、`metrics`、`failed_checks`、`regressed_queries`、`source_ref`、`completed_at`
- 按 `gate_run_id` 更新发布的门禁结论与结果；若对应自动编排处于等待门禁状态会自动续跑

### TrafficLab 灰度实验

**出站创建**（`release.publish` 且 `target=trafficlab`，或自动编排实验步骤）：

- `POST <trafficlab.endpoint>/v1/experiments`
- 请求头：`Authorization: Bearer <link token>`、`Idempotency-Key: <ruleset_version>-<runId>`，`runId` 在人工发布时为 `publish-<version>`，自动编排时来自运行记录
- 请求体：`name`、`ruleset_id`、`ruleset_version`、`variants: [{ variant_key: "treatment_a", traffic_percentage: 10, ruleset_version }]`、`metrics: ["ndcg@10", "zero_result_rate"]`、`source_ref`
- 5xx 自动重试一次；必须返回 `experiment_id`（顶层或 `data.experiment_id`），否则失败且不写入伪造的实验编号；超时 10s
- 成功后写入 `linked_experiment_id` 并通知 CaseLoop `ruleset.published`；本地状态更新失败返回 `local_transition_failed` 并附 `experiment_id`

**入站结论** `POST /v1/webhooks/trafficlab`：

- 事件：`experiment.concluded`
- 头：`x-trafficlab-signature` / `x-searchlab-signature`、`x-trafficlab-delivery-id` / `x-searchlab-delivery-id`、`x-trafficlab-event` / `x-searchlab-event`（或 body.event）
- 关键字段：`experiment_id`、`decision`、`ruleset_version`、`human_confirmed`、`variant_key`、`config_version`、`concluded_at`
- 只有 `human_confirmed === true` 且 `decision` 为 `rollout | rollback` 才改变状态；其他值返回 200 并记审计
- `rollout`：仅 `published_experiment` 可晋升为 `active`，原生效版本改为 `superseded`，通知 CaseLoop `ruleset.published`
- `rollback`：`published_experiment` / `active` 变为 `rolled_back`；若回滚的是当前 `active`，自动恢复上一稳定版本为 `active`（无则置空并留审计），通知 CaseLoop `ruleset.rolled_back`
- 未知 `ruleset_version` 返回 200 `{ ignored: true }` 并写审计，避免无效重试风暴；`config.all_decisions` 只影响审计记录，不会放宽状态变更。

### CaseLoop

**拉取问题簇**：

- `caseloop.listClusters` → `GET <caseloop.endpoint>/v1/clusters?status=open,attributed&sort=affected_pv_desc&limit=20&offset=0`（`limit` 1..100，`offset >= 0`，参数可覆盖）
- `caseloop.getCluster` → `GET <caseloop.endpoint>/v1/clusters/<cluster_id>`
- 请求头 `Authorization: Bearer <link token>`（如有）；超时 5s；未配置 Link 返回 `409 integration_not_configured`

**发布/回滚回写**（best-effort）：

- `POST <caseloop.endpoint>/v1/webhooks/rulepilot`
- 事件：`ruleset.published`、`ruleset.rolled_back`
- 头：`x-searchlab-signature`、`x-searchlab-delivery-id`、`x-searchlab-event`
- body：`event`、`ruleset_id`、`ruleset_version`、`target`、`cluster_ids`、`case_ids`、`published_at`（来源规则上的 `source_cluster_id` / `source_case_id`）

**入站移交** `POST /v1/webhooks/caseloop`：

- 事件：`cluster.handoff`
- 头：`x-caseloop-signature` / `x-searchlab-signature`、`x-caseloop-delivery-id` / `x-searchlab-delivery-id`、`x-caseloop-event` / `x-searchlab-event`（或 body.event）
- body 关键字段：`cluster_id`、`title`、`root_cause_category`、`root_cause_summary`、`recommendation`、`affected_pv`、`case_count`、`representative_queries[]`（最多 100 条，含 `case_id`、`query`、`query_hash`、`affected_pv`、`symptom_tags`）、`triggered_by`、`triggered_at`
- 收到后使用 `cluster_id` 作为上下文生成 AI 建议（最多取前 20 个 `case_id`）；Link 配置 `default_ruleset_id` 可指定默认目标规则集；AI 未配置或失败时创建待处理的建议任务并返回 warning
- 响应：`{ ok: true, cluster_id, draft_task_id, redirect_url, warning? }`

### SearchGateway 缓存失效

- 黑名单变更或 `link.testCacheInvalidation` 会向 `<searchgateway.endpoint>/internal/cache/invalidate` 发送 `POST`：
  - body：`{ "event": "blocklist.updated", "blocklist_version": "gb-v42", "published_at": "..." }`
  - 头：`content-type: application/json`、`x-searchlab-signature`、`x-searchlab-delivery-id`
- 超时 5000ms；失败不阻止本地黑名单生效，依赖 Delivery 端 `max-age=5` 兜底。

## 搜索连接器

在「搜索连接器」或 `connector.*` Action 配置，凭据加密保存且接口只返回 `has_credentials`。

| 类型 | 说明 | 关键配置 |
| --- | --- | --- |
| `demo` | 内置商品目录，免接口地址与凭据，适合本地与演示 | 无 |
| `rest_json` | 通用 HTTP JSON 搜索接口 | `endpoint`；`config.method`（默认 `POST`；`GET` 时拼接 `q` / `top_k` / `offset`）；`config.headers`；`config.timeout_ms`（默认 5000）；`config.response_path`；`config.items_path`；`config.fields` 字段映射；凭据 `token` / `bearer_token`（Bearer）或 `api_key`（`x-api-key`） |
| `elasticsearch` / `opensearch` | 调用 `<endpoint>/<index>/_search`，使用 `multi_match` 查询 | `config.index`（默认 `products`）；`config.fields`（默认 `["title^3","category","brand"]`）；`config.timeout_ms`（默认 5000）；凭据同上 |

`config.fields` 可映射：`item_id`、`title`、`score`、`rank`、`category`、`brand`、`shop_id`、`price`、`image_url`、`attributes`（默认值均为同名字段）。Elasticsearch/OpenSearch 响应读取 `hits.hits[]._source` 与 `_score`；`connector.test` 发送一次测试查询并返回样例。

## AI 提供方与输出约束

- **Workers AI**：使用 `env.AI` 绑定，默认模型 `@cf/meta/llama-3.1-8b-instruct`。
- **OpenAI 兼容**：`RULEPILOT_AI_BASE_URL` + `RULEPILOT_AI_API_KEY`（调用 `/chat/completions`），默认模型 `gpt-4o-mini`；Node 宿主只用此方式。
- 选择顺序：请求 `ai_provider` → 租户设置（若已配置）→ `RULEPILOT_AI_PROVIDER` → Worker `AI` 绑定 → OpenAI 兼容配置。
- 统一超时 20s、最多重试 1 次（仅网络/5xx）；输出必须是包含 `rules` 数组的 JSON，经 Zod 校验与安全过滤；只允许 7 原语。
- 置信度阈值默认 0.6（`reviewThreshold` 可配置 0..1）；低于阈值标记 `needs_review`，采纳必须 `confirm_low_confidence: true`。
- 审计只记录提供方、模型、耗时、token 用量与规则数量，不记录 API Key 与完整提示词。

## CLI（`rp`）

位置：`packages/cli`（`@rulepilot/cli`，MIT）。通过 `RULEPILOT_BASE_URL`（默认 `http://localhost:8787`）与 `RULEPILOT_TOKEN` 调用 Action API。

```bash
rp rule draft --ruleset <id> --type synonym --match-mode exact --pattern iphone16pro --payload '{"direction":"two_way","terms":["iphone16pro","苹果16 pro"]}'
rp validate --ruleset <id>
rp simulate --ruleset <id> --query iphone16pro --connector <connector_id> --top-k 20
rp gate submit --version rp-main-v1 --mode fast_llm --queries '[{"query":"iphone16pro","role":"target"}]'
rp release create --ruleset <id> --target trafficlab
rp publish experiment --version rp-main-v1
rp approval request --version rp-main-v1 --note "ready for production"
rp rollback --ruleset <id> --to rp-main-v1 --reason "regression found"
rp blocklist add --dimension blocked_query --value "违禁词" --reason "合规要求" --match-mode exact
rp blocklist emergency --reason "紧急风险" --changes '[{"action":"add","dimension":"blocked_item","value":"sku_bad_1"}]'
rp whoami
rp health
```

完整参数以 `rp --help` 为准；错误以 `code: message` 输出并以非零退出码退出。

## MCP（`rulepilot-mcp`）

位置：`packages/mcp`（`@rulepilot/mcp`，MIT）。支持 stdio（默认，换行分隔 JSON-RPC 2.0）与 HTTP（`MCP_TRANSPORT=http`，POST `<MCP_PORT>/mcp`，默认 8790）。工具调用经 `@rulepilot/api-client` 走 Action API，因此角色、租户与 Scope 校验照常生效。

8 个工具：

| 工具 | 对应 Action | 说明 |
| --- | --- | --- |
| `rulepilot_list_clusters` | `caseloop.listClusters` | 列出 CaseLoop 问题簇 |
| `rulepilot_draft_rule` | `rule.create` | 创建草稿规则 |
| `rulepilot_validate_conflicts` | `ruleset.validate` | 校验阻塞/警告冲突 |
| `rulepilot_simulate` | `workbench.searchPreview` | 确定性沙箱预览 |
| `rulepilot_submit_qj_gate` | `release.submitGate` | 提交 QueryJudge 门禁 |
| `rulepilot_publish_experiment` | `release.publish`（`target=trafficlab`） | 发布到 TrafficLab 实验 |
| `rulepilot_request_production_approval` | `release.requestApproval` | 申请生产审批（不能代替审批） |
| `rulepilot_rollback` | `release.rollback` | 回滚规则版本（`RULEPILOT_SCOPES` 含 `mcp:agent` 时客户端直接拒绝） |

环境变量：`RULEPILOT_BASE_URL`、`RULEPILOT_TOKEN`、`RULEPILOT_SCOPES`（逗号分隔）。

## 类型化客户端（`@rulepilot/api-client`）

位置：`packages/api-client`（MIT）。Web、CLI、MCP 统一经它访问后端，禁止绕过它直连 `core` 服务端实现（`pnpm check:client-boundary` 校验）。

```ts
import { createApiClient } from '@rulepilot/api-client';

const api = createApiClient({ baseUrl: 'http://localhost:8787', token: process.env.RULEPILOT_TOKEN });

const suggestion = await api.ai.suggestRules({ query: 'iphone16pro', ruleset_id: 'rs_main' });
const batch = await api.workbench.batchPreview({
  ruleset_id: 'rs_main',
  queries: ['iphone16pro', '苹果16 pro'],
});
const run = await api.autopilot.start({
  ruleset_id: 'rs_main',
  source: { type: 'query', query: 'iphone16pro' },
});
const delivery = await api.delivery.active({ ruleset_id: 'rs_main' });
```

客户端还导出共享的 `normalizeQuery`、`queryHash`、`ACTION_NAMES` 与 `ERROR_CODES`。
