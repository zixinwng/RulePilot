# Proposal

## Why

RulePilot 已经具备 7 原语规则引擎、确定性沙箱、不可变版本、QueryJudge 门禁与 TrafficLab 结论消费，但当前工作台仍以「人工选词 + 手动拼规则 + 单查询预览」为主：

- 运营人员需要先理解 CaseLoop 问题簇、再逐条翻译成规则，AI 能力只存在于外部 Agent / MCP，产品内没有「一键起草」入口。
- `workbench.searchPreview` 一次只能回放一个查询，无法判断同一批问题簇查询是整体改善还是局部回归。
- 发布到实验时只写入调用方传入的 `experiment_id` 并修改本地状态，没有真正调用 TrafficLab `POST /v1/experiments`，形成「空壳实验」。
- Cloudflare Worker 没有 `[env.demo]` 与公开演示模式，外部用户体验必须先建租户、配连接器，转化门槛高。
- Web 仍使用自研 CSS 与扁平顶栏，与 QueryJudge 的 Element Plus 设计语言不一致；文案散落在 `.vue` 与旧 `messages.ts`，存在「姐妹系统」、裸字段、中英混杂等不可解释表达。
- 版本创建、提交门禁、审批后发布生产/实验的链路在前端没有完整串起来，运营仍需切换页面或调用 CLI。

本次变更把 RulePilot 从「人工规则编辑器」升级为 **「AI 自动驾驶为中心、人工控制装置兜底」的搜索干预驾驶舱**，并统一 QueryJudge 同款壳层与文案守卫。

## What Changes

### 1. AI 规则生成与自动编排

- 新增 LLM 提供方抽象：Cloudflare Workers AI 绑定与 OpenAI 兼容 HTTP 两种实现，统一超时、重试、错误码与脱敏；Node 宿主仅启用 OpenAI 兼容实现。
- 新增 `ai.suggestRules`：输入 CaseLoop `cluster_id` / `case_id` 或异常搜索词，输出候选规则（仅限既有 7 原语）、推荐原因、`0..1` 置信度、`source_cluster_id` / `source_case_id` / `source_query` 追溯信息。
- 新增 `ai.acceptSuggestion`：人工确认后把候选规则写入目标 Rule Set 草稿，事务内校验原语 schema、ReDoS 与冲突；低置信度建议只能人工确认，禁止静默落库。
- 新增 `workbench.batchPreview`：一次回放最多 20 个查询，逐查询返回改前/改后差异与冲突，并给出聚合指标（改善数、回归数、零结果变化、平均延迟）。
- 新增 `autopilot.start` / `autopilot.continue` / `autopilot.get` / `autopilot.list`：把「生成 → 冲突校验 → 批量沙箱 → 创建不可变版本 → 提交 QueryJudge 门禁 → 门禁通过后创建 TrafficLab 实验」编排为可恢复、可审计的状态机。
- `release.publish` 的 `trafficlab` 分支改为真实调用 TrafficLab `POST /v1/experiments`，使用 `Idempotency-Key`，成功后才写入 `linked_experiment_id` 并通知 CaseLoop；失败不伪造实验 ID。
- AI 编排永远不能直接发布生产；生产发布继续受双人审批、QueryJudge 门禁与人工角色守卫约束。

### 2. Cloudflare 公开演示模式

- 为 `packages/worker` 增加 `wrangler` 配置与 `[env.demo]`：独立 D1、Workers AI 绑定、演示开关与限流变量，提供 `deploy:demo` 脚本。
- 新增公开 `GET /api/demo/status`，返回演示是否开启、演示租户、双角色账号、可用能力与数据版本，不返回任何真实密钥。
- 新增 `POST /api/demo/session` 演示快捷登录：仅在 demo 模式开放，按 `tenant_admin` / `approver` 角色创建短会话，前端不接触演示密码。
- 演示租户预置问题簇、规则集、7 原语规则、`gb-v<seq>` 黑名单、门禁通过与失败样例、`active` 与 `published_experiment` 版本；首次访问幂等播种。
- 演示模式拦截破坏性操作（租户设置、Token、连接器、外部系统链接、全局黑名单写操作、生产发布），统一返回 `demo_read_only`；演示内的 QueryJudge / TrafficLab 出站调用使用确定性沙箱替身并标记 `demo_simulated: true`。

### 3. AI 驾驶舱与完整发布链路

- `/workbench` 默认进入「AI 自动修复驾驶舱」：选择问题簇或输入异常搜索词 → 查看 AI 候选规则、原因、置信度与改前/改后对比 → 勾选采纳 → 一键创建版本、提交门禁、门禁通过后创建实验。
- 保留人工 7 原语抽屉、快速置顶/降权/屏蔽弹窗与紧急全局黑名单，作为「人工精细干预 / 紧急黑名单」兜底，并明确标注与 AI 驾驶舱的主次关系。
- 在规则集详情、工作台与发布页补齐「创建版本 → 提交 QueryJudge 门禁 → 审批 → 发布实验 / 生产」链路，展示真实门禁指标、实验 ID 与失败原因。

### 4. QueryJudge 同款壳层与设计系统

- 引入 Element Plus，新增 `tokens.css` / `theme.css` / `layout.css`，主题色统一为靛紫 `#6D28D9`（Light）/ `#A78BFA`（Dark），支持明暗双主题、系统偏好与 WCAG AA 对比度。
- 统一 56px 顶栏（`BrandLockup` + 主操作按钮 + 主题切换 + 令牌入口 + 用户菜单）、220px 分组侧边栏（`运行` / `资产` / `AI` / `设置` + `inset 2px` 激活线）与 3 断点响应式抽屉。
- 统一页面原语：`PageHeader`、`FilterBar`、`DataTable`（加载与空状态互斥、手机端自动转卡片）、`AppButton`（同屏唯一实心主按钮 + `danger-ghost`）、`EmptyState` / `ErrorState` / `AppSkeleton`。

### 5. 双入口与文案收口

- 新增公开交互式落地页 `/`，与认证工作台分离，提供三步演示、能力介绍与 Demo 一键体验；认证用户仍可从顶栏进入控制台。
- 所有前端文案收口至 `packages/web/src/locales/zh-CN.ts`，`.vue` 禁止硬编码中文；清除「姐妹系统」、裸字段/JSON、中英混杂与未解释术语，技术字段收进可展开的「技术详情」。
- 新增 `terminology.test.ts` 与 `theme.test.ts`：扫描 `.vue` 中文字面量、禁用词、缺失文案键，并校验主题关键色对的 WCAG 对比度。

## Capabilities

### New Capabilities

- `ai-rule-generation`: LLM 提供方抽象、问题簇/异常词生成候选规则、置信度与原因、来源追溯、人工采纳、输出安全校验。
- `ai-autopilot-pipeline`: 多词批量沙箱、自动编排状态机、不可变版本、QueryJudge 门禁恢复、真实 TrafficLab 实验创建、人工生产守卫。
- `demo-environment`: Cloudflare `[env.demo]`、公开演示状态、双角色账号、幂等演示数据、破坏性操作拦截与出站替身。
- `workbench-ai-cockpit`: AI 为首屏的运营驾驶舱、改前/改后对比、一键采纳与门禁/实验时间线、人工 7 原语兜底、完整版本发布链路。
- `console-shell-and-design-system`: Element Plus、QueryJudge 同款令牌与布局、明暗主题、响应式壳层与统一页面原语。
- `public-landing-and-terminology`: 公开落地页、Demo 入口、单一文案源、术语收口与自动化文案/主题守卫。

### Modified Capabilities

<!-- 当前 `openspec/specs/` 为空基线；`rulepilot-mvp` 尚未归档。本变更以 ADDED 增量描述，待归档后按实际基线合并。 -->

## Impact

- **Backend**：`packages/core/src/ai/`（提供方、提示词、输出校验）、`src/actions/ai.ts`、`src/actions/autopilot.ts`、`src/actions/workbench.ts`（新增 `batchPreview`）、`src/actions/releases.ts`（真实实验创建）、`src/integrations/trafficlab.ts`、`src/integrations/webhook-handlers.ts`（门禁回调恢复编排）、`src/db/schema.ts` 与迁移（`ai_suggestions`、`autopilot_runs`、演示种子标记）。
- **Worker**：`packages/worker/src/index.ts`（AI 绑定注入、演示模式上下文）、新增 `wrangler.jsonc` / `wrangler` 依赖与 `deploy:demo`。
- **Web**：`packages/web/src/locales/zh-CN.ts`、`src/styles/{tokens,theme,layout}.css`、`src/layouts/`、`src/components/`（AppButton、DataTable、FilterBar、EmptyState、ErrorState、AppSkeleton、BrandLockup）、`src/pages/LandingPage.vue`、`WorkbenchPage.vue`、`RulesetDetailPage.vue`、`ReleasesPage.vue`、`router/index.ts`、`main.ts`。
- **API Client**：补齐 `ai.*`、`autopilot.*`、`workbench.batchPreview`、`gate.submit`、`release.*` 的类型化输入输出。
- **Config**：新增 `RULEPILOT_AI_PROVIDER`、`RULEPILOT_AI_BASE_URL`、`RULEPILOT_AI_API_KEY`、`RULEPILOT_AI_MODEL`、`RULEPILOT_DEMO_MODE`、`RULEPILOT_DEMO_TENANT_SLUG`；Workers AI 使用 `AI` 绑定。
- **Contracts**：沿用 `CONTRACTS.md` 的 `cluster_id`、`case_id`、`ruleset_version`、`gate_run_id`、`experiment_id`；TrafficLab 新增出站 `POST /v1/experiments` 适配层，实验创建幂等键由 `ruleset_version + run_id` 派生。
- **Out of Scope**：不新增第 8 种规则原语；不让 AI 直接生产发布；不实现 TrafficLab 统计/分桶算法；不在演示环境调用真实外部系统或保存真实密钥；不重构无关注册、审计与 Delivery 协议。
