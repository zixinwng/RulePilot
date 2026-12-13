# Tasks

> **TDD 纪律**：每个实现条目前必须先写失败测试（Red）并确认失败原因，再写最小实现（Green），最后重构并复跑测试；高风险模块（状态机、规则引擎、加密、Webhook）必须保留回归测试。
> **边界**：Batch 1 已按 CONTRACTS.md v2.0.1 落地；Batch 2–4 为后续 `apply` 阶段任务，本轮不提前实现。

## Batch 1 — Monorepo 脚手架 + Auth/RBAC + Connectors/Links

### 1.1 工程基线

- [x] 1.1.1 初始化根 `package.json`（`pnpm@10.30.3`、Node `>=22.12`）、`pnpm-workspace.yaml`、`tsconfig.base.json`、lint/format 配置与 7 个包骨架（`core`、`server`、`worker`、`web`、`api-client`、`cli`、`mcp`）。
- [x] 1.1.2 先写 `scripts/check-client-boundary.mjs` 的失败夹具测试（`web` / `cli` / `mcp` 直接 import `core` 服务端实现必须报错），再实现脚本并接入 `pnpm check:client-boundary`。
- [x] 1.1.3 先写 Action 注册表契约测试（注册、分发、租户上下文注入、统一错误码），再实现 `packages/core` Hono app、Action dispatcher 与 `server`（better-sqlite3）/`worker`（D1）双宿主启动。
- [x] 1.1.4 先写 `tenants`、`users`、`memberships` 的 Drizzle schema 与迁移测试，再实现 schema、迁移与双宿主数据库初始化。

### 1.2 Auth、RBAC 与 Token

- [x] 1.2.1 先写认证契约测试：`/api/auth/setup`、`register`、`login`、`logout`、`me`、会话 Cookie、跨租户 404。
- [x] 1.2.2 实现认证、密码哈希、会话与租户隔离查询。
- [x] 1.2.3 先写 5 角色 RBAC 矩阵测试（逐 Action 断言允许/403，含 `safety_operator` 仅黑名单、`approver` 不可管 Connector/Token）。
- [x] 1.2.4 实现路由与 Action 权限守卫，并补充 `forbidden` / `production_publish_requires_human` 错误码。
- [x] 1.2.5 先写 Scoped API Token 测试：`delivery:read`、`rules:write`、`mcp:agent`、撤销、租户隔离、Agent 禁止生产发布/审批、明文仅返回一次。
- [x] 1.2.6 实现 `api_tokens`（哈希存储、一次性明文、`last_used_at`、撤销）与 Token 鉴权中间件。

### 1.3 密钥、Connector 与 Link

- [x] 1.3.1 先写 AES-256-GCM 加解密测试（往返、篡改失败、缺失/非法 `RULEPILOT_ENCRYPTION_KEY` 启动失败）与读取脱敏测试。
- [x] 1.3.2 实现 `crypto` 模块、脱敏序列化与 `has_credentials` / `has_token` 输出。
- [x] 1.3.3 先写 Search Adapter 契约测试：Demo 确定性目录、REST JSON 字段映射、ES/OpenSearch 请求构造、`SearchRequest`/`SearchResponse` 归一化、超时/非法 endpoint。
- [x] 1.3.4 实现 `search_connectors` schema、`demo | rest_json | elasticsearch | opensearch` 适配器与 `connector.create/list/get/update/delete/test`。
- [x] 1.3.5 先写 `sister_links` 测试：每类型唯一启用、`gate_project_id`/`all_decisions` 配置校验、健康检查成功/失败不破坏配置。
- [x] 1.3.6 实现 `sister_links` CRUD、健康检查与 `link.*` Actions。

### 1.4 审计

- [x] 1.4.1 先写审计测试：认证敏感操作、Connector/Link/Token 变更落审计；查询过滤；无更新/删除接口（规则/版本/审批/黑名单在后续 Batch 接入同一中间件）。
- [x] 1.4.2 实现 `audit_logs`、审计中间件与 `audit.list`（仅 `tenant_admin` / `approver` / `safety_operator`）。

## Batch 2 — 7 原语引擎 + 冲突分级 + 紧急黑名单 + 沙箱

### 2.1 规则领域与匹配

- [x] 2.1.1 先写 `query_hash` 黄金向量测试（`  iPhone   16 Pro  `、`iphone16pro`、`Ａpple  iPhone`），再实现共享纯函数并导出到 `api-client`。
- [x] 2.1.2 先写 7 原语 Zod schema 正反例测试：字段必填、`attr_key`、boost/bury 数值区间、pin 1-based、synonym 去重、fallback 条件、`any` 空 pattern。
- [x] 2.1.3 实现 7 原语 schema、`rule_sets` / `rules` schema 与 `ruleset.create/list/get/update`、`rule.create/update/list/delete`。
- [x] 2.1.4 先写匹配与调度测试：NFKC 规范化后的 exact/contains/regex、`any`、`[starts_at, expires_at)`、priority 降序 + rule_id 升序、one_way/two_way synonym。
- [x] 2.1.5 实现规则匹配器、优先级排序与定时窗口过滤。
- [x] 2.1.6 先写 provenance 与批量操作测试：`source_cluster_id` / `source_case_id` 过滤、批量启用/停用原子性、逐规则审计。
- [x] 2.1.7 实现 provenance 字段、过滤与 `rule.batchEnable` / `rule.batchDisable`。

### 2.2 冲突分级

- [x] 2.2.1 先写 4 类 blocking 测试：互斥 rewrite、pin/block 同商品、pin 同坑位不同商品、非法正则；断言 422 `conflict_blocking` 结构与 rule_ids。
- [x] 2.2.2 实现 blocking 检测器与 `ruleset.validate`，并在发布前强制重算。
- [x] 2.2.3 先写 3 类 warning 测试：pin 命中当前全局黑名单、boost/bury 叠加复合倍率、已过期/<1 小时；断言可发布且前端可高亮。
- [x] 2.2.4 实现 warning 检测器与 `conflict_summary_json` 持久化。
- [x] 2.2.5 先写 ReDoS 防护测试：长度 >256、反向引用、后行断言、嵌套量词、重叠分支；校验期与运行期均拒绝。
- [x] 2.2.6 实现 regex 安全检查工具并接入规则校验与执行引擎。

### 2.3 全局敏感黑名单

- [x] 2.3.1 先写黑名单测试：四维 entry、`blocked_query` 的 exact/contains、每次变更追加 `gb-v<seq>`、历史不可变、与 `ruleset_version` 独立。
- [x] 2.3.2 实现 `global_blocklist_entries` / `global_blocklist_releases`、add/remove/rollback 与编译 payload。
- [x] 2.3.3 先写紧急发布测试：仅 `tenant_admin`/`safety_operator`、reason trim ≥5、跳过 TrafficLab/QJ/审批、强审计、无 SearchGateway 时不报错。
- [x] 2.3.4 实现 `blocklist.publishEmergency`、版本指针、审计与 Delivery 输出（剔除 `reason`/`actor_id`）。
- [x] 2.3.5 先写 Gateway 缓存失效测试：签名头、`delivery_id`、5s 超时、失败不回滚、未配置跳过。
- [x] 2.3.6 实现异步 `POST /internal/cache/invalidate` 与失败审计/状态展示数据。

### 2.4 执行内核与沙箱

- [x] 2.4.1 建立 `packages/core/test/fixtures/runtime-golden-vectors.json` 与向量运行器，覆盖 7 原语、执行顺序、黑名单覆盖 pin、fallback、pin 缺失、稳定排序、6 位精度。
- [x] 2.4.2 实现确定性执行 pipeline：blocked query 短路、rewrite、synonym、over-fetch `min(top_k*2,100)`、黑名单剔除、block、fallback、boost/bury、pin。
- [x] 2.4.3 先写边界测试：pin 补查/缺失/越界/同商品多坑位、fallback 去重与二次召回、同分稳定排序、跨 Node/Worker 浮点一致性。
- [x] 2.4.4 补全边界实现并输出 `policy_blocked`、`blocklist_version`、`ruleset_version` 与告警列表。
- [x] 2.4.5 先写 `workbench.searchPreview` 契约测试：基线/After、diff 标记、`connector_query` / `local_rerank`、blocking 冲突仍返回 diff。
- [x] 2.4.6 实现 `workbench.searchPreview`（复用执行内核，不复制规则逻辑）。
- [x] 2.4.7 先写 `workbench.itemSearch` 测试：关键字、精确 ID、Demo 连接器、连接器失败结构化错误。
- [x] 2.4.8 实现 `workbench.itemSearch` 与卡片字段归一化。

## Batch 3 — 发布状态机 + 审批 + QJ 门禁 + Delivery API + Webhook + CLI/MCP

### 3.1 版本与状态机

- [x] 3.1.1 先写版本快照测试：`rp-<slug>-v<seq>`、单调递增、重复版本 409、内容不可变、编译规则排序。
- [x] 3.1.2 实现 `ruleset_releases`、编译快照、`seq` 分配与不可变约束。
- [x] 3.1.3 先写状态机迁移矩阵测试（合法 8 条 + 非法迁移 409 `invalid_transition`），覆盖 `draft`/`pending_approval`/`published_experiment`/`active`/`superseded`/`rolled_back`。
- [x] 3.1.4 实现状态机、`release.create/publish/requestApproval/approve/reject` 与迁移审计。
- [x] 3.1.5 先写审批测试：双人审批、自批 403 `self_approval_forbidden`、Agent Token 拒绝、单步生产策略、`gate_not_passed`。
- [x] 3.1.6 实现审批策略、租户开关与生产发布守卫。
- [x] 3.1.7 先写回滚测试：回滚到 `superseded`/历史 active、当前版本 `rolled_back`、目标重新 `active`、无目标 409、operator 403。
- [x] 3.1.8 实现 `release.rollback`、指针更新与审计。

### 3.2 QueryJudge 门禁

- [x] 3.2.1 先写 QJ 客户端测试：请求字段/阈值/`source_ref`/`queries[]` 映射（`item_id`→`product_id`）、`fast_llm`/`hybrid_async`、`refreshGate` 拉取、`llm_calibration_required`、未配置 409。
- [x] 3.2.2 实现 `release.submitGate`、`release.refreshGate`、`gate_run_id` 持久化与错误透出。
- [x] 3.2.3 先写 `/v1/webhooks/queryjudge` 测试：标准/兼容签名头、幂等、`gate.completed`、`gate_verdict`/metrics 更新、错误签名 401。
- [x] 3.2.4 实现 QueryJudge Webhook 与不可变审计。

### 3.3 TrafficLab 与 CaseLoop

- [x] 3.3.1 先写 `/v1/webhooks/trafficlab` 测试：三类验签头、`rollout` 晋升、`rollback` 回退、`human_confirmed:false` 忽略、非终态忽略、`all_decisions`、未知版本 ignored、重复 delivery 幂等。
- [x] 3.3.2 实现 TrafficLab 结论消费、版本状态迁移与回退指针。
- [x] 3.3.3 先写 CaseLoop 集成测试：clusters 列表/详情代理分页、未配置 409、出站 `ruleset.published`/`ruleset.rolled_back` 字段与签名、失败不回滚。
- [x] 3.3.4 实现 `caseloop.listClusters/getCluster` 与出站 best-effort 通知。

### 3.4 Webhook 基础设施

- [x] 3.4.1 先写 `webhook_deliveries` 测试：入站/出站记录、唯一键、7 天保留、重复投递 200 无副作用、payload 哈希。
- [x] 3.4.2 实现共享 HMAC-SHA256 工具、delivery 存储与 outbound 审计。

### 3.5 Delivery API

- [x] 3.5.1 先写 ruleset Delivery 测试：`GET /v1/delivery/rulesets/:ruleset_version`、`active?ruleset_id` / `ruleset_slug` 别名、`GET /v1/delivery/rulesets?status=published_experiment,active`、`schema_version: "2.0"` 编译信封、ETag/304、缓存头、`Vary: Authorization`/租户隔离、`delivery:read`、404。
- [x] 3.5.2 实现三个 ruleset Delivery 端点（版本/active 含 `ruleset_slug` 别名、版本列表、immutable/max-age=60、`Vary: Authorization`）。
- [x] 3.5.3 先写 blocklist Delivery 测试：`schema_version: "2.0"` 信封、`blocked_queries[{entry_id,mode,pattern}]`、`blocked_items`/`blocked_categories`/`blocked_shops`、`gb-v0` 空集合、ETag、`max-age=5`、`Vary`、无审计字段。
- [x] 3.5.4 实现 `GET /v1/delivery/blocklist/active`。

### 3.6 Clients、CLI 与 MCP

- [x] 3.6.1 先写 `api-client` 类型/请求测试：Action 目录、Delivery、错误码、Token 注入。
- [x] 3.6.2 实现 `packages/api-client` 并接入 `web`/`cli`/`mcp`。
- [x] 3.6.3 先写 `rp` CLI 测试：草稿、校验、模拟、提交门禁、发布 TrafficLab、申请生产审批、回滚、黑名单。
- [x] 3.6.4 实现 `packages/cli`（`rp`）并接入 API Token。
- [x] 3.6.5 先写 `rulepilot-mcp` 工具契约测试：8 个工具（list_clusters、draft_rule、validate_conflicts、simulate、submit_qj_gate、publish_experiment、request_production_approval、rollback）及 Agent 禁止生产发布/审批/生产回滚。
- [x] 3.6.6 实现 `packages/mcp` stdio/HTTP Server 与工具 schema。

## Batch 4 — 9 页面可视化运营台

### 4.1 Web 基座

- [ ] 4.1.1 先写 Web 基座测试：路由、登录守卫、角色守卫、Pinia store、Vue I18n、`api-client` 注入、403 页面。
- [ ] 4.1.2 实现 `packages/web` 基座、应用布局、导航与错误边界。

### 4.2 `/workbench`

- [ ] 4.2.1 先写 Workbench 上下文测试：Rule Set/Connector/Query 选择、CaseLoop 导入、未连接降级。
- [ ] 4.2.2 实现顶部栏、三栏骨架与查询上下文状态。
- [ ] 4.2.3 先写悬停干预与商品选择器测试：置顶到第 N 位、加权、降权、本词屏蔽、加入黑名单、关键字/ID 检索、多选排序。
- [ ] 4.2.4 实现卡片悬停操作、商品选择器与草稿规则写入。
- [ ] 4.2.5 先写 Diff 测试：新上榜、升降、被屏蔽、added/removed、`simulated_mode`、Blocking/Warning 徽标。
- [ ] 4.2.6 实现右栏 Before/After Diff、冲突提示与预览刷新。

### 4.3 规则与黑名单页

- [ ] 4.3.1 先写 `/rulesets` 与 `/rulesets/:id` 测试：类型/状态/过期/来源筛选、批量启停、过期高亮、viewer 只读；再实现页面。
- [ ] 4.4.1 先写 `/blocklist` 测试：四维 Tab、紧急新增必填原因、生效版本展示、历史 `gb-v<seq>` 与一键恢复、角色禁用；再实现页面。
- [ ] 4.5.1 先写 `/gates` 测试：模式、`gate_run_id`、Pass/Fail/Inconclusive、NDCG/零结果/改善比例、退化清单、门禁开关与未连接态；再实现页面。
- [ ] 4.6.1 先写 `/approvals` 测试：Diff、沙箱快照、门禁结果、来源簇、自批禁用、门禁未过禁用、驳回原因、批准/驳回；再实现页面。
- [ ] 4.7.1 先写 `/releases` 测试：版本时间线、状态、`experiment_id`、一键回滚、TrafficLab 未连接态；再实现页面。

### 4.8 管理页

- [ ] 4.8.1 先写 `/admin/connectors` 测试：四类型、REST 映射预览、测试连接、凭据脱敏、Demo 免凭据；再实现页面。
- [ ] 4.9.1 先写 `/admin/integrations` 测试：四类 Link、健康检查、`has_token`、缓存失效测试、禁用联动；再实现页面。
- [ ] 4.10.1 先写 `/admin/tokens` 与 `/admin/audit` 测试：Scope 创建、一次性明文、撤销、审计筛选、只读；再实现页面。

### 4.11 角色与降级

- [ ] 4.11.1 先写跨页角色矩阵与 Standalone 降级测试：viewer 只读、safety_operator 黑名单可用、任意 Link 缺失不报错、运行期失败可重试且保留草稿。
- [ ] 4.11.2 实现全局角色禁用态、未连接徽标、重试与草稿保护。

## 5. 全量验证与交付

- [ ] 5.1 运行 `pnpm install --frozen-lockfile` 并确认 workspace 解析通过。
- [ ] 5.2 运行 `pnpm -r test`，确认 7 包单测、契约测试与黄金向量全绿。
- [ ] 5.3 运行 `pnpm -r typecheck`，确认无类型错误。
- [ ] 5.4 运行 `pnpm build:web`，确认 9 页面生产构建成功。
- [ ] 5.5 运行 `pnpm check:client-boundary`，确认 `web`/`cli`/`mcp` 未越过 `api-client`。
- [ ] 5.6 运行 `openspec validate rulepilot-mvp --strict`，确认规格结构有效。
- [ ] 5.7 运行 `git status --short` 与 `git diff --stat`，确认改动仅限预期目录，未污染主分支。
- [ ] 5.8 用 `codebase-memory-mcp` 索引仓库，更新 `AGENTS.md` 的项目概览、技术栈、目录与常用命令，并在回执声明 `契约一致性：已对齐 CONTRACTS.md v2.0.1 第 1、2、3.3、3.4、3.5、3.6 节`。
