# Design

## Context

RulePilot 的既有能力已经覆盖规则领域、确定性执行、版本发布、门禁与交付。本变更只在其上增加 AI 编排、真实实验创建、公开演示与新壳层，不改变 7 原语语义、不改变 Delivery 信封、不改变生产发布的人工守卫。

**约束基准**：

- 跨项目字段以 `CONTRACTS.md` 为准：`cluster_id`、`case_id`、`ruleset_version`、`gate_run_id`、`experiment_id`、`variant_key`。
- 沙箱预览必须继续复用 `packages/core/src/runtime/engine.ts`，禁止为 AI 链路另写一套排序逻辑。
- 所有 AI 输出必须经过与人工规则相同的 Zod schema、ReDoS 校验与冲突检测。
- 生产发布必须保持「人工角色 + 双人审批 + 可选 QueryJudge 门禁」，AI 与 Agent Token 不得绕过。

## Goals / Non-Goals

**Goals**

- 运营从「看到问题簇」到「拿到可回放、可门禁、可实验的规则版本」不超过一次主操作。
- AI 建议可解释、可追溯、可拒绝；低置信度建议永不静默落库。
- 多词批量回放能给出整体改善/回归结论，而不仅是单查询 Diff。
- 门禁通过后真实创建 TrafficLab 实验，并在失败时保持本地状态一致。
- 公开 Demo 零配置可体验，且不会破坏数据、不会调用真实外部系统。
- 前端与 QueryJudge 视觉同源，明暗主题、响应式与 WCAG AA 可用。
- 文案单一来源，术语可测试、可回归。

**Non-Goals**

- 不新增规则原语或改变执行顺序。
- 不让 AI 自动批准、自动生产发布或自动回滚生产。
- 不实现 TrafficLab 的分流决策、统计显著性计算或实验扩量。
- 不把演示数据写入真实租户，也不在 Demo 环境保存真实 Token。
- 不重写既有 Action 注册表、审计、Connector 与 Delivery API。

## Architecture

```
packages/core
├─ ai/
│  ├─ provider.ts        AiProvider 接口（generateStructured）
│  ├─ workers-ai.ts      Cloudflare Workers AI 实现（env.AI）
│  ├─ openai.ts          OpenAI 兼容 HTTP 实现（Node / Worker 通用）
│  ├─ prompt.ts          问题簇/异常词提示词组装与裁剪
│  ├─ schema.ts          AI 输出 Zod schema（仅 7 原语）
│  └─ safety.ts          输出白名单、ReDoS、长度、注入防护
├─ actions/ai.ts         ai.suggestRules / ai.acceptSuggestion
├─ actions/autopilot.ts  autopilot.start / continue / get / list / cancel
├─ actions/workbench.ts  新增 workbench.batchPreview
├─ actions/releases.ts   trafficlab 分支调用真实实验创建
├─ integrations/trafficlab.ts  POST /v1/experiments + 幂等 + 超时
├─ integrations/gate-resume.ts 门禁回调恢复 autopilot
└─ demo/
   ├─ seed.ts            幂等演示数据
   ├─ guard.ts           破坏性操作拦截
   └─ status.ts          /api/demo/status 组装
```

- `server` 注入 OpenAI 兼容提供方；`worker` 优先注入 Workers AI 绑定，未绑定时回退到 OpenAI 兼容配置。
- `web` 只通过 `api-client` 调用 Action，不直接依赖 `core` 服务端实现。
- 编排状态机持久化在 `autopilot_runs`，Webhook 只负责推进状态，不重新生成规则。

## LLM Provider Abstraction

```ts
interface AiProvider {
  readonly name: 'workers_ai' | 'openai_compatible';
  readonly model: string;
  generateStructured<T>(input: {
    system: string;
    user: string;
    schema: ZodType<T>;
    maxTokens?: number;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<{ data: T; usage?: { input: number; output: number }; latencyMs: number }>;
}
```

- 选择顺序：显式 `ai_provider` 参数 → 租户设置 → `RULEPILOT_AI_PROVIDER` → Worker `AI` 绑定 → OpenAI 兼容配置。
- 统一超时 20s、最多 1 次重试（仅网络/5xx），超时与非法 JSON 分别映射 `ai_timeout`、`ai_invalid_response`。
- 未配置任何提供方返回 `ai_not_configured`，前端展示「AI 未配置，可使用人工规则抽屉」，不阻断人工链路。
- 审计只记录提供方名、模型名、耗时与 token 用量，不记录 API Key、完整提示词或用户敏感原文。

## AI Output Contract

`ai.suggestRules` 输出严格限定为：

```json
{
  "suggestion_id": "ais_01",
  "source": {
    "type": "cluster",
    "cluster_id": "clu_01",
    "case_ids": ["case_01"],
    "query": "iphone16pro"
  },
  "model": { "provider": "workers_ai", "name": "@cf/meta/llama-3.1-8b-instruct" },
  "rules": [
    {
      "type": "synonym",
      "confidence": 0.86,
      "reason": "问题簇中 62% 的查询把「苹果16 pro」写成「iphone16pro」，补充双向同义词可提升召回。",
      "match": { "mode": "exact", "pattern": "iphone16pro" },
      "priority": 100,
      "payload": { "direction": "two_way", "terms": ["苹果16 pro", "iphone 16 pro"] },
      "source_case_id": "case_01"
    }
  ],
  "warnings": ["低置信度建议需人工复核"]
}
```

规则字段与 `packages/core/src/rules/schemas.ts` 完全一致；`confidence < 0.6` 标记 `needs_review`，采纳接口必须显式 `confirm_low_confidence: true`。

## Autopilot State Machine

```
queued
  → generating
  → validating            (schema + ReDoS + conflict)
  → previewing            (workbench.batchPreview)
  → awaiting_adoption     (人工确认候选规则)
  → version_created       (release.create，不可变版本)
  → submitting_gate       (gate.submit)
  → waiting_gate          (异步回调)
  → creating_experiment   (POST /v1/experiments)
  → experiment_created    (release.publish target=trafficlab)
  → completed
```

失败分支：`generation_failed`、`validation_failed`、`preview_failed`、`gate_failed`、`experiment_failed`、`cancelled`。

- 每一步记录 `status`、`started_at`、`finished_at`、`attempts`、`error_code`、`error_message`、`output_ref`，可重试的步骤允许从失败点恢复。
- `blocking` 冲突直接停在 `validation_failed`，不创建版本。
- 门禁回调通过 `ruleset_version` / `gate_run_id` 找回运行；`pass` 才进入 `creating_experiment`，`fail` / `inconclusive` 停在 `gate_failed` 并保留指标。
- 生产发布不在此状态机内自动发生；用户可在实验有结论后走既有审批发布链路。
- 并发启动同一 `ruleset_id + source + actor` 时返回已存在运行，避免重复版本。

## Data Model

所有表带 `tenant_id`，时间使用 UTC ISO-8601 字符串。

| 表 | 关键字段 | 说明 |
| :--- | :--- | :--- |
| `ai_suggestions` | `id`, `tenant_id`, `source_type`, `source_cluster_id`, `source_case_id`, `source_query`, `ruleset_id`, `provider`, `model`, `confidence_max`, `status`, `rules_json`, `warnings_json`, `created_by`, `created_at` | 保存原始建议与采纳状态；不保存完整提示词 |
| `autopilot_runs` | `id`, `tenant_id`, `ruleset_id`, `suggestion_id`, `status`, `current_step`, `steps_json`, `source_ref_json`, `ruleset_version`, `gate_run_id`, `experiment_id`, `error_json`, `created_by`, `created_at`, `updated_at` | 编排主记录；`steps_json` 保留每步耗时与错误 |
| `demo_seed_state` | `tenant_id`, `seed_version`, `seeded_at` | 演示播种幂等标记 |

`ai_suggestions.status`：`draft | ready | accepted | dismissed | failed`。`autopilot_runs.status` 与状态机枚举一致。

## Batch Preview Contract

`workbench.batchPreview` 输入：

```json
{
  "ruleset_id": "rs_main",
  "connector_id": "conn_demo",
  "queries": ["iphone16pro", "苹果16 pro", "蓝牙耳机"],
  "top_k": 20
}
```

输出：

```json
{
  "ruleset_version": "draft",
  "query_count": 3,
  "simulated_mode": true,
  "summary": {
    "improved_queries": 2,
    "regressed_queries": 1,
    "unchanged_queries": 0,
    "zero_result_queries": 0,
    "avg_latency_ms": 42
  },
  "items": [
    {
      "query": "iphone16pro",
      "query_hash": "…",
      "before_items": [],
      "after_items": [],
      "diff": { "promoted": [], "demoted": [], "blocked": [], "added": [], "removed": [] },
      "conflicts": { "blocking": [], "warnings": [] },
      "warnings": []
    }
  ],
  "conflicts": { "blocking": [], "warnings": [] }
}
```

- 最多 20 个查询，去重后按输入顺序执行；单查询失败计入 `failures` 并继续其余查询，全部失败才返回错误。
- 复用 `workbench.searchPreview` 的内核与 `buildDiff` 逻辑，禁止复制实现导致语义分叉。

## TrafficLab Experiment Creation

`POST {trafficlab.endpoint}/v1/experiments`：

```json
{
  "name": "rp-main-v13 · 问题簇 clu_01",
  "ruleset_id": "rs_main",
  "ruleset_version": "rp-main-v13",
  "variants": [
    { "variant_key": "treatment_a", "traffic_percentage": 10, "ruleset_version": "rp-main-v13" }
  ],
  "metrics": ["ndcg@10", "zero_result_rate"],
  "source_ref": {
    "system": "rulepilot",
    "autopilot_run_id": "apr_01",
    "cluster_ids": ["clu_01"]
  }
}
```

- Header：`Authorization: Bearer <link token>`、`Idempotency-Key: <ruleset_version>-<run_id>`、`Content-Type: application/json`。
- 成功响应必须包含 `experiment_id`；缺失视为 `upstream_error`，不写本地实验 ID。
- 超时 10s；网络错误/5xx 可重试一次，4xx 不重试并原样映射错误码。
- 成功后调用 `release.publish` 的 `trafficlab` 分支写入 `linked_experiment_id`、`target='trafficlab'`，再通知 CaseLoop。
- `experiment_id`、`variant_key` 只从响应读取，禁止本地生成。
- 未配置 TrafficLab 链接返回 `integration_not_configured`，运行停在 `experiment_failed` 并提示「连接 TrafficLab 后重试」。

## Demo Environment

- `wrangler.jsonc` 增加 `env.demo`：独立 D1 `DB`、`AI` 绑定、`RULEPILOT_DEMO_MODE=true`、`RULEPILOT_DEMO_TENANT_SLUG=demo`、`RULEPILOT_AI_PROVIDER=workers_ai`。
- `GET /api/demo/status` 无需认证，返回：

```json
{
  "enabled": true,
  "tenant": { "slug": "demo", "name": "RulePilot 演示空间" },
  "accounts": [
    { "role": "tenant_admin", "email": "demo-owner@rulepilot.demo", "label": "演示管理员" },
    { "role": "approver", "email": "demo-approver@rulepilot.demo", "label": "演示审批人" }
  ],
  "features": ["ai_suggest", "batch_preview", "gate", "experiment"],
  "seed_version": "2026-12-13.1",
  "simulated_integrations": ["caseloop", "queryjudge", "trafficlab"]
}
```

- 播种：`demo` 租户、Demo 连接器、`main` 规则集、3 个问题簇、8 条覆盖 7 原语的规则、`gb-v1` 黑名单、`rp-main-v1`（active）、`rp-main-v2`（published_experiment）、一条通过门禁与一条失败门禁；使用 `demo_seed_state` 保证幂等。
- 快捷登录：`POST /api/demo/session` 仅在 demo 模式可用，`role` 必须是 `tenant_admin` 或 `approver`；服务端查找对应演示成员并签发短会话 Cookie，响应不回传密码或 Token 明文。
- 破坏性拦截在 Action 分发前后统一判断：演示租户禁止 `tenant.updateSettings`、`token.*` 写、`connector.*` 写、`link.*` 写、`blocklist.*` 写、生产发布、审批重置与任何删除；返回 `403 demo_read_only`。
- 演示内的 CaseLoop/QueryJudge/TrafficLab 使用确定性替身：问题簇来自种子，门禁返回固定 `pass` 或 `fail`，实验返回 `exp_demo_<seq>`；所有响应带 `demo_simulated: true`，绝不发起真实外部请求。
- 演示账号密码仅用于 Demo 租户，状态接口可返回提示文案但不返回哈希；禁止把 Demo Token 用于 Delivery。

## Web Architecture

```
src/
├─ styles/tokens.css       颜色、间距、圆角、阴影、字体、层级
├─ styles/theme.css        明暗主题变量与 Element Plus 变量映射
├─ styles/layout.css       .qj-page / 56px 顶栏 / 220px 侧栏 / 断点
├─ layouts/AppShell.vue    顶栏 + 分组侧栏 + 内容区 + 移动端抽屉
├─ components/             BrandLockup、AppButton、DataTable、FilterBar、
│                          EmptyState、ErrorState、AppSkeleton
├─ pages/LandingPage.vue   公开落地页（/）
├─ pages/WorkbenchPage.vue AI 驾驶舱 + 人工抽屉
└─ locales/zh-CN.ts        唯一文案源
```

- `main.ts` 引入 Element Plus 与三份 CSS；旧 `styles.css` 删除或仅保留不可迁移的极小全局重置。
- 主题通过 `<html data-theme="light|dark">` 切换，`localStorage['rp-theme']` 持久化，首屏前内联脚本读取系统偏好避免闪烁。
- 顶栏 56px：左 `BrandLockup`，中页面标题/面包屑，右主操作、主题切换、令牌入口、用户菜单；移动端折叠为菜单按钮 + 标题 + 用户菜单。
- 侧栏 220px，分组 `运行`（工作台、规则集、发布）、`资产`（连接器、黑名单）、`AI`（AI 建议、自动编排）、`设置`（集成、Token、审计）；激活项使用 `inset 2px 0 0 var(--rp-primary)`。
- 断点：`>=1280px` 完整侧栏；`768–1279px` 72px 图标栏 + 悬浮抽屉；`<768px` 顶栏抽屉，内容单列。抽屉需焦点陷阱、`Esc` 关闭、`aria-modal`。
- 页面统一使用 `.qj-page`、`PageHeader`、`FilterBar`、`DataTable`；`DataTable` 的 `loading` 与 `empty` 互斥，`<768px` 渲染卡片列表而非横向滚动表格。
- `AppButton` 变体：`primary`（实心，同屏最多一个）、`secondary`、`ghost`、`danger-ghost`；危险操作二次确认，不使用全屏红色主按钮。

## Theme & Accessibility

- Light：`--rp-primary: #6D28D9`、`--rp-primary-hover: #5B21B6`、`--rp-primary-soft: #F3E8FF`、`--rp-canvas: #F8FAFC`、`--rp-surface: #FFFFFF`、`--rp-text: #0F172A`。
- Dark：`--rp-primary: #A78BFA`、`--rp-primary-hover: #C4B5FD`、`--rp-primary-soft: #2E1065`、`--rp-canvas: #0B1020`、`--rp-surface: #141A2E`、`--rp-text: #E5E7EB`。
- 正文对比度 ≥ 4.5:1，大字号与 UI 边界 ≥ 3:1；`theme.test.ts` 对关键色对计算 WCAG 比值，失败即阻断。
- 焦点环 `2px` 外扩、键盘可达；尊重 `prefers-reduced-motion: reduce`；表格与图表提供文本替代。

## Copy & Terminology

- `src/locales/zh-CN.ts` 按 `app / nav / common / landing / workbench / ai / autopilot / rulesets / blocklist / gates / approvals / releases / admin / errors` 分组，导出类型化 `messages`。
- 所有 `.vue` 禁止中文字面量；动态枚举通过 `t('enums.ruleType.' + type)` 映射，禁止直接渲染 `rewrite`、`pending_approval` 等裸字段。
- 术语替换：`姐妹系统` → `外部系统` / `系统集成`；`gates` → `质量门禁`；`rule set` → `规则集`；`baseline` → `改前`；`candidate` → `改后`；`NDCG` 首次出现解释为「排序质量分」。
- 技术字段（`ruleset_version`、`gate_run_id`、`experiment_id`）只在「技术详情」折叠区展示，并提供复制按钮。
- `terminology.test.ts`：扫描全部 `.vue` 的 CJK 字符、扫描 `zh-CN.ts` 的禁用词、校验每个路由有标题文案、校验错误码有可读文案。
- `theme.test.ts`：校验明暗主题关键色对与主题变量完整性。

## Error & Failure Handling

| 场景 | 行为 |
| :--- | :--- |
| LLM 未配置 | `ai_not_configured`；驾驶舱展示「AI 未配置」与人工抽屉入口，不阻断预览 |
| LLM 超时/非法输出 | `ai_timeout` / `ai_invalid_response`；允许重试，保留用户选择的问题簇 |
| 规则 schema 失败 | `ai_invalid_rule`；丢弃该条建议并标记原因，其余建议仍可采纳 |
| 冲突 `blocking` | `conflict_blocking`；禁止采纳/建版，展示冲突规则与修复建议 |
| 批量预览部分失败 | 返回成功项与 `failures[]`，汇总指标只统计成功项 |
| 门禁失败 | 运行停 `gate_failed`，展示指标、回归查询与重试入口 |
| 实验创建失败 | 不写 `linked_experiment_id`；运行停 `experiment_failed`，支持幂等重试 |
| Demo 破坏性操作 | `403 demo_read_only`，文案说明「演示空间不可修改此配置」 |
| 外部系统未连接 | `integration_not_configured`，入口标记「未连接」并保留草稿 |

## Testing Strategy

- **Core 单元/契约**：AI 输出 schema、低置信度守卫、提示词裁剪、提供方超时/降级、批量预览部分失败、编排状态机每条边、门禁回调恢复、实验创建幂等与失败不落库。
- **数据库迁移**：新表、租户隔离、演示种子幂等。
- **Demo**：`/api/demo/status` 关闭/开启、双角色登录、破坏性操作全量拦截、出站替身断言（`fetch` 不被真实调用）。
- **Web 组件**：`DataTable` 加载/空态互斥与移动卡片、`AppButton` 单主按钮、主题切换持久化、抽屉键盘行为、驾驶舱步骤渲染。
- **页面契约**：`/` 公开可访问、`/workbench` 未登录跳转、Demo CTA、采纳→版本→门禁→实验链路、失败状态。
- **守卫**：`terminology.test.ts`、`theme.test.ts`、`pnpm check:client-boundary`。
- **回归**：既有 `pnpm test`、`pnpm -r typecheck`、`pnpm build:web` 全绿。

## Migration & Rollout

1. 先落地数据库迁移与 AI/编排 Action（默认关闭 AI，不影响现有工作台）。
2. 上线 `batchPreview` 与真实实验创建，先用 Demo 连接器验证。
3. 迁移 Web 壳层与设计令牌，逐页替换；旧 `styles.css` 在全部页面迁移后删除。
4. 把工作台默认视图切到 AI 驾驶舱，人工抽屉保留为次级入口。
5. 增加落地页与文案守卫，最后开启 `[env.demo]` 部署。
6. 回滚策略：AI 与驾驶舱通过租户设置/环境变量关闭后回退到现有人工工作台；数据库只新增表，不删除旧字段。

## Risks / Trade-offs

- **LLM 不稳定**：以结构化 schema、低温度、白名单与人工采纳兜底；AI 失败不阻断人工链路。
- **异步门禁**：回调丢失时运行会停在 `waiting_gate`；提供 `autopilot.continue` 手动查询门禁结果作为恢复手段。
- **TrafficLab 契约差异**：实验请求字段通过链接配置映射，默认按本文 payload；若上游字段不同，仅在适配层转换，不污染领域模型。
- **Element Plus 体积**：全量引入换取开发一致性；后续可按需改为自动按需导入，不影响本变更验收。
- **文案迁移面大**：用 `.vue` CJK 扫描强制收口，允许分批迁移但在合并前必须全绿。
- **演示数据与真实数据混淆**：演示租户使用固定 slug 与 `demo_seed_state`，状态接口与响应均带演示标识。
