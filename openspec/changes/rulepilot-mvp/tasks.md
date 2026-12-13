# Tasks

## 1. Monorepo & Core Scaffold
- [ ] 1.1 Initialize `git`, root `package.json` (`pnpm@10.30.3`, Node `>=22.12`), `pnpm-workspace.yaml`, `tsconfig.base.json`, and `scripts/check-client-boundary.mjs`.
- [ ] 1.2 Scaffold `packages/core` (Hono app, Action registry/dispatcher, Drizzle SQLite/D1 schema & migrations) and `packages/server` + `packages/worker` hosts.
- [ ] 1.3 Implement multi-tenant auth (`/api/auth/register`, `/login`, `/logout`, `/me`, `/setup`), RBAC (`tenant_admin`, `operator`, `viewer`), scoped API tokens, and audit logging.

## 2. Search Connectors, Rules & Conflict Engine
- [ ] 2.1 Implement `search_connectors` schema, AES-GCM credential encryption, and `connector.*` actions (`create`, `list`, `update`, `delete`, `test`).
- [ ] 2.2 Implement `rule_sets` and `rules` schema, Zod schemas for `synonym`, `pin`, `boost`, `block`, `rewrite`, and `ruleset.draft` / `ruleset.list` / `ruleset.get` actions with `cluster_id` / `case_id` provenance.
- [ ] 2.3 Implement deterministic intra-ruleset conflict detector (`packages/core/src/domain/conflicts.ts`) with unit tests covering `pin` vs `block`, duplicate `rewrite`, and invalid regex guards.

## 3. Sandbox, Releases, Delivery & Webhooks
- [ ] 3.1 Implement sandbox Top-K simulator (`packages/core/src/domain/sandbox.ts`) and `ruleset.simulate` action returning `before_top5` / `after_top5` diffs.
- [ ] 3.2 Implement `rule_releases` immutable versioning, `ruleset.publish` (enforcing `human_approval_token` for `production`), and `ruleset.rollback` actions.
- [ ] 3.3 Implement `/v1/delivery/rulesets/:version` read-only delivery endpoint and signed `/v1/webhooks/trafficlab` conclusion handler.

## 4. Clients, MCP & Verification
- [ ] 4.1 Implement `packages/api-client`, `packages/cli` (`rp` binary), and `packages/mcp` (`rulepilot-mcp`) exposing the action catalog.
- [ ] 4.2 Scaffold `packages/web` (Vue 3 + Pinia + Vue I18n) with Rule Set list, Rule editor, Sandbox Diff viewer, and Release history pages.
- [ ] 4.3 Run `pnpm -r test`, `pnpm check:client-boundary`, `pnpm build:web`, and index the repository with `codebase-memory-mcp` (`index_repository`), then update `RulePilot/AGENTS.md` with verified package names and commands.
