# Spec Delta

## Purpose

9 个页面的可视化运营与管理界面，核心是 `/workbench` 三栏所见即所得干预台：实时商品卡片、悬停快捷干预、商品选择器、Before/After Diff，以及黑名单、门禁、审批、发布和管理页的角色化与降级状态。

## ADDED Requirements

### Requirement: Workbench query and context selection
The system SHALL provide `/workbench` with a top bar to select a draft Rule Set, select a search connector, and enter a test query or import a representative query from a CaseLoop problem cluster.

#### Scenario: Select context and run preview
- **WHEN** an operator selects a draft Rule Set, a demo connector, and types `iphone16pro`
- **THEN** the page loads baseline product cards and an after-preview from the shared execution kernel

#### Scenario: Import a CaseLoop representative query
- **WHEN** a CaseLoop link is connected and the operator picks a representative query from the cluster drawer
- **THEN** the query is filled into the test input and the drawer shows the cluster title, root cause, and affected PV

#### Scenario: CaseLoop not connected
- **WHEN** no CaseLoop link is configured
- **THEN** the cluster import entry is hidden or marked "not connected" and manual query input remains available

### Requirement: Three-column workbench layout
The system SHALL render `/workbench` as three coordinated columns: a left rule configuration drawer, a center real-time baseline product card stream, and a right Before/After sandbox comparison.

#### Scenario: Rule drawer lists matching rules
- **WHEN** a query is entered
- **THEN** the left column lists rules matching the query with their primitive type, priority, schedule, status, and inline enable/disable controls

#### Scenario: Author rules from the drawer
- **WHEN** an operator uses the left drawer to add `synonym`, `rewrite`, `fallback`, category or brand `boost`/`bury`, or to set an expiration time
- **THEN** the draft rule is created with validated fields and the after-preview refreshes

#### Scenario: Center column shows card fields
- **WHEN** baseline results are returned
- **THEN** each card displays thumbnail, title, category, brand, price, score, and `item_id`

#### Scenario: Right column shows diff highlights
- **WHEN** draft rules change the ranking
- **THEN** the right column highlights newly promoted items, rank rises and falls, and blocked items, and displays `simulated_mode` and conflict badges

### Requirement: Hover quick interventions
The system SHALL expose per-card hover actions for pinning to a position, boosting, burying, blocking for the current query, and adding to the global blocklist.

#### Scenario: Pin from a card
- **WHEN** an operator hovers a card and chooses "pin to position N"
- **THEN** the UI creates or updates a draft `pin` rule for that `item_id` and refreshes the after-preview

#### Scenario: Boost from a card
- **WHEN** an operator hovers a card and applies a boost
- **THEN** the UI offers multiply or add mode with validated ranges and creates the corresponding draft rule

#### Scenario: Block for current query
- **WHEN** an operator chooses "block for this query" on a card
- **THEN** a draft `block` rule scoped to that item and query match is created without affecting other queries

#### Scenario: Add to global blocklist requires reason
- **WHEN** a `safety_operator` or `tenant_admin` chooses "add to global blocklist" on a card
- **THEN** the emergency dialog opens and requires a reason of at least five characters before submission

#### Scenario: Operator cannot use emergency blocklist action
- **WHEN** a user with only `operator` role hovers a card
- **THEN** the "add to global blocklist" action is disabled with an explanation that `safety_operator` or `tenant_admin` is required

### Requirement: Visual item picker
The system SHALL provide a product picker backed by `workbench.itemSearch` for pin and fallback authoring, supporting keyword and exact `item_id` search and returning card-ready fields, so operators never need to copy identifiers manually.

#### Scenario: Pick an item for pin
- **WHEN** an operator searches `iphone` in the item picker and selects a result
- **THEN** the selected `item_id` is added to the draft pin without manual typing

#### Scenario: Pick items for fallback
- **WHEN** an operator authors a fallback rule
- **THEN** the picker allows selecting and ordering multiple items for `item_ids`

#### Scenario: Item search unavailable
- **WHEN** the selected connector fails item search
- **THEN** the picker shows a retryable error and does not silently fall back to free-text IDs

### Requirement: Rule Set list and detail pages
The system SHALL provide `/rulesets` and `/rulesets/:id` with a rule table that supports filtering by primitive type, enabled state, expiration state, and `source_cluster_id`, plus batch enable/disable and per-rule editing.

#### Scenario: Filter and batch disable
- **WHEN** an operator filters by `type: "bury"` and selects two rules to disable
- **THEN** the table updates to reflect both disabled rules and a success summary is shown

#### Scenario: Expiring rules highlighted
- **WHEN** a rule expires within one hour or is already expired
- **THEN** the table highlights it with a warning badge and the reason

#### Scenario: Viewer sees read-only table
- **WHEN** a `viewer` opens the Rule Set detail page
- **THEN** all edit, enable/disable, and publish controls are disabled with a read-only explanation

### Requirement: Blocklist emergency page
The system SHALL provide `/blocklist` with tabs for query, item, shop, and category dimensions, a prominent "emergency add" dialog requiring a reason, a list of active entries, and historical `gb-v<seq>` versions with one-click restore.

#### Scenario: Emergency dialog shows resulting version
- **WHEN** a safety operator confirms an emergency addition
- **THEN** the page shows the new `blocklist_version`, the affected dimension and value, and the audit reason

#### Scenario: Query dimension supports match mode
- **WHEN** the operator adds a blocked query
- **THEN** the dialog offers `exact` and `contains` match modes with `contains` as the default

#### Scenario: Restore a historical version
- **WHEN** a safety operator selects a historical `gb-v<seq>` and confirms restore
- **THEN** the page shows the newly created active version and preserves the historical row

#### Scenario: Unauthorized blocklist access
- **WHEN** an `operator` or `viewer` opens the blocklist page
- **THEN** entries are read-only and emergency add/remove/restore controls are disabled

### Requirement: Gate center page
The system SHALL provide `/gates` showing QueryJudge gate status for draft or pending releases, including `fast_llm` / `hybrid_async` mode, `gate_run_id`, Pass/Fail/Inconclusive badge, NDCG delta, zero-result delta, improved target ratio, and regressed query list.

#### Scenario: Gate passed
- **WHEN** a gate callback returns `verdict: "pass"`
- **THEN** the page shows a Pass badge with baseline NDCG, candidate NDCG, delta, and an empty regression list

#### Scenario: Gate regressions listed
- **WHEN** a gate returns failed checks and regressed queries
- **THEN** the page lists each failed check and each regressed query with its metric delta

#### Scenario: Gate configuration toggle
- **WHEN** a QueryJudge link is configured and an administrator edits tenant release settings
- **THEN** the "require QueryJudge gate before production" toggle is available

#### Scenario: QueryJudge not connected
- **WHEN** no QueryJudge link is configured
- **THEN** the gate center shows a "not connected" state and hides the mandatory gate toggle

### Requirement: Approval center page
The system SHALL provide `/approvals` listing `pending_approval` releases with rule diff, sandbox comparison snapshot, QueryJudge gate result, and originating CaseLoop clusters, and SHALL allow `approver` / `tenant_admin` to approve or reject.

#### Scenario: Approve with full context
- **WHEN** an approver opens a pending release
- **THEN** the page shows the rule diff, before/after snapshot, gate verdict, and cluster provenance, and enables approve and reject actions

#### Scenario: Self approval disabled
- **WHEN** the approver is the same user who requested approval
- **THEN** the approve action is disabled with an explanation that a second reviewer is required

#### Scenario: Gate not passed blocks approve
- **WHEN** the tenant requires a gate and the release gate verdict is not `pass`
- **THEN** the approve/publish controls are disabled and the blocking reason is shown

#### Scenario: Rejection requires reason
- **WHEN** an approver rejects a release
- **THEN** the UI requires a rejection reason and returns the release to draft after confirmation

### Requirement: Release history and rollback page
The system SHALL provide `/releases` with a `ruleset_version` timeline showing `active`, `published_experiment`, `superseded`, and `rolled_back` states, linked `experiment_id`, and one-click rollback to a stable version.

#### Scenario: Timeline shows active and experiment versions
- **WHEN** an operator opens `/releases`
- **THEN** the page shows each version, status, target, actor, timestamps, and linked experiment ID where present

#### Scenario: One-click rollback
- **WHEN** an approver selects a prior stable version and confirms rollback
- **THEN** the page shows the new active version and the rolled-back version with an audit note

#### Scenario: TrafficLab not connected
- **WHEN** no TrafficLab link is configured
- **THEN** experiment creation guidance and experiment status columns are hidden or marked unavailable

### Requirement: Connector administration page
The system SHALL provide `/admin/connectors` to create, edit, test, and delete connectors for `rest_json`, `elasticsearch`, `opensearch`, and `demo`, including visual REST JSON field mapping and masked credential display.

#### Scenario: REST mapping test preview
- **WHEN** an administrator edits REST JSON field mappings and runs a test
- **THEN** the page previews normalized sample items and reports latency and success

#### Scenario: Credentials masked
- **WHEN** an administrator reopens an existing connector
- **THEN** the page shows `has_credentials: true` and never displays the stored secret

#### Scenario: Demo connector setup
- **WHEN** an administrator selects the demo connector
- **THEN** the page can save and test it without endpoint credentials

### Requirement: Integration administration page
The system SHALL provide `/admin/integrations` to manage CaseLoop, QueryJudge, TrafficLab, and SearchGateway links with endpoint, encrypted token or webhook secret, non-secret configuration, health checks, and a cache invalidation test.

#### Scenario: Configure QueryJudge link
- **WHEN** an administrator saves a QueryJudge endpoint, token, and `gate_project_id`
- **THEN** the page shows `has_token: true` and a successful health check status

#### Scenario: Test cache invalidation
- **WHEN** an administrator runs the SearchGateway invalidation test
- **THEN** the page reports the delivered `blocklist_version`, HTTP status, and latency

#### Scenario: Integration disabled
- **WHEN** an administrator disables a link
- **THEN** dependent UI entries show "not connected" and dependent Actions return `integration_not_configured`

### Requirement: API token and audit pages
The system SHALL provide `/admin/tokens` for `tenant_admin` users to create, scope, and revoke API tokens with one-time plaintext display, and `/admin/audit` for `tenant_admin`, `approver`, and `safety_operator` users to query the immutable audit trail with filters for actor, action, target, and time range.

#### Scenario: Token plaintext shown once
- **WHEN** an administrator creates a token with `delivery:read`
- **THEN** the plaintext token is shown once with a copy action and is never retrievable again

#### Scenario: Revoke token
- **WHEN** an administrator revokes a token
- **THEN** the token list marks it revoked and subsequent requests with it return 401

#### Scenario: Audit filtering
- **WHEN** an auditor filters by action `release.publish` and a time range
- **THEN** the page lists matching audit entries with actor, target, timestamp, and detail summary

#### Scenario: Audit is read-only
- **WHEN** an authorized auditor opens the audit page
- **THEN** no edit or delete control is available

### Requirement: Role-aware UI controls
The system SHALL hide or disable mutations according to the five-role permission matrix while keeping readable pages accessible, and SHALL explain disabled actions to the user.

#### Scenario: Viewer read-only across pages
- **WHEN** a `viewer` navigates the workbench, rulesets, gates, approvals, and releases pages
- **THEN** all mutation controls are disabled and the pages remain readable

#### Scenario: Safety operator blocklist-only actions
- **WHEN** a `safety_operator` opens `/blocklist` and `/rulesets`
- **THEN** blocklist emergency controls are enabled and normal rule editing controls are disabled

### Requirement: Standalone-first UI degradation
The system SHALL render every page without runtime errors when any subset of sister links is missing, marking unavailable integrations as "not connected" and preserving all standalone workflows.

#### Scenario: No sister links
- **WHEN** a tenant with no links opens every page
- **THEN** the workbench, rulesets, blocklist, approvals, releases, and all admin pages render successfully with integration panels marked "not connected"

#### Scenario: Partial integration
- **WHEN** only SearchGateway is connected
- **THEN** CaseLoop import, QueryJudge gate, and TrafficLab experiment entries show as unavailable while delivery and blocklist cache invalidation remain active

#### Scenario: Integration request fails at runtime
- **WHEN** a connected sister service is unreachable during a page action
- **THEN** the page shows a retryable error without discarding the user's unsaved draft
