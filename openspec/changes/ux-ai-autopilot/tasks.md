# Tasks

> **TDD 纪律**：每个实现条目必须先写失败测试（Red）并确认失败原因，再写最小实现（Green），最后做必要局部重构（Refactor）并复跑测试、类型检查与构建。
> **范围**：阶段 1 已实施 RulePilot 后端、`api-client` 与 Cloudflare 演示能力（AI 提供方/规则生成、批量预览、自动编排、真实 TrafficLab 实验、CaseLoop `cluster.handoff`、Demo 环境）；阶段 2 的 Web 壳层、AI 驾驶舱、完整发布链路、公开落地页与文案/主题守卫已实施。
> **契约**：跨项目字段以 `CONTRACTS.md` 为准，禁止新增 `release_version`、`linked_exp_id`、`evaluation_run_id` 等同义字段。

## 0. 文档与基线

- [x] 0.1 生成 `proposal.md`、`design.md`、`specs/` 与 `tasks.md`，覆盖 AI 生成、自动编排、Demo、AI 驾驶舱、壳层设计系统、落地页与文案守卫。
- [x] 0.2 运行 `openspec validate ux-ai-autopilot --strict` 并通过。
- [x] 0.3 在 `apply` 开始前确认 `rulepilot-mvp` 的归档/合并状态，避免与既有 `workbench-and-admin-ui` 规格重复。

## 1. AI 提供方与规则生成

### 1.1 提供方抽象

- [x] 1.1.1 先写 `AiProvider` 契约测试：Workers AI 绑定选择、OpenAI 兼容回退、显式覆盖优先级、未配置返回 `ai_not_configured`。
- [x] 1.1.2 实现 `packages/core/src/ai/provider.ts`、`workers-ai.ts`、`openai.ts`，统一 20s 超时、一次网络/5xx 重试与结构化输出解析。
- [x] 1.1.3 先写超时、非法 JSON、5xx、空响应测试，再实现 `ai_timeout`、`ai_invalid_response`、`upstream_error` 映射。
- [x] 1.1.4 在 `packages/worker` 注入 `AI` 绑定；在 `packages/server` 注入 OpenAI 兼容配置；补充 `.dev.vars.example` 与 `AGENTS.md` 环境变量说明。

### 1.2 建议生成与安全校验

- [x] 1.2.1 先写 `ai.suggestRules` 契约测试：问题簇来源、异常词来源、`source_cluster_id` / `source_case_id` / `source_query` 追溯、7 原语白名单。
- [x] 1.2.2 实现提示词组装与预算裁剪：问题簇标题、根因、代表查询、支持案例；超限确定性截断并返回 warning。
- [x] 1.2.3 先写输出安全测试：非法原语、缺失 reason、超长 payload、危险 regex、提示词注入文本，再实现 `ai/safety.ts` 与 Zod 校验。
- [x] 1.2.4 先写置信度测试：`0..1` 边界、`0.6` 阈值、`needs_review`、低置信度确认标记，再实现置信度归一与复核状态。
- [x] 1.2.5 新增 `ai_suggestions` 表与迁移测试（租户隔离、状态流转、不存完整提示词），再实现 schema 与持久化。
- [x] 1.2.6 先写 `ai.acceptSuggestion` 事务测试：部分失败不落库、重复采纳幂等、`source_*` 保留、冲突返回，再实现采纳逻辑。
- [x] 1.2.7 先写 RBAC 与审计测试：`viewer` / `safety_operator` 禁止、审计不含密钥与完整提示词，再接入 Action 注册表与审计。

## 2. 批量沙箱与自动编排

### 2.1 多词批量回放

- [x] 2.1.1 先写 `workbench.batchPreview` 契约测试：1–20 查询、重复查询去重、逐查询 diff、聚合 summary、`simulated_mode`。
- [x] 2.1.2 抽取 `workbench.searchPreview` 的预览与 diff 逻辑为共享函数，再实现 `batchPreview`，禁止复制排序语义。
- [x] 2.1.3 先写部分失败测试：单查询失败继续执行并返回 `failures[]`，全部失败才整体报错，再实现错误聚合。
- [x] 2.1.4 先写边界测试：0、21、空白查询、超长查询、`top_k` 越界，再实现输入校验与字段错误。

### 2.2 编排状态机

- [x] 2.2.1 先写 `autopilot_runs` 表与迁移测试（租户隔离、步骤 JSON、幂等键），再实现 schema、迁移与 store。
- [x] 2.2.2 先写状态机测试：`queued → generating → validating → previewing → awaiting_adoption` 的正常路径与每个失败分支。
- [x] 2.2.3 实现 `autopilot.start`：生成、校验、批量预览、持久化步骤耗时与错误；`blocking` 冲突停在 `validation_failed`。
- [x] 2.2.4 先写重复启动测试：同 `ruleset_id + source + actor` 返回既有运行，再实现幂等运行键。
- [x] 2.2.5 先写采纳检查点测试：勾选子集、低置信度确认、零选择、取消运行，再实现 `autopilot.continue` 的采纳步骤。
- [x] 2.2.6 先写版本创建测试：调用既有 `release.create`、保存 `preview_snapshot`、版本冲突停在 `version_failed`，再实现版本步骤。
- [x] 2.2.7 先写 `autopilot.get` / `autopilot.list` 测试：步骤状态、耗时、错误、跨租户 404，再实现查询 Action。
- [x] 2.2.8 先写审计测试：start、adopt、version、gate、experiment、retry、cancel 全生命周期，再接入审计。

### 2.3 QueryJudge 门禁恢复

- [x] 2.3.1 先写门禁提交测试：由批量预览生成 queries、`fast_llm` / `hybrid_async`、保存 `gate_run_id`、状态进入 `waiting_gate`。
- [x] 2.3.2 先写 `gate.completed` 回调测试：按 `ruleset_version` 与 `gate_run_id` 找回运行，`pass` 恢复、`fail` / `inconclusive` 停止。
- [x] 2.3.3 实现回调恢复与 `autopilot.continue` 手动查询门禁结果，处理回调丢失与重复回调幂等。
- [x] 2.3.4 先写未连接 QueryJudge 测试：返回 `integration_not_configured`，版本保留可人工提交。

## 3. TrafficLab 真实实验与发布链路

### 3.1 实验创建适配层

- [x] 3.1.1 先写 `POST /v1/experiments` 契约测试：请求字段、`Authorization`、`Idempotency-Key`、10s 超时、成功响应必须含 `experiment_id`。
- [x] 3.1.2 实现 `packages/core/src/integrations/trafficlab.ts`，支持 5xx/超时一次幂等重试，4xx 不重试。
- [x] 3.1.3 先写失败测试：缺失 `experiment_id`、网络错误、4xx、未配置链接，再实现错误映射且不写本地实验 ID。
- [x] 3.1.4 先写成功测试：返回 `experiment_id` 后才更新 `linked_experiment_id`、`target='trafficlab'` 并通知 CaseLoop。
- [x] 3.1.5 改造 `release.publish` 的 `trafficlab` 分支：移除本地空壳实验分支，调用方不得伪造 `experiment_id`；仅 Demo 替身可返回 `exp_demo_<seq>`。

### 3.2 发布一致性与人工守卫

- [x] 3.2.1 先写一致性测试：上游成功但本地事务失败时记录 `local_transition_failed`，重试不重复创建实验。
- [x] 3.2.2 先写守卫测试：自动编排不能生产发布、Agent Token 不能审批、双人审批与 QJ 门禁仍生效。
- [x] 3.2.3 先写发布链路页面契约测试：创建版本、提交门禁、审批、发布实验/生产、失败原因展示。

## 4. Cloudflare 演示环境

### 4.1 环境与状态

- [x] 4.1.1 新增 `packages/worker/wrangler.jsonc`：`[env.demo]` 独立 D1、`AI` 绑定、`RULEPILOT_DEMO_MODE`、演示租户 slug、AI 提供方变量；补充 `deploy:demo` 脚本与文档。
- [x] 4.1.2 先写 `GET /api/demo/status` 测试：开启/关闭、字段白名单、无密钥、无会话数据，再实现状态接口。
- [x] 4.1.3 先写双角色演示账号测试：`tenant_admin` 与 `approver`、仅 demo 租户有效、短会话过期，再实现演示成员。
- [x] 4.1.4 先写 `POST /api/demo/session` 测试：角色枚举、demo 关闭 404、响应不含密码/Token、短会话，再实现快捷登录。

### 4.2 种子与隔离

- [x] 4.2.1 先写幂等播种测试：首次创建、二次跳过、失败回滚不写标记。
- [x] 4.2.2 实现 `demo/seed.ts`：Demo 连接器、规则集、3 个问题簇、覆盖 7 原语的规则、`gb-v1`、通过/失败门禁、active/experiment 版本。
- [x] 4.2.3 先写破坏性操作矩阵测试：设置、Token、连接器、链接、黑名单写、生产发布全部 `403 demo_read_only`。
- [x] 4.2.4 实现 `demo/guard.ts` 并在 Action 分发层接入，保留安全演示写入。
- [x] 4.2.5 先写出站替身测试：CaseLoop / QueryJudge / TrafficLab / SearchGateway 的 `fetch` 不被真实调用，响应带 `demo_simulated: true`。
- [x] 4.2.6 实现确定性替身并接入演示问题簇、门禁与 `exp_demo_<seq>` 实验。
- [x] 4.2.7 先写跨租户隔离测试：读取他租户资源 404、不能创建 Delivery Token、审计仅含 demo。

## 5. Web 壳层与设计系统

### 5.1 令牌、主题与 Element Plus

- [x] 5.1.1 引入 Element Plus 与 `tokens.css` / `theme.css` / `layout.css`；先写主题令牌完整性测试，再迁移 `main.ts`。
- [x] 5.1.2 先写 `theme.test.ts`：明暗关键色对 WCAG 对比度（正文 ≥4.5:1、大字/边界 ≥3:1）、主题变量完整性，再实现主题。
- [x] 5.1.3 实现明暗切换、系统偏好、`localStorage` 持久化与首屏内联脚本，先写无闪烁与持久化测试。
- [x] 5.1.4 逐页替换硬编码颜色/间距为令牌；全部迁移后删除旧 `styles.css` 中的重复样式。

### 5.2 壳层与原语

- [x] 5.2.1 先写 `AppShell` 契约测试：56px 顶栏、`BrandLockup`、主操作、主题切换、令牌入口、用户菜单。
- [x] 5.2.2 先写侧栏测试：220px、`运行` / `资产` / `AI` / `设置` 分组、`inset 2px` 激活线、角色过滤、折叠持久化。
- [x] 5.2.3 先写三断点测试：≥1280 全栏、768–1279 图标栏 + 抽屉、<768 顶部抽屉；抽屉焦点陷阱、`Esc`、`aria-modal`。
- [x] 5.2.4 先写 `DataTable` 测试：加载/空态互斥、移动端卡片、排序与筛选插槽，再实现组件。
- [x] 5.2.5 先写 `AppButton` 测试：变体、危险操作二次确认、同屏唯一实心主按钮检查，再实现组件。
- [x] 5.2.6 实现 `PageHeader`、`FilterBar`、`EmptyState`、`ErrorState`、`AppSkeleton` 并替换页面内重复实现。
- [x] 5.2.7 先写可访问性测试：键盘焦点、live region、减少动效、语义地标，再补齐实现。

## 6. AI 驾驶舱与发布链路页面

- [x] 6.1 先写驾驶舱入口测试：默认 AI 视图、问题簇选择、异常词输入、无 AI / 无 CaseLoop 状态。
- [x] 6.2 先写建议卡片测试：类型、摘要、置信度、原因、来源、低置信度确认、技术详情折叠。
- [x] 6.3 先写对比测试：单查询、批量、逐查询切换、部分失败、`simulated_mode`。
- [x] 6.4 先写一键采纳与时间线测试：采纳 → 版本 → 门禁 → 实验的成功、失败、未连接状态，禁止伪造实验 ID。
- [x] 6.5 保留并回归人工抽屉与快速置顶/降权/屏蔽/紧急黑名单，明确标注为次要控制。
- [x] 6.6 先写版本、门禁、审批、发布实验/生产的页面契约测试，再接入 `api-client` 类型化 Action。
- [x] 6.7 先写状态与韧性测试：骨架、空态、错误重试、只读角色、保留未保存草稿。
- [x] 6.8 先写响应式测试：桌面三区、平板堆叠/抽屉、移动单列 + 粘性主操作。

## 7. 落地页、文案与守卫

### 7.1 公开落地页

- [x] 7.1.1 先写路由测试：`/` 未登录可访问、认证用户可返回控制台、`/workbench` 未登录仍跳转登录。
- [x] 7.1.2 实现 `LandingPage.vue`：英雄区、三步交互演示、能力概览、信任说明、响应式布局。
- [x] 7.1.3 先写 Demo 入口测试：状态开启显示双角色、关闭/失败降级、进入后返回落地页，再实现入口。
- [x] 7.1.4 确保落地页不展示虚构指标、真实租户数据或密钥。

### 7.2 文案单一来源与术语守卫

- [x] 7.2.1 新建 `packages/web/src/locales/zh-CN.ts`，按域分组迁移现有 `i18n/messages.ts` 文案并补齐新页面键。
- [x] 7.2.2 先写 `terminology.test.ts`：`.vue` 中文扫描、禁用词、缺失键、路由标题、错误码文案，再迁移全部页面。
- [x] 7.2.3 清除「姐妹系统」、裸枚举/字段、原始 JSON、中英混杂与未解释缩写；技术字段统一收进「技术详情」。
- [x] 7.2.4 先写错误文案映射测试：`conflict_blocking`、`gate_not_passed`、`integration_not_configured`、`ai_not_configured`、`ai_timeout`、`demo_read_only`。
- [x] 7.2.5 删除旧 `i18n/messages.ts` 或改为兼容导出，确保不存在第二份文案源。

## 8. 回归与验收

- [x] 8.1 运行 `pnpm -r typecheck`，确保新增 Action、迁移与前端类型通过。
- [x] 8.2 运行 `pnpm test`，确保 Core、Worker、Server、Web、API Client 与边界夹具全绿。
- [x] 8.3 运行 `pnpm --filter @rulepilot/web test`，确认驾驶舱、壳层、文案与主题守卫全绿。
- [x] 8.4 运行 `pnpm check:client-boundary`，确认 Web 未绕过 `api-client` 直连 Core。
- [x] 8.5 运行 `pnpm build:web`，确认 Element Plus、主题与落地页构建成功。
- [ ] 8.6 在 Demo 环境手工走通：落地页 → Demo 登录 → 选问题簇 → AI 建议 → 批量预览 → 采纳 → 版本 → 门禁通过 → `exp_demo_<seq>` → 切换审批人。
- [x] 8.7 运行 `openspec validate ux-ai-autopilot --strict`，并在归档前确认规格与实现一致。
- [x] 8.8 更新仓库 `AGENTS.md` 的目录、技术栈、环境变量与常用命令，保持项目地图准确。
