# 部署与运行指南

本文覆盖 RulePilot 的在线演示、Docker / Node 自部署、Cloudflare Workers 部署、环境变量、首次空间初始化、Demo 环境、本地开发与 CI/CD。产品介绍见 [README](../README.md)，接口与集成见 [接入与集成指南](integration.md)，实现细节见 [架构与实现说明](architecture.md)。

## 在线演示

官方演示地址：<https://rulepilot.wangzixin1113.workers.dev>

- 落地页 `/` 无需登录，可查看产品介绍与发布流程示例。
- 点击「以管理员身份体验」或「以审批人身份体验」，通过 `POST /api/demo/session` 创建 2 小时短会话并进入 `/workbench`，不在浏览器暴露演示密码。
- 演示空间预置问题簇、7 原语规则、全局黑名单、通过/失败门禁样例、`active` 与 `published_experiment` 版本、`pending_approval` 版本，以及 CaseLoop / QueryJudge / TrafficLab / SearchGateway 替身。
- 演示空间拦截租户设置、Token、连接器、外部系统链接、全局黑名单写操作、发布生产与所有 `.delete` 动作，统一返回 `403 demo_read_only`。
- 演示数据按 `RULEPILOT_DEMO_SEED_VERSION` 幂等初始化；首次访问或种子版本变化时补齐缺失数据，不重复插入已存在记录。
- 演示环境的 AI 由 `[env.demo]` 配置的 Workers AI 提供；CaseLoop / QueryJudge / TrafficLab / SearchGateway 使用确定性替身，不发起真实外部请求。

演示配置位于 `packages/core/src/demo/config.ts`（演示角色、账号与默认种子版本）和 `packages/core/src/demo/seed.ts`（演示数据）。公开演示模式当前以 Worker `[env.demo]` 为准；Node 宿主不会自动启用演示标志与演示会话入口。

## 一行 Docker 启动

前置：Docker。仓库内置 `Dockerfile`，镜像内完成 `pnpm --filter @rulepilot/web build`，Node 宿主在同一端口托管静态 Web 与 API。

```bash
docker build -t rulepilot . && docker run -d --name rulepilot -p 8787:8787 -v rulepilot-data:/data -e RULEPILOT_ENCRYPTION_KEY=$(openssl rand -hex 32) rulepilot
```

打开 <http://localhost:8787>。

- 数据持久化：容器内 `RULEPILOT_DB_PATH=/data/rulepilot.db`，`/data` 声明为卷；容器重建后挂载同一 `rulepilot-data` 卷即可保留数据。
- 主密钥：`RULEPILOT_ENCRYPTION_KEY` 必须提供且解码后恰好 32 字节（base64 / hex / raw）；缺失或非法时服务启动失败（fail-closed）。请妥善保存密钥，丢失后已加密的连接器凭据与外部系统令牌无法解密。
- 静态资源：镜像内设置 `RULEPILOT_STATIC_DIR=/app/packages/web/dist`，`/api/*` 与 `/v1/*` 始终交给后端处理，其余 GET/HEAD 请求由 Node 宿主返回构建产物；未知扩展名路径回退到 `index.html` 以支持前端路由。
- 健康检查：`curl http://localhost:8787/api/health` 返回 `{"data":{"status":"ok"}}`。
- 当前仓库尚未发布官方镜像；如需镜像仓库分发，请先自行 `docker build`/`docker push`。

## 从源码运行（Node 22）

前置：Node `>=22.12`、pnpm `10.30.3`。

```bash
pnpm install
pnpm build:web
RULEPILOT_ENCRYPTION_KEY=$(openssl rand -hex 32) pnpm --filter @rulepilot/server start
```

打开 <http://localhost:8787>。

- `packages/server` 默认托管 `packages/web/dist`（通过 `RULEPILOT_STATIC_DIR` 可覆盖），同时提供 API。
- 默认 SQLite 路径为 `./data/rulepilot.db`（相对于启动进程的工作目录），可通过 `RULEPILOT_DB_PATH` 修改。
- 首次运行会自动执行幂等 SQL 迁移（`packages/core/src/db/migrate.ts`），无需单独迁移命令。
- 仅运行后端 API（不提供前端）时可跳过 `pnpm build:web`；此时未匹配的页面路由会返回 JSON 404。

### 首次初始化空间

打开 <http://localhost:8787/login>，选择「首次使用？初始化空间」，填写：

- 空间名称（`tenant_name`）
- 空间标识（`tenant_slug`，小写字母、数字与连字符）
- 邮箱、密码（至少 8 位）与显示名称（可选）

首个用户自动成为 `tenant_admin`。也可直接调用 API：

```bash
curl -sS -X POST http://localhost:8787/api/auth/setup \
  -H 'content-type: application/json' \
  -c cookies.txt \
  -d '{"tenant_name":"Acme","tenant_slug":"acme","email":"admin@acme.test","password":"correct-horse-battery"}'
```

之后登录使用 `POST /api/auth/login`（同时返回会话 Cookie）；已有空间可通过 `POST /api/auth/register` 自助注册，角色为 `viewer`。

### 前端开发服务器

```bash
pnpm --filter @rulepilot/web exec vite
```

前端默认使用同源 `/api`（可用 `VITE_API_BASE_URL` 指向后端地址，但跨域场景需自行处理 CORS 与 Cookie）。最简单的本地联调方式是先 `pnpm build:web`，再由 Node 宿主在 `http://localhost:8787` 同源托管 Web 与 API；如坚持使用 Vite 开发服务器，请用反向代理把 `/api`、`/v1` 转发到 `http://localhost:8787`。

## 环境变量

### Node 宿主 / 通用

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `RULEPILOT_ENCRYPTION_KEY` | 无（必需） | AES-256-GCM 主密钥；32 字节 base64 / hex / raw，缺失或非法时启动失败 |
| `RULEPILOT_DB_PATH` | `./data/rulepilot.db` | SQLite 文件路径；`:memory:` 可用于测试 |
| `PORT` | `8787` | Node HTTP 监听端口 |
| `RULEPILOT_STATIC_DIR` | `packages/web/dist`（相对 server 包解析） | 构建后的 Web 静态目录；Docker 内为 `/app/packages/web/dist` |
| `RULEPILOT_PUBLIC_BASE_URL` | `http://localhost:8787` | 回调地址前缀，用于 QueryJudge `callback_url` 等 |
| `RULEPILOT_DEBUG` | 未设置 | 设为 `1` 时在服务端日志输出内部错误细节 |
| `RULEPILOT_AI_PROVIDER` | 自动推断 | `workers_ai` 或 `openai_compatible`；Node 仅支持 `openai_compatible`（需要 `BASE_URL` + `API_KEY`） |
| `RULEPILOT_AI_BASE_URL` | 无 | OpenAI 兼容接口地址，例如 `https://api.openai.com/v1` |
| `RULEPILOT_AI_API_KEY` | 无 | OpenAI 兼容接口密钥 |
| `RULEPILOT_AI_MODEL` | `gpt-4o-mini`（OpenAI）/ `@cf/meta/llama-3.1-8b-instruct`（Workers AI） | 模型名 |
| `RULEPILOT_DEMO_MODE` | 未设置 | Worker 侧 `true` / `1` 开启公开演示；通常由 `[env.demo]` 设置 |
| `RULEPILOT_DEMO_TENANT_SLUG` | `demo` | 演示租户标识 |
| `RULEPILOT_DEMO_SEED_VERSION` | `2026-12-13.1` | 演示种子版本；变化时补齐缺失的演示数据 |

### Web 构建与客户端

| 变量 | 说明 |
| --- | --- |
| `VITE_API_BASE_URL` | 构建/开发时后端地址；留空表示同源 |
| `RULEPILOT_BASE_URL` | `rp` CLI 与 `rulepilot-mcp` 的后端地址，默认 `http://localhost:8787` |
| `RULEPILOT_TOKEN` | `rp` CLI 与 `rulepilot-mcp` 使用的 Scoped API Token |
| `RULEPILOT_SCOPES` | `rulepilot-mcp` 声明调用方拥有的 Scope，逗号分隔；含 `mcp:agent` 时禁止回滚工具 |
| `MCP_TRANSPORT` | `rulepilot-mcp` 传输方式：默认 stdio；设为 `http` 开启 HTTP JSON-RPC |
| `MCP_PORT` | HTTP 传输端口，默认 `8790` |

### Cloudflare Workers 绑定

`packages/worker/src/index.ts` 读取以下绑定与变量：

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `DB` | D1 Binding | D1 数据库，首次请求自动跑迁移 |
| `RULEPILOT_ENCRYPTION_KEY` | Secret | 必需，32 字节主密钥 |
| `AI` | Workers AI Binding | 可选；未显式指定 provider 时优先使用 |
| `RULEPILOT_AI_PROVIDER` / `RULEPILOT_AI_MODEL` | Var | AI 提供方与模型；`[env.demo]` 默认 `workers_ai` + `@cf/meta/llama-3.1-8b-instruct` |
| `RULEPILOT_AI_BASE_URL` / `RULEPILOT_AI_API_KEY` | Var / Secret | 无 Workers AI 绑定时的 OpenAI 兼容回退 |
| `RULEPILOT_DEMO_MODE` / `RULEPILOT_DEMO_TENANT_SLUG` / `RULEPILOT_DEMO_SEED_VERSION` | Var | 演示模式、租户与种子版本 |
| `RULEPILOT_PUBLIC_BASE_URL` | Var | 回调地址前缀 |

本地 Worker 开发可复制 `packages/worker/.dev.vars.example` 为 `.dev.vars`，随后运行：

```bash
pnpm --filter @rulepilot/worker dev
```

## Cloudflare Workers 部署

### 配置说明

`packages/worker/wrangler.jsonc` 已包含：

- Worker 名称 `rulepilot`，开启 `nodejs_compat` 与 observability。
- 默认 `d1_databases` 绑定 `DB`（数据库名 `rulepilot`，占位 id `REPLACE_WITH_PRODUCTION_D1_ID`）。
- `assets` 绑定，目录 `../web/dist`，`not_found_handling: "single-page-application"`，同时托管前端路由。
- `env.demo`：独立 D1 `rulepilot-demo`（占位 id `REPLACE_WITH_DEMO_D1_ID`）、`AI` 绑定、演示变量（`RULEPILOT_DEMO_MODE=true`、`RULEPILOT_DEMO_TENANT_SLUG=demo`、种子版本、Workers AI 模型）。

### 手动部署 Demo 环境

```bash
# 1. 安装依赖并构建前端
pnpm install
pnpm build:web

# 2. 创建 D1 数据库（输出 database_id 回填到 wrangler.jsonc 的 env.demo.d1_databases）
pnpm dlx wrangler d1 create rulepilot-demo

# 3. 设置主密钥
cd packages/worker
printf '%s' "$(openssl rand -hex 32)" | pnpm dlx wrangler secret put RULEPILOT_ENCRYPTION_KEY --env demo

# 4. 部署（应用首次请求时自动迁移 D1 schema）
pnpm --filter @rulepilot/worker deploy:demo
```

- 如果部署到默认（非 demo）环境，需自行回填顶层 `d1_databases.database_id`、设置同名 Secret，并执行 `pnpm --filter @rulepilot/worker exec wrangler deploy`；此时 `RULEPILOT_DEMO_MODE` 未开启，演示入口不会出现。
- Worker 首次请求会运行幂等迁移；无需额外 CI 迁移步骤。

### GitHub Actions 与 `v*` tag 部署

`.github/workflows/ci.yml`：

- 所有分支 push / PR：运行 `pnpm -r test`、`pnpm check:client-boundary`、边界夹具测试与 `pnpm typecheck`；同时构建 `web-dist` 产物，`main` 分支持久化为 artifact。
- `v*` tag：先执行 `preflight`，查找同提交 `main` 的 CI 结果——成功则复用其 `web-dist` 产物与测试结果；未找到则回退为在 tag 上重跑测试与构建；`main` 结果失败则拒绝部署。
- 部署 job 需要 GitHub Secrets：
  - `CLOUDFLARE_API_TOKEN`（必需）
  - `CLOUDFLARE_ACCOUNT_ID`（必需）
  - `RULEPILOT_ENCRYPTION_KEY`（可选；配置后 CI 同步到 Worker Secret，未配置则需手动 `wrangler secret put`）
- 若 `wrangler.jsonc` 仍为占位 id，CI 会通过 Cloudflare API 按名称查找或创建 `rulepilot-demo` D1 并回填 id，然后执行 `pnpm --filter @rulepilot/worker deploy:demo`。
- 未配置 Cloudflare Secrets 时部署步骤会被跳过并输出 notice，不影响测试与构建。

## 本地开发与验收命令

```bash
pnpm install

pnpm typecheck                 # 全 workspace 类型检查
pnpm test                      # 全 workspace 测试 + 边界夹具测试
pnpm build:web                 # 构建 Web 运营台与落地页
pnpm check:client-boundary     # 禁止 web/cli/mcp 绕过 api-client 直连 core 服务端实现

pnpm --filter @rulepilot/core test
pnpm --filter @rulepilot/server test
pnpm --filter @rulepilot/api-client test
pnpm --filter @rulepilot/worker test
pnpm --filter @rulepilot/web test
```

`packages/core/test/fixtures/runtime-golden-vectors.json` 锁定 7 原语、执行顺序、黑名单覆盖 pin、fallback、pin 边界、稳定排序与 6 位精度黄金向量。

共享 UI Kit 约束：`packages/web/src/ui-kit/` 由工作区上级 `_shared/ui-kit/` 单向同步生成，禁止在本仓库手动编辑。需要调整公共壳层/Token/原语时，在 `_shared/ui-kit/` 修改后运行：

```bash
node ../_shared/sync-ui-kit.mjs --target "$(pwd)"
node ../_shared/sync-ui-kit.mjs --check --target "$(pwd)"   # 验收前零漂移校验
```

## 发布与版本

- 打 tag 并推送即可触发上述 `v*` Demo 部署流程。
- 版本变化记录见 [CHANGELOG](../CHANGELOG.md)。
- 参与开发、提交规范与测试纪律见 [CONTRIBUTING](../CONTRIBUTING.md)。

## 排障与部署限制

- **启动报 `RULEPILOT_ENCRYPTION_KEY` 错误**：检查是否设置为 32 字节解码后的 base64 / 64 位 hex / 32 字节原始字符串；`openssl rand -hex 32` 可直接使用。
- **Docker 容器重建后数据丢失**：确认挂载了 `-v rulepilot-data:/data` 且 `RULEPILOT_DB_PATH` 仍指向 `/data/rulepilot.db`。
- **前端页面 404 或刷新后空白**：确认已构建 `packages/web/dist`，且 Node 进程的 `RULEPILOT_STATIC_DIR` 指向该目录；API 路径不会走静态回退。
- **AI 建议返回 `ai_not_configured`**：Node 需同时配置 `RULEPILOT_AI_BASE_URL` 与 `RULEPILOT_AI_API_KEY`（并选择 `openai_compatible`）；Worker 需绑定 `AI` 或提供 OpenAI 兼容配置。未配置 AI 时人工规则、沙箱、审批与黑名单仍可用。
- **回调无法到达本机**：QueryJudge 等系统需要访问 `RULEPILOT_PUBLIC_BASE_URL`，本地开发默认 `http://localhost:8787` 仅适合同一网络/本地测试。
- 当前仅支持 SQLite / D1，不提供 PostgreSQL 或 Helm 编排；官方未发布镜像与 npm 包，自托管请从源码或本地构建 Docker 镜像。
