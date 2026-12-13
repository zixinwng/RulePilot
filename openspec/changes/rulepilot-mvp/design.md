# Design

## Context

See `proposal.md` for motivation and capability boundaries. RulePilot starts as an empty repository with OpenSpec and `AGENTS.md` initialized. Its sister projects (`CaseLoop` and `TrafficLab`) share a proven pnpm monorepo architecture: `packages/core` (Hono + Drizzle ORM + Action registry), `packages/server` (Node.js + better-sqlite3), `packages/worker` (Cloudflare Workers + D1), `packages/web` (Vue 3 + Pinia + Vue I18n), `packages/api-client`, `packages/cli`, and `packages/mcp`.

## Goals / Non-Goals

**Goals:**
- Reuse the exact Action-catalog + Hono + Drizzle (SQLite/D1) architecture from CaseLoop/TrafficLab so OpenCode can scaffold and maintain RulePilot with minimal friction.
- Provide clean, deterministic rule validation, conflict detection, and in-memory sandbox simulation (`before_top5` vs `after_top5`) without mutating live search indices.
- Support immutable `release_version` snapshots so TrafficLab experiments and search gateways always reference deterministic rule payloads.

**Non-Goals:**
- No built-in LLM inference loop in MVP: external AI Agents draft structured rules via `rulepilot-mcp`, and RulePilot acts as the deterministic validator, simulator, and release registry.
- No direct ES/Algolia write-back plugins in MVP: RulePilot exposes a pull-based delivery API (`/v1/delivery/rulesets/:version`) for search gateways or TrafficLab-routed traffic.
- No Helm Chart or PostgreSQL dual-dialect in MVP (SQLite/D1 only, matching CaseLoop/TrafficLab).

## Decisions

- **Monorepo Layout**: Mirror `CaseLoop` (`packages/core`, `packages/server`, `packages/worker`, `packages/web`, `packages/api-client`, `packages/cli`, `packages/mcp`) with `scripts/check-client-boundary.mjs`. *Alternative*: single-package server; rejected because dual Worker/Node hosting and typed MCP/CLI packages are already standard across the matrix.
- **Data Model**:
  - `rule_sets` (`id`, `tenant_id`, `name`, `cluster_id`, `case_id`, `status`: `draft | active | archived`, `current_version`)
  - `rules` (`id`, `ruleset_id`, `type`: `synonym | pin | boost | block | rewrite`, `trigger_json`, `action_json`, `priority`, `expires_at`)
  - `rule_releases` (`id`, `ruleset_id`, `version`, `target`: `trafficlab | production`, `status`: `published_experiment | active | rolled_back`, `snapshot_json`, `approved_by`, `created_at`)
  - `search_connectors` (encrypted endpoint/credentials for sandbox baseline queries)
  - `webhook_endpoints` / `audit_logs`
- **Sandbox Simulation Engine**: Pure TypeScript evaluator in `packages/core/src/domain/sandbox.ts` that fetches baseline Top-K from `search_connectors`, applies matching `rewrite` -> `synonym` -> `block` -> `pin` -> `boost` rules deterministically, and computes `before_top5` / `after_top5` diffs.
- **Human-in-the-Loop Guardrail**: Publishing with `target: "production"` requires an explicit `human_approval_token` or interactive session approval; `target: "trafficlab"` is allowed for Agents once `conflict_warnings` has no blocking errors.

## Risks / Trade-offs

- **Regex triggers in rules** → Limit regex length/complexity or use safe matching to avoid ReDoS in Worker/Node runtimes.
- **Sandbox simulation accuracy vs. live engine** → In-memory simulation approximates Top-K re-ranking/filtering accurately for `pin`/`boost`/`block`, while `synonym`/`rewrite` simulation depends on whether the search connector supports live query execution; document this clearly in sandbox output (`simulated_mode: "connector_query" | "local_rerank"`).
