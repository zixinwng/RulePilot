# Proposal

## Why

RulePilot is the missing execution layer ("执行之手") in the four-product Search & Recs AI Ops matrix (`QueryJudge -> CaseLoop -> RulePilot -> TrafficLab`). Without RulePilot, Bad Cases diagnosed in CaseLoop have no structured, versioned, sandbox-previewable intervention rule engine to turn into safe, grayscale-testable rules for TrafficLab.

## What Changes

- Bootstrap the `RulePilot` pnpm monorepo (`packages/core`, `packages/server`, `packages/worker`, `packages/web`, `packages/api-client`, `packages/cli`, `packages/mcp`) following the shared architecture of CaseLoop and TrafficLab (TypeScript, Hono, Drizzle ORM SQLite/D1, Vue 3, Vitest, Node `>=22.12`).
- Implement multi-tenant auth, RBAC memberships, API tokens, and search connector configuration (`auth-and-connectors`).
- Implement structured intervention rule drafting & conflict detection for MVP rule types: `synonym`, `pin` / `boost` / `block`, and `rewrite`, with trigger matching (`exact`, `contains`, `regex`) and expiration (`rules-and-conflicts`).
- Implement versioned Rule Set / Release publishing (`draft -> published -> rolled_back`), sandbox Top-K diff simulation via search connectors, lightweight rule delivery API for search gateways & TrafficLab, and `rulepilot-mcp` (`releases-sandbox-and-delivery`).
- **Rule authoring boundary**: In MVP, AI rule drafting is performed by external AI Agents via `rulepilot-mcp` (and Web UI / CLI); RulePilot itself validates schemas, detects conflicts, simulates Top-K impact, and manages versions without embedding its own LLM inference loop.

## Capabilities

### New Capabilities
- `auth-and-connectors`: Multi-tenant authentication, RBAC memberships, scoped API tokens, and encrypted search engine connector configuration.
- `rules-and-conflicts`: Rule Set drafts, MVP rule types (`synonym`, `pin`, `boost`, `block`, `rewrite`), trigger/action validation, CaseLoop `cluster_id` / `case_id` linkage, and intra-ruleset conflict detection.
- `releases-sandbox-and-delivery`: Sandbox Top-K before/after diff simulation, immutable Rule Set release versioning & rollback, lightweight rule delivery endpoint, conclusion webhook receiver from TrafficLab, and `rulepilot-mcp` stdio/HTTP surface.

### Modified Capabilities
<!-- None: greenfield repository -->

## Impact

- **New Monorepo**: `/Users/blacexo/Vibe Coding Projects/RulePilot` (`pnpm` workspace).
- **Sister Project Alignment**:
  - Consumes `cluster_id` / `case_id` references from `CaseLoop` and shared query identity conventions from `TrafficLab/contracts/search`.
  - Exposes versioned `ruleset_version` and delivery APIs consumed by `TrafficLab` experiments and search gateways.
  - Exposes `rulepilot-mcp` tools aligned with the planned `search-ops-mcp` facade (`rulepilot_draft_rules`, `rulepilot_simulate_impact`, `rulepilot_publish_ruleset`).
