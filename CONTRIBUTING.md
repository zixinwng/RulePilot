# Contributing to RulePilot

感谢你关注 RulePilot！欢迎通过 GitHub Issues 反馈问题、提出需求，或提交 Pull Request。参与贡献前请先阅读 [README](README.md)、[AGENTS.md](AGENTS.md) 与 [OpenSpec](openspec/) 中的规格与变更。

## 开发环境

- Node `>=22.12`
- pnpm `10.30.3`（`corepack enable` 或按仓库 `packageManager` 安装）
- 可选：Docker（验证镜像构建）、Cloudflare 账号（验证 Worker 部署）

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm check:client-boundary
pnpm build:web
```

首次本地运行可使用 Demo 数据源，无需配置外部系统：

```bash
RULEPILOT_ENCRYPTION_KEY=$(openssl rand -hex 32) pnpm --filter @rulepilot/server start
```

完整部署与开发说明见 [部署与运行指南](docs/quickstart.md)。

## 分支与提交

- 请从最新 `main` 创建独立特性分支或 Git Worktree 后开发，不要直接修改 `main`。
- 保持改动聚焦，避免顺手重构无关代码；任务失败或验证未通过时不要使用 `git reset --hard` 销毁现场。
- Commit message 建议使用 Conventional Commits 风格，例如：
  - `feat(core): add batch preview summary metrics`
  - `fix(web): keep low-confidence confirmation in workbench`
  - `docs: split technical docs from README`
- 不要提交密钥、`.env`、`.dev.vars`、本地数据库（`data/`）或构建产物。

## 开发工作流

### 1. 需求与架构变更走 OpenSpec

新需求、协议变更或架构调整请按 [AGENTS.md](AGENTS.md) 的 OpenSpec 流程推进：探索 → 提案与增量规格 → 按任务清单实施 → 验收后合并规格并归档。`openspec/specs/`、当前源码与测试是事实来源；`openspec/changes/archive/` 仅用于追溯，不作为新功能开发依据。

### 2. TDD 与证据优先

- 修改行为前先写失败测试（Red），确认失败原因，再写最小实现通过（Green），最后做必要重构（Refactor）。
- 缺陷修复请附最小复现测试；协议、状态机、权限、加密、冲突检测等高风险逻辑必须有契约测试。
- 提交前运行相关测试与类型检查，并在 PR 描述中附上实际执行的命令与结果；不要只写「已测试」。

常用测试命令：

```bash
pnpm test                                   # 全 workspace 测试 + 客户端边界夹具
pnpm typecheck
pnpm --filter @rulepilot/core test          # 规则、冲突、发布、门禁、集成、AI、自动编排、Demo
pnpm --filter @rulepilot/server test        # Node 宿主与静态托管
pnpm --filter @rulepilot/api-client test
pnpm --filter @rulepilot/worker test
pnpm --filter @rulepilot/web test           # Vue 页面契约、主题对比度与术语守卫
pnpm check:client-boundary
pnpm build:web
```

规则执行语义变更必须同步更新 `packages/core/test/fixtures/runtime-golden-vectors.json` 相关黄金向量（若行为变更已获规格确认），保持沙箱与 SearchGateway 语义一致。

### 3. 工程约束

- **客户端边界**：`packages/web`、`packages/cli`、`packages/mcp` 只能通过 `@rulepilot/api-client` 访问后端，不得绕过它直接 import `@rulepilot/core` 的服务端实现（共享类型与 `core/client` 纯函数除外）。CI 执行 `pnpm check:client-boundary` 与 `scripts/test`。
- **共享 UI Kit**：`packages/web/src/ui-kit/` 由工作区上级 `_shared/ui-kit/` 通过 `_shared/sync-ui-kit.mjs` 单向生成，**禁止在本仓库手动编辑**。需要调整公共壳层、Token 或通用展示原语时，请在 `_shared/ui-kit/` 修改后同步：

  ```bash
  node ../_shared/sync-ui-kit.mjs --target "$(pwd)"
  node ../_shared/sync-ui-kit.mjs --check --target "$(pwd)"
  ```

- **前端文案**：用户可见文案统一放入 `packages/web/src/locales/zh-CN.ts`，`.vue` 中不要硬编码中文；新增页面/导航需同步标题与文案 key，确保 `terminology.test.ts` 通过。
- **主题与对比度**：调整颜色令牌、状态色或组件样式时，确保 `theme.test.ts`、`themeContrast.test.ts` 通过（WCAG AA）。
- **安全**：连接器凭据与外部系统令牌必须加密保存且永不回显；Token 仅存哈希；生产发布、审批与回滚保持人工守卫，不引入绕过路径。
- **文档**：对外能力、接口、环境变量、部署步骤或架构变化时，同步更新 [README](README.md)、[docs/](docs/) 与 [CHANGELOG](CHANGELOG.md)（Unreleased 段）；新增/删除 Markdown 相对链接时请检查文件与锚点有效，不要添加指向不存在文档的链接。

## Pull Request 检查清单

- [ ] 已从最新 `main` 切出独立分支
- [ ] 新行为有失败测试 → 通过测试的验证记录
- [ ] `pnpm test`、`pnpm typecheck`、`pnpm check:client-boundary`、`pnpm build:web` 通过
- [ ] 涉及前端时通过 `@rulepilot/web` 测试与 UI Kit 零漂移校验
- [ ] 涉及规格/架构时已更新 OpenSpec 变更与相关文档
- [ ] 未提交密钥、本地数据或无关格式化改动

## 许可证与贡献授权

- 仓库根及 `packages/core`、`packages/server` 采用 **AGPL-3.0-or-later**；`packages/api-client`、`packages/cli`、`packages/mcp` 采用 **MIT**。
- 提交 Pull Request 即表示你确认有权按对应包的许可证授权你的贡献，并同意项目维护者按现有许可（包括商业双许可安排）分发该贡献。
- 如有疑问或安全相关报告，请通过 GitHub Issues 联系维护者；请勿在公开 Issue 中粘贴密钥、Token 或用户数据。
