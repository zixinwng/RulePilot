# Spec Delta

## Purpose

不可变规则版本中心与发布闭环：`rp-<slug>-v<seq>` 快照、统一发布状态机、双人审批、QueryJudge 门禁、TrafficLab 结论消费、CaseLoop 回写、Delivery API 与一键回滚。

## ADDED Requirements

### Requirement: Immutable ruleset version snapshots
The system SHALL compile every release into an immutable snapshot identified by `ruleset_version` in the format `rp-<ruleset_slug>-v<seq>`, increment `seq` monotonically per Rule Set, persist the compiled payload and conflict summary, and never mutate an existing version's content.

#### Scenario: First release gets version one
- **WHEN** a Rule Set with slug `main` publishes its first successful release
- **THEN** the system creates `rp-main-v1` and sets `next_seq` to `2`

#### Scenario: Version content is immutable
- **WHEN** an operator edits a draft after `rp-main-v12` was created
- **THEN** `rp-main-v12` retains its original compiled payload and a new release requires a new sequence number

#### Scenario: Duplicate version rejected
- **WHEN** a release attempts to reuse an existing `ruleset_version`
- **THEN** the system returns HTTP 409 `duplicate_ruleset_version`

### Requirement: Unified release state machine
The system SHALL enforce release statuses `draft`, `pending_approval`, `published_experiment`, `active`, `superseded`, and `rolled_back`, allowing only the transitions defined in `design.md` and rejecting all other transitions.

#### Scenario: Draft to published experiment
- **WHEN** an authorized user publishes a conflict-free draft with `target: "trafficlab"`
- **THEN** the release transitions from `draft` to `published_experiment`

#### Scenario: Experiment rollout promotes to active
- **WHEN** TrafficLab reports `decision: "rollout"` for a `published_experiment` release
- **THEN** the release becomes `active`, the Rule Set pointer updates, and any previous `active` release becomes `superseded`

#### Scenario: Invalid transition rejected
- **WHEN** a client attempts to move a `rolled_back` release directly to `active`
- **THEN** the system returns HTTP 409 `invalid_transition`

#### Scenario: Blocking conflict prevents release
- **WHEN** a draft still contains a blocking conflict at publish time
- **THEN** the system returns HTTP 422 `conflict_blocking` and does not create a published status

### Requirement: Production approval workflow
The system SHALL require a human approval path for `target: "production"`, enforce `approved_by != approval_requested_by` when two-person approval is enabled, restrict approval and production publishing to `approver` and `tenant_admin`, and forbid `mcp:agent` tokens from approving, publishing to production, or rolling back production releases.

#### Scenario: Production request enters pending approval
- **WHEN** an operator requests production approval for a draft while two-person approval is enabled
- **THEN** the release becomes `pending_approval` with `approval_status: "pending"`

#### Scenario: Unapproved production publish rejected
- **WHEN** a client attempts to publish a release to production before it has an approved approval status
- **THEN** the system returns HTTP 403 `approval_required` and keeps the release in its current status

#### Scenario: Self approval rejected
- **WHEN** the same user who requested approval attempts to approve the release
- **THEN** the system returns HTTP 403 `self_approval_forbidden`

#### Scenario: Approver publishes after approval
- **WHEN** a different `approver` approves the release and then publishes it to production
- **THEN** `approval_status` becomes `approved` and the release becomes `active`

#### Scenario: Rejection returns to draft
- **WHEN** an `approver` rejects a pending production release
- **THEN** `approval_status` becomes `rejected` and the release returns to `draft` for editing

#### Scenario: Single-step production policy
- **WHEN** a tenant disables two-person approval and an `approver` publishes directly to production
- **THEN** the system records the approver as `published_by` and moves the release to `active`

### Requirement: QueryJudge gate submission
The system SHALL submit pre-release gates to `POST /v1/projects/:project_id/gates` with the exact contract fields `idempotency_key`, `source_ref`, `mode`, optional `baseline_round_id`, `thresholds`, `callback_url`, and `queries`, support `fast_llm` and `hybrid_async`, and persist the returned `gate_run_id`.

#### Scenario: Fast LLM gate submitted
- **WHEN** an authorized user submits a `fast_llm` gate for `rp-main-v13` with sandbox baseline and candidate items
- **THEN** the system sends the contract request, stores `gate_run_id`, and shows the gate as pending until the callback arrives

#### Scenario: Hybrid gate uses asynchronous callback
- **WHEN** an authorized user submits a `hybrid_async` gate
- **THEN** the system records the pending gate and waits for the signed `gate.completed` webhook without blocking the request

#### Scenario: Missing LLM calibration returns contract error
- **WHEN** QueryJudge responds with `llm_calibration_required`
- **THEN** the system surfaces HTTP 409 `llm_calibration_required` and does not mark the gate as passed

#### Scenario: QueryJudge link not configured
- **WHEN** a client submits a gate while no QueryJudge link is configured
- **THEN** the system returns HTTP 409 `integration_not_configured` and creates no gate record

#### Scenario: Gate status refreshed after missed callback
- **WHEN** an authorized user refreshes a pending gate
- **THEN** the system requests `GET /v1/gates/:gate_run_id` from QueryJudge and updates `gate_verdict` and metrics when the gate has completed

#### Scenario: Gate required before production
- **WHEN** a tenant enables `require_qj_gate_for_production` and the release's `gate_verdict` is not `pass`
- **THEN** production publishing is rejected with HTTP 409 `gate_not_passed`

### Requirement: QueryJudge gate completion webhook
The system SHALL accept `POST /v1/webhooks/queryjudge` with `x-searchlab-signature` (compatible with `x-qj-signature`), `x-searchlab-delivery-id` (compatible with `x-qj-delivery-id`), and `gate.completed` event handling, verify HMAC-SHA256, enforce `delivery_id` idempotency, parse `gate_run_id`, `round_id`, `status`, `mode`, `verdict`, `source_ref`, `metrics`, `failed_checks`, and `regressed_queries`, and SHALL update the matching release's `gate_verdict` and metrics summary.

#### Scenario: Successful gate callback
- **WHEN** a signed `gate.completed` payload with `verdict: "pass"` arrives for a known `gate_run_id`
- **THEN** the release's `gate_verdict` becomes `pass` and the gate page shows the metrics and empty regression list

#### Scenario: Duplicate gate callback ignored
- **WHEN** the same `x-searchlab-delivery-id` or `x-qj-delivery-id` is delivered twice
- **THEN** the system returns HTTP 200 and does not apply the state change twice

#### Scenario: Invalid signature rejected
- **WHEN** the HMAC signature does not match the raw body
- **THEN** the system returns HTTP 401 `invalid_signature` and makes no state change

### Requirement: TrafficLab publish and experiment linkage
The system SHALL allow `target: "trafficlab"` publishing only when a TrafficLab link is configured and enabled, record an optional `linked_experiment_id`, and expose the `ruleset_version` for experiment binding.

#### Scenario: Publish to TrafficLab
- **WHEN** an operator publishes a conflict-free release with `target: "trafficlab"`
- **THEN** the release becomes `published_experiment` and the response includes the immutable `ruleset_version`

#### Scenario: TrafficLab link missing
- **WHEN** a client publishes with `target: "trafficlab"` and no TrafficLab link is configured
- **THEN** the system returns HTTP 409 `integration_not_configured` without creating a release

#### Scenario: Bind experiment identifier
- **WHEN** the release is associated with `experiment_id: "exp_101"`
- **THEN** `linked_experiment_id` is stored and visible in the release history

### Requirement: TrafficLab conclusion webhook
The system SHALL accept `POST /v1/webhooks/trafficlab`, verify HMAC-SHA256 with the TrafficLab or standard signature headers, enforce `delivery_id` idempotency, parse the contract conclusion payload, and only allow terminal decisions with `human_confirmed === true` to change release status.

#### Scenario: Signed conclusion accepted
- **WHEN** a valid `experiment.concluded` request carries the TrafficLab delivery ID, signature, and a complete payload
- **THEN** the system records the delivery and evaluates the decision

#### Scenario: Rollout promotes the release
- **WHEN** a valid `experiment.concluded` webhook with `decision: "rollout"` and `human_confirmed: true` targets `rp-main-v13`
- **THEN** `rp-main-v13` moves from `published_experiment` to `active` and the previous active version becomes `superseded`

#### Scenario: Rollback marks the release
- **WHEN** a valid webhook with `decision: "rollback"` targets `rp-main-v13`
- **THEN** `rp-main-v13` becomes `rolled_back`; if it was the current active version, the previous stable version is reactivated

#### Scenario: Unconfirmed conclusion ignored
- **WHEN** a webhook carries `human_confirmed: false`
- **THEN** the system records the delivery as ignored, returns HTTP 200, and changes no release status

#### Scenario: Non-terminal decision ignored by default
- **WHEN** a webhook carries `decision: "extend"` and the link does not set `all_decisions: true`
- **THEN** the system ignores the decision and writes an audit note

#### Scenario: Non-terminal decision recorded without status change
- **WHEN** a webhook carries `decision: "extend"` and the link sets `all_decisions: true`
- **THEN** the system records the event and audit entry but keeps the release status unchanged

#### Scenario: Unknown ruleset version ignored
- **WHEN** a valid webhook references an unknown `ruleset_version`
- **THEN** the system records the delivery as ignored, returns HTTP 200 `{ "ignored": true }`, and writes an audit warning

#### Scenario: Duplicate conclusion is idempotent
- **WHEN** the same `x-trafficlab-delivery-id` is received again
- **THEN** the system returns HTTP 200 without repeating the transition or audit side effects

#### Scenario: Invalid TrafficLab signature rejected
- **WHEN** the `x-trafficlab-signature` does not match the raw request body
- **THEN** the system returns HTTP 401 `invalid_signature` and changes no release status

### Requirement: CaseLoop cluster consumption
The system SHALL provide `caseloop.listClusters` and `caseloop.getCluster` proxy Actions that read `GET /v1/clusters` and `GET /v1/clusters/:cluster_id` from the configured CaseLoop link, preserve pagination, sorting, `cluster_id`, `case_id`, and representative query fields, and return a structured error when the link is absent.

#### Scenario: Import cluster context into the workbench
- **WHEN** an operator opens the workbench cluster drawer with a configured CaseLoop link
- **THEN** the system returns problem clusters with `cluster_id`, title, status, root cause category, affected PV, case count, and representative queries

#### Scenario: CaseLoop not configured
- **WHEN** a client calls a CaseLoop Action without a configured link
- **THEN** the system returns HTTP 409 `integration_not_configured` and the UI hides the cluster import entry

### Requirement: CaseLoop outbound notifications
The system SHALL send best-effort signed `ruleset.published` and `ruleset.rolled_back` webhooks to `POST <caseloop_endpoint>/v1/webhooks/rulepilot` using the standard HMAC headers, with payload fields `event`, `ruleset_id`, `ruleset_version`, `target`, `cluster_ids`, `case_ids`, and `published_at`.

#### Scenario: Publish notifies CaseLoop
- **WHEN** a release containing `cluster_id: "clu_01"` becomes `published_experiment` or `active`
- **THEN** the system posts a `ruleset.published` event with `ruleset_version` and `cluster_ids: ["clu_01"]`

#### Scenario: Rollback notifies CaseLoop
- **WHEN** a release is rolled back
- **THEN** the system posts a `ruleset.rolled_back` event with the same version identity

#### Scenario: Outbound failure does not roll back
- **WHEN** the CaseLoop webhook times out or returns an error
- **THEN** the release transition remains committed and the failed outbound delivery is audited with an error status

### Requirement: Delivery API for immutable rulesets
The system SHALL expose `GET /v1/delivery/rulesets/:ruleset_version` for `delivery:read` tokens, resolve it within the token's tenant, return the exact Compiled Ruleset Envelope from `CONTRACTS.md` §3.5.B.5, support `If-None-Match` / `ETag` with 304, and emit `Vary: Authorization` with an immutable cache header.

#### Scenario: Gateway fetches a version
- **WHEN** a search gateway requests `rp-main-v12` with a valid `delivery:read` token
- **THEN** the system returns the envelope with `schema_version: "2.0"`, `ruleset_id`, `ruleset_slug`, `ruleset_version`, `status`, `compiled_at`, and the compiled `rules` array with the immutable cache header and `Vary: Authorization`

#### Scenario: ETag revalidation
- **WHEN** the gateway sends `If-None-Match` matching the current ETag
- **THEN** the system returns HTTP 304 with no body

#### Scenario: Unknown version
- **WHEN** the requested `ruleset_version` does not exist
- **THEN** the system returns HTTP 404 `release_not_found`

#### Scenario: Missing delivery scope
- **WHEN** a valid token without `delivery:read` calls the endpoint
- **THEN** the system returns HTTP 403 `forbidden_scope`

### Requirement: Delivery API for version listing
The system SHALL expose `GET /v1/delivery/rulesets?status=published_experiment,active` for `delivery:read` tokens, accept a comma-separated status allowlist (defaulting to `published_experiment,active`), scope results to the token's tenant, and return `items` entries containing `ruleset_id`, `ruleset_slug`, `ruleset_version`, `status`, and `created_at` with a short cache and `Vary: Authorization`.

#### Scenario: TrafficLab lists usable versions
- **WHEN** a TrafficLab variant form requests `GET /v1/delivery/rulesets?status=published_experiment,active`
- **THEN** the system returns the tenant's matching versions with `ruleset_id`, `ruleset_slug`, `ruleset_version`, `status`, and `created_at`

#### Scenario: Disallowed status filter
- **WHEN** a request supplies a status outside `published_experiment` or `active`
- **THEN** the system rejects it with HTTP 400 `invalid_params`

#### Scenario: Version listing requires delivery scope
- **WHEN** a token without `delivery:read` calls the listing endpoint
- **THEN** the system returns HTTP 403 `forbidden_scope`

### Requirement: Delivery API for the active version pointer
The system SHALL expose `GET /v1/delivery/rulesets/active?ruleset_id=...` returning the current active version in the same `schema_version: "2.0"` Compiled Ruleset Envelope with `Cache-Control` max-age 60, `ETag`, and `Vary: Authorization`, and SHALL accept `ruleset_slug` only as a convenience alias.

#### Scenario: Fetch active version
- **WHEN** a gateway requests the active ruleset for `ruleset_id: "rs_main"`
- **THEN** the system returns the active `ruleset_version` and its compiled payload with a 60-second cache header, an ETag, `Vary: Authorization`, and `schema_version: "2.0"`

#### Scenario: Fetch active version by slug alias
- **WHEN** a gateway requests `GET /v1/delivery/rulesets/active?ruleset_slug=main`
- **THEN** the system resolves the same Rule Set and returns the same envelope as the `ruleset_id` request

#### Scenario: No active release
- **WHEN** a Rule Set has no active release
- **THEN** the system returns HTTP 404 `no_active_release`

#### Scenario: Both identifiers supplied
- **WHEN** a request supplies both `ruleset_id` and `ruleset_slug`
- **THEN** the system resolves by `ruleset_id` and ignores the alias

### Requirement: Manual rollback
The system SHALL allow `approver` and `tenant_admin` to roll back a Rule Set to a prior `superseded` or historical `active` version within the same Rule Set, marking the current active release `rolled_back`, reactivating the target version, and updating the active pointer without changing any immutable content.

#### Scenario: Roll back to previous stable version
- **WHEN** an approver rolls back from `rp-main-v13` to `rp-main-v12`
- **THEN** `rp-main-v13` becomes `rolled_back`, `rp-main-v12` becomes `active`, and the Rule Set pointer updates

#### Scenario: No rollback target
- **WHEN** the Rule Set has no prior stable version to restore
- **THEN** the system returns HTTP 409 `no_rollback_target`

#### Scenario: Operator cannot roll back
- **WHEN** a user with `operator` role calls rollback
- **THEN** the system returns HTTP 403 `forbidden`

### Requirement: Release audit and webhook idempotency retention
The system SHALL audit every release transition and webhook delivery, record inbound `delivery_id` values in `webhook_deliveries` for at least seven days, and deduplicate repeated deliveries without repeating side effects.

#### Scenario: Transition audit
- **WHEN** a release changes status
- **THEN** an audit record captures actor, from status, to status, version, and reason

#### Scenario: Delivery id retention
- **WHEN** an inbound webhook is processed
- **THEN** its `delivery_id`, source, event, payload hash, and status remain queryable for at least seven days

### Requirement: Standalone-first release operation
The system SHALL keep immutable releases, production approval, manual rollback, Delivery APIs, and release history fully usable when QueryJudge, TrafficLab, and CaseLoop are not configured.

#### Scenario: No QueryJudge configured
- **WHEN** no QueryJudge link exists and a tenant opens release settings
- **THEN** the "require gate before production" option is unavailable and production publishing proceeds through human approval only

#### Scenario: No TrafficLab configured
- **WHEN** no TrafficLab link exists
- **THEN** experiment publishing is unavailable with `integration_not_configured`, while production approval and manual rollback remain available

#### Scenario: Delivery without sister systems
- **WHEN** only RulePilot and SearchGateway are deployed
- **THEN** SearchGateway can fetch immutable rulesets, the active pointer, and the active blocklist through the Delivery API
