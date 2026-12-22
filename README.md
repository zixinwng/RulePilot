# RulePilot

**搜索干预，AI 起草规则，门禁把关上线。**

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Online Demo](https://img.shields.io/badge/Online%20Demo-Live-6D28D9)](https://rulepilot.wangzixin1113.workers.dev)
[![Docs](https://img.shields.io/badge/Docs-quickstart%20%C2%B7%20integration%20%C2%B7%20architecture-2563EB)](docs/quickstart.md)

RulePilot 是开源的 AI 搜索干预规则编排与发布平台：它把 CaseLoop 问题簇、AI 规则建议、批量沙箱回放、冲突分级、质量门禁、双人审批与 TrafficLab 灰度实验连成一条可审计的发布链路。**AI 负责起草与编排，人负责最后一步。**

- **7 种规则原语**：改写、同义词、兜底、加权、降权、置顶、屏蔽
- **20 条/次批量回放**：逐查询对比改前改后与冲突，聚合改善、回归与零结果变化
- **2 人生产发布审批**：双人审批、不能自批，AI 与 Agent Token 不能直接发布生产
- **AGPL-3.0 开源可自托管**：Docker / Node（SQLite）或 Cloudflare Workers（D1）

> 以上为产品能力，不是客户数据；在线演示与文档中的指标均为示例数据。

- 在线演示：<https://rulepilot.wangzixin1113.workers.dev>
- GitHub：<https://github.com/zixinwng/RulePilot>
- 技术文档：[部署与运行](docs/quickstart.md) · [接入与集成](docs/integration.md) · [架构与实现](docs/architecture.md)
- 项目协作：[AGENTS.md](AGENTS.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [CHANGELOG.md](CHANGELOG.md) · [OpenSpec](openspec/)

---

## 如何快速开始

### 30 秒在线体验（免注册）

打开 <https://rulepilot.wangzixin1113.workers.dev>，无需注册即可一键进入完整发布链路：

- **以管理员身份体验**：选择问题簇或异常搜索词 → 生成 AI 候选规则 → 批量回放 → 采纳 → 创建版本 → 提交质量门禁 → 通过后创建灰度实验
- **以审批人身份体验**：切到双人审批视角，批准或驳回待审批版本，走完实验/生产发布流程
- 演示空间使用独立的演示数据与确定性外部系统替身（不发起真实外部请求）；破坏性操作会被只读守卫拦截
- 演示数据按种子版本幂等初始化，不会重复写入；当前种子配置见 `packages/worker/wrangler.jsonc` 的 `[env.demo]`

> 想自己部署？看下面的一行 Docker，或阅读 [部署与运行指南](docs/quickstart.md)。

### 一行 Docker 启动

前置：Docker。无需 Node、pnpm 或 Cloudflare 账号。

```bash
docker build -t rulepilot . && docker run -d --name rulepilot -p 8787:8787 -v rulepilot-data:/data -e RULEPILOT_ENCRYPTION_KEY=$(openssl rand -hex 32) rulepilot
```

打开 <http://localhost:8787>，在登录页选择「首次使用？初始化空间」，**首个初始化空间的用户自动成为空间管理员**。

- `RULEPILOT_ENCRYPTION_KEY` 用于 AES-256-GCM 加密连接器凭据与外部系统令牌，请妥善保存；未配置或不是 32 字节时服务会拒绝启动。
- `/data` 是持久化卷，保存 SQLite 数据库 `rulepilot.db`；容器重建不丢数据。
- 镜像内已构建并托管 Web 运营台与 API；升级后重新构建并启动容器即可。
- 也可直接从源码运行：`pnpm install && pnpm build:web && RULEPILOT_ENCRYPTION_KEY=$(openssl rand -hex 32) pnpm --filter @rulepilot/server start`。完整环境变量与 Cloudflare 部署见 [部署与运行指南](docs/quickstart.md)。

### 第一次使用的 5 分钟路径

1. **初始化空间**：打开 `/login`，选择「初始化空间」，填写空间标识、管理员邮箱与密码并登录。
2. **接入搜索源并建规则集**：在「搜索连接器」新建一个演示数据源（免凭据）或接入 REST JSON / Elasticsearch / OpenSearch；在「规则集」新建规则集并绑定连接器。
3. **选择要修复的问题**：进入「运营工作台」，从 CaseLoop 问题簇或手动输入异常搜索词出发；没有外部系统时可直接使用异常搜索词与人工精细干预。
4. **审阅 AI 建议并批量回放**：生成 7 原语候选规则，查看推荐原因与置信度；低置信度建议必须显式确认。对代表查询做批量回放，一次最多 20 条，查看改善/回归/零结果变化与冲突。
5. **门禁、审批与发布**：勾选候选规则并采纳 → 创建不可变版本 `rp-<slug>-v<seq>` → 提交 QueryJudge 门禁 → 提交审批并由另一位审批人批准 → 发布到 TrafficLab 灰度实验或生产。需要立即合规拦截时，在「全局黑名单」走 `gb-v<seq>` 紧急快通道。

> 没有配置 AI 提供方时，人工 7 原语抽屉、沙箱预览、发布审批与黑名单仍然可用；AI 能力配置后自动开启。详见 [接入与集成指南](docs/integration.md)。

---

## 为什么选择我们

### 搜索干预，不该靠人工逐条改和事后观察

| 你现在的困境 | RulePilot 怎么做 | 你会得到 |
| --- | --- | --- |
| **问题簇到规则全靠人工翻译**：运营要逐条读 CaseLoop 案例、手写同义词或置顶规则，慢且口径不一 | 从问题簇或异常搜索词生成 7 原语候选规则，附推荐原因与置信度；低置信建议必须人工确认 | AI 起草、人工复核，规则可追溯到来源问题簇 |
| **单条预览看不出整体回归**：改完一个查询看似变好，同一批问题查询可能已有其他词被误伤 | 一次批量回放最多 20 个查询，逐查询给出改前/改后差异、冲突与聚合指标 | 改善数、回归数、零结果变化、平均延迟一页看清 |
| **改完直接上线，风险靠事后看**：没有门禁、没有审批、没有回滚记录，一次误操作就可能影响线上搜索 | 不可变版本先过 QueryJudge 门禁，再经双人审批与 TrafficLab 灰度实验；失败可回滚，合规风险走紧急黑名单 | 可回放、可门禁、可回滚、有审计的发布链路 |

### 和现有做法相比

| 维度 | 人工改规则 | 自建脚本 | RulePilot |
| --- | --- | --- | --- |
| **单次修复周期** | 逐条手写，小时到天 | 脚本临时改，口径不稳 | AI 起草 + 批量回放，分钟级 |
| **规则可解释** | 靠文档和记忆 | 脚本逻辑难追溯 | 7 原语 + 原因与置信度 |
| **风险控制** | 改完直接上线 | 缺少门禁与审批 | 冲突分级 + 门禁 + 双人审批 |
| **回滚与审计** | 靠备份和人工记录 | 自行实现 | 不可变版本 + 回滚 + 审计日志 |
| **外部系统联动** | 人工搬运 | 点对点脚本 | CaseLoop / QueryJudge / TrafficLab + Delivery API |

> 同样的搜索问题，RulePilot 把一次修复变成可回放、可门禁、可回滚的发布。

### 为什么 AI 起草也可以被检验

我们不要求你直接相信 AI，而是让每一步都可回放、可门禁、可回滚：

1. **批量沙箱回放 · 改前改后逐条对比**：每次规则变更先在确定性沙箱回放，改善与回归查询都列出来，不靠体感判断。
2. **冲突分级 · 阻塞与警告分开处理**：规则保存前校验结构、正则安全与冲突；互斥改写、置顶/屏蔽矛盾、坑位抢占、非法正则等阻塞冲突不允许发布。
3. **质量门禁 · QueryJudge 通过才放行**：版本可提交 QueryJudge 门禁，用排序质量分与退化查询检查；租户可开启「生产发布必须通过质量门禁」。
4. **审批与回滚 · 不可变版本，可追溯**：每个版本不可变并记录审计；生产发布默认需要双人审批，AI 与 Agent Token 不能批准、不能直接发布生产、不能回滚生产版本。

此外还有几条硬约束：

- 低置信度（默认 `< 0.6`）建议必须明确确认才能采纳，禁止静默落库。
- 所有 AI 输出与人工规则共用同一套 schema、ReDoS 检查与冲突检测。
- 全局敏感黑名单执行优先级永远高于 `pin` / `boost` / `fallback`，独立版本 `gb-v<seq>` 立即生效并支持恢复历史版本为新版本。
- 连接器凭据与外部系统令牌使用 AES-256-GCM 加密，接口永不回显明文；API Token 只存哈希、按最小权限 Scope 签发。
- 沙箱与 SearchGateway 共享同一套执行语义与黄金测试向量，规则行为可复现。

### 适用场景

- 搜索 / 推荐运营的 Badcase 治理：从问题簇到可上线规则版本
- 用 AI 预起草规则，把人工集中在低置信度与高风险判断
- 发布前回归验证与门禁：每次规则发布跑批量回放与 QueryJudge 检查
- 合规与紧急风控：敏感词、商品、店铺、品类的秒级全局屏蔽
- 多租户 SaaS 或企业内部平台：自托管、角色权限、审计与开放 API/MCP

---

## 产品能力全景

### 三步完成一次搜索干预发布

1. **选择要修复的问题**：从 CaseLoop 问题簇或异常搜索词出发，看到影响范围与代表查询。
2. **审阅 AI 建议并批量回放**：7 原语候选规则附原因与置信度，一次对比最多 20 个查询。
3. **门禁、审批与实验**：不可变版本通过 QueryJudge 门禁与人工审批，再创建 TrafficLab 灰度实验。

### 改前改后，一页看清

- **聚合结果**：零结果查询、命中查询、退化查询的改前/改后对比，以及改善/回归/无变化查询数与平均耗时。
- **逐查询下钻**：每个数字都能下钻到回放明细、规则命中与冲突提示。
- **示例数据**：演示中的指标（如零结果查询 8→0、命中查询 246→252、退化查询 3→0）均为示例数据，不代表客户业绩。

### 四种人机分工，按场景选择

| 场景 | 模式 | 人工介入 | 怎么跑 |
| --- | --- | --- | --- |
| 日常修复，要快且可审计 | **自动编排**（默认） | 只审批生产发布 | AI 起草规则 → 冲突校验 → 批量回放 → 创建版本 → 提交门禁；生产发布仍需人工审批 |
| AI 置信度不足或新类目 | **AI 建议 + 人工采纳** | 低置信必须确认 | 候选规则附原因与置信度，低置信只能由人确认后写入草稿 |
| 复杂规则需要精细控制 | **人工精细干预** | 逐条编写与预览 | 使用 7 原语抽屉与快速置顶/降权/屏蔽，仍走同一套回放、门禁与审批 |
| 合规风险需要立即拦截 | **紧急黑名单** | 安全运营操作 | 独立的 `gb-v<seq>` 全局黑名单版本，不等常规发布流程，立即生效并留下审计记录 |

所有模式共用同一套不可变版本、审计与回滚约束。

### 按用户价值组织的完整能力

- **从问题到规则**：CaseLoop 问题簇拉取与 `cluster.handoff` 入站；异常搜索词生成；Workers AI 或 OpenAI 兼容提供方；候选规则原因、置信度、来源追溯与输出安全校验；7 原语手工抽屉与快速干预。
- **先验证再发布**：单条/批量确定性沙箱；改前/改后 Diff；冲突分级；失败查询重试；演示数据源、REST JSON、Elasticsearch、OpenSearch 连接器与字段映射；商品选择器避免手抄 ID。
- **可管制的发布链路**：不可变 `rp-<slug>-v<seq>` 版本；QueryJudge 门禁提交、回写与手动刷新；双人审批与自批拦截；TrafficLab 真实 `POST /v1/experiments` 创建（幂等键）；实验结果 `rollout` / `rollback` 消费；手动回滚；租户门禁/审批开关。
- **紧急风控快通道**：查询词、商品、店铺、品类四维黑名单；强制原因（≥5 字符）；历史版本列表与「基于历史快照生成新版本」恢复；SearchGateway 缓存失效通知与一键测试。
- **可恢复的自动编排**：`autopilot.*` 从生成、校验、批量回放、等待人工采纳、创建版本、提交门禁到创建实验逐步记录，可继续、刷新门禁、重试与取消；门禁回调自动续跑。
- **可观测与治理**：只追加审计日志与筛选；5 种角色（空间管理员 / 审批人 / 安全运营 / 运营人员 / 只读访客）；Scoped API Token；外部系统集成健康检查；演示空间只读守卫。
- **嵌入研发与发布流程**：Delivery API（规则版本与黑名单编译信封、ETag/304、缓存头）；HMAC 签名 Webhook；`rp` CLI；`rulepilot-mcp` 8 个工具（stdio / HTTP）；`@rulepilot/api-client` 类型化客户端。
- **运营台体验**：公开落地页 `/` 与 AI 修复驾驶舱 `/workbench`；规则集、全局黑名单、质量门禁、发布审批、发布历史、搜索连接器、系统集成、API 令牌、审计日志共 9 个页面组；Element Plus 壳层、明暗主题、响应式与 WCAG AA 守卫；全量文案单一来源。

---

## 如何融入研发流程

```text
CaseLoop 问题簇
      │  拉取 / cluster.handoff
      ▼
RulePilot ── AI 起草 ── 冲突校验 ── 批量沙箱回放 ── 不可变版本
      │                                      │
      │                                      ├── QueryJudge 质量门禁（异步回调 / 手动刷新）
      │                                      ├── 人工审批（默认双人，不能自批）
      │                                      └── TrafficLab 灰度实验（真实创建，幂等）
      ▼
Delivery API / Webhook ── SearchGateway 执行（规则版本 + 全局黑名单缓存失效）
      │
      └── 发布结果与回滚事件回写 CaseLoop
```

- **运营台**：运营、审批人与安全运营在同一套页面完成问题选择、AI 采纳、回放、门禁、审批与黑名单操作。
- **CI / CLI**：`rp validate`、`rp simulate`、`rp gate submit`、`rp approval request` 等命令可直接放进脚本；Action 目录与运营台共用同一后端。
- **Agent / MCP**：`rulepilot-mcp` 暴露 8 个工具，Agent Token 受 `mcp:agent` Scope 约束，不能审批、不能直接发布生产、不能回滚生产版本。
- **独立降级**：只部署 RulePilot + SearchGateway 也能闭环（演示连接器提供基线数据）；缺 CaseLoop 时手输来源，缺 QueryJudge 时走人工审批，缺 TrafficLab 时人工回滚，缺 SearchGateway 时黑名单仍即时生效并依赖 5 秒短 TTL 刷新。
- 接口、字段、Webhook 与 CLI/MCP 细节见 [接入与集成指南](docs/integration.md)。

---

## 部署、数据与开源

| 能力 | 说明 |
| --- | --- |
| **部署形态** | Docker（单容器托管 Web + API）、Node 22 自部署（SQLite，web dist 由同一进程托管）、Cloudflare Workers（D1 + Workers AI + 静态资源 `assets`） |
| **数据归属** | 可完全自托管，数据保存在自己的 SQLite / D1 中；调用哪个模型服务由你配置，不向第三方发送无关数据 |
| **凭证安全** | 连接器凭据与外部系统令牌 AES-256-GCM 加密落库，接口只返回是否已配置；API Token 仅存哈希；会话 Cookie `HttpOnly` + `SameSite=Lax` |
| **租户与审计** | 所有业务表按 `tenant_id` 隔离；审计日志只追加并带数据库触发器防改删；角色权限与 Scope 在服务端强制校验 |
| **演示空间** | 独立 D1 与只读守卫，预置问题簇、七类规则、黑名单、通过/失败门禁与实验中/生效版本；外部系统使用确定性替身 |
| **许可证** | 仓库根与核心服务端为 AGPL-3.0-or-later，另可联系维护者获取商业双许可；`api-client` / `cli` / `mcp` 包为 MIT |

部署步骤、环境变量、Cloudflare 配置与已知限制见 [部署与运行指南](docs/quickstart.md) 和 [架构与实现说明](docs/architecture.md)。

---

## 常见问题

<details>
<summary><strong>AI 会直接发布生产吗？</strong></summary>

不会。AI 负责起草与编排，生产发布需要人工审批角色批准并受双人审批守卫约束；Agent Token 不能批准、直接发布生产或回滚生产版本。低置信度建议还必须由人显式确认后才能写入草稿。

</details>

<details>
<summary><strong>支持哪些规则类型？</strong></summary>

覆盖 7 种规则原语：改写（`rewrite`）、同义词扩展（`synonym`）、兜底（`fallback`）、加权（`boost`）、降权（`bury`）、置顶（`pin`）、屏蔽（`block`）；所有规则共用同一套编译、冲突校验与确定性执行语义。

</details>

<details>
<summary><strong>怎么避免误伤其他查询？</strong></summary>

保存前做冲突分级，发布前用最多 20 个查询做批量沙箱回放，再经 QueryJudge 门禁；出现回归可回滚到上一稳定版本，紧急风险可先走全局黑名单。

</details>

<details>
<summary><strong>怎么和现有系统对接？</strong></summary>

提供 Delivery API 与 Webhook：SearchGateway 拉取生效规则版本与黑名单，QueryJudge 回传门禁结论，TrafficLab 接收实验创建并回传实验结论，CaseLoop 同步问题簇与发布/回滚结果。另有 `rp` CLI、`rulepilot-mcp` 与 `@rulepilot/api-client`。详见 [接入与集成指南](docs/integration.md)。

</details>

<details>
<summary><strong>数据存在哪里？</strong></summary>

可完全自托管：Docker / Node 使用本地 SQLite，Cloudflare Workers 使用 D1；连接器凭据使用 AES-256-GCM 加密，审计日志只追加。调用哪个大模型由你配置（Workers AI 或 OpenAI 兼容接口）。

</details>

<details>
<summary><strong>需要什么依赖才能跑起来？</strong></summary>

最快用 Docker 一行启动；也可以 Node `>=22.12` + pnpm `10.30.3` 从源码运行；云端可部署到 Cloudflare Workers + D1，`v*` tag 会自动触发 Demo 部署流水线。完整说明见 [部署与运行指南](docs/quickstart.md)。

</details>

<details>
<summary><strong>AGPL-3.0 对公司内部使用有影响吗？</strong></summary>

内部自托管使用通常不受限制；如果你要把它作为服务对外提供或修改后分发，需要遵循 AGPL 的开源要求。有闭源商业产品集成等需求可以联系维护者获取商业许可。

</details>

<details>
<summary><strong>演示环境能体验什么？</strong></summary>

演示空间预置问题簇、规则集、门禁与发布记录，可用管理员和审批人两种角色免注册走完整链路；演示空间只读，外部系统为确定性替身，数据不做真实外部调用。当前项目处于早期开源阶段，欢迎先在演示环境体验并在 GitHub 提反馈。

</details>

---

## 文档与资源

- [部署与运行指南](docs/quickstart.md)：Docker、Node 自部署、环境变量、Cloudflare Workers/D1、Demo 部署、CI/CD 与发布
- [接入与集成指南](docs/integration.md)：Action 目录、认证与 Scope、Delivery API、Webhook、连接器、AI、CLI、MCP 与客户端
- [架构与实现说明](docs/architecture.md)：架构总览、7 原语与执行管线、冲突、发布状态机、黑名单、自动编排、数据模型、UI 与已知限制
- [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [协作约定](AGENTS.md) · [OpenSpec 规格与变更](openspec/)

## License

本项目以 **GNU Affero General Public License v3.0-or-later（AGPL-3.0-or-later）** 发布，全文见 [LICENSE](LICENSE)。Copyright (c) 2026 RulePilot contributors。

本项目同时提供商业双许可：如果你希望在不适用 AGPL-3.0 条款的场景（如闭源商业产品）中使用本项目，请联系项目维护者获取商业授权。贡献者约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。
