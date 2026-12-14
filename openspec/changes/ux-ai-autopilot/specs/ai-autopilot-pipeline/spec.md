# Spec Delta

## Purpose

定义 AI 自动编排流水线与多词批量沙箱：把候选规则一路推进到不可变版本、QueryJudge 门禁和真实 TrafficLab 实验，同时保持失败可恢复、生产发布人工守卫不被绕过。

## ADDED Requirements

### Requirement: Multi-query batch sandbox preview

The system SHALL provide `workbench.batchPreview` to replay between 1 and 20 queries against the current draft ruleset using the shared deterministic execution kernel and the configured search adapter.

#### Scenario: Batch preview returns per-query diff
- **WHEN** an operator submits three queries with a valid ruleset and connector
- **THEN** the response contains one item per query with `before_items`, `after_items`, `diff`, `conflicts`, `query_hash`, and warnings

#### Scenario: Batch preview returns aggregate summary
- **WHEN** at least one query changes its ranking
- **THEN** the response summary reports improved, regressed, unchanged, and zero-result query counts plus average latency

#### Scenario: Duplicate queries
- **WHEN** the input contains the same normalized query more than once
- **THEN** the system evaluates it once, preserves first-seen order, and reports the deduplicated count

#### Scenario: Partial failure
- **WHEN** one query fails inside the search adapter but others succeed
- **THEN** the response returns successful items and a `failures` entry for the failed query without failing the whole request

#### Scenario: More than twenty queries
- **WHEN** an operator submits twenty-one queries
- **THEN** the action returns `invalid_params` with a field error explaining the maximum

### Requirement: Autopilot pipeline start

The system SHALL provide `autopilot.start` to create a persisted run from a cluster or anomalous query, ruleset, connector, and gate mode, and SHALL execute generation, validation, and batch preview as the first steps.

#### Scenario: Start from a cluster
- **WHEN** an operator starts autopilot for a cluster and a draft ruleset
- **THEN** the run is created with `queued` status, generation runs, and the run ends at `awaiting_adoption` with a suggestion and batch preview

#### Scenario: Start from an anomalous query
- **WHEN** an operator starts autopilot with a raw query instead of a cluster
- **THEN** the run stores `source.type: "query"` and proceeds through the same pipeline

#### Scenario: Blocking conflict stops the run
- **WHEN** generated rules produce a `blocking` conflict
- **THEN** the run stops at `validation_failed`, no version is created, and the conflict details are returned

#### Scenario: Preview failure stops the run
- **WHEN** every query in batch preview fails
- **THEN** the run stops at `preview_failed` and preserves the suggestion for manual inspection

#### Scenario: Duplicate run
- **WHEN** the same actor starts an autopilot run twice for the same ruleset and source while the first run is active
- **THEN** the system returns the existing run instead of creating a duplicate

### Requirement: Human adoption checkpoint

The autopilot SHALL require an explicit adoption step before creating an immutable version, and SHALL allow the operator to deselect individual candidate rules.

#### Scenario: Adopt selected rules
- **WHEN** an operator selects two of three candidate rules and continues
- **THEN** only the selected rules are accepted into the draft ruleset and the run advances to version creation

#### Scenario: Low-confidence confirmation
- **WHEN** a selected rule is marked `needs_review`
- **THEN** the UI requires an explicit confirmation and the run records that confirmation in the audit trail

#### Scenario: No rules selected
- **WHEN** an operator continues without selecting any rule
- **THEN** the run remains at `awaiting_adoption` and returns an actionable validation error

### Requirement: Immutable version creation

The autopilot SHALL create a release version through the existing `release.create` action, persist the batch preview snapshot, and store the resulting `ruleset_version` on the run.

#### Scenario: Version created after adoption
- **WHEN** adoption succeeds and the draft has no blocking conflict
- **THEN** the run creates a version, stores `ruleset_version`, and includes the batch preview snapshot in the release

#### Scenario: Version collision
- **WHEN** the derived version already exists
- **THEN** the run stops at `version_failed` and offers a retry with a new sequence instead of overwriting the immutable version

### Requirement: QueryJudge gate submission and resume

The autopilot SHALL submit a QueryJudge gate using batch preview queries and baseline/candidate items, store `gate_run_id`, wait asynchronously, and resume only on a `pass` verdict.

#### Scenario: Gate submitted
- **WHEN** a version is created and QueryJudge is connected
- **THEN** the run calls the existing gate submission action with `fast_llm` or `hybrid_async`, stores `gate_run_id`, and moves to `waiting_gate`

#### Scenario: Gate callback passes
- **WHEN** the QueryJudge `gate.completed` webhook returns `verdict: "pass"`
- **THEN** the matching run moves to `creating_experiment` and records gate metrics and `round_id`

#### Scenario: Gate callback fails
- **WHEN** the webhook returns `fail` or `inconclusive`
- **THEN** the run stops at `gate_failed`, shows failed checks and regressed queries, and never creates an experiment

#### Scenario: QueryJudge not connected
- **WHEN** no QueryJudge link is configured
- **THEN** the run stops before gate submission with `integration_not_configured` and the version remains available for manual gate submission

#### Scenario: Callback lost
- **WHEN** a run remains in `waiting_gate` and the operator triggers `autopilot.continue`
- **THEN** the system queries the gate result by `gate_run_id`, updates the run, and either resumes or stays waiting with a refreshed timestamp

### Requirement: Real TrafficLab experiment creation

The system SHALL call TrafficLab `POST /v1/experiments` after a passing gate, and SHALL write `linked_experiment_id` and the experiment target only after a successful response.

#### Scenario: Experiment created
- **WHEN** a gate passes and the TrafficLab link is configured
- **THEN** the system sends the ruleset version, one treatment variant, metrics, and source reference with an idempotency key, then stores the returned `experiment_id`

#### Scenario: Experiment response missing identifier
- **WHEN** TrafficLab returns a success status without `experiment_id`
- **THEN** the run stops at `experiment_failed`, no local experiment ID is written, and the raw upstream error is summarized

#### Scenario: Experiment request fails
- **WHEN** TrafficLab returns a 5xx or times out
- **THEN** the run retries once idempotently, then stops at `experiment_failed` and allows a manual retry

#### Scenario: TrafficLab not connected
- **WHEN** no TrafficLab link is configured
- **THEN** the run stops at `experiment_failed` with `integration_not_configured` and the UI offers a link to integration settings

#### Scenario: Publish action no longer a shell
- **WHEN** `release.publish` is called with `target: "trafficlab"` and no `experiment_id` from the caller
- **THEN** the action creates the experiment through TrafficLab rather than transitioning to `published_experiment` with a null experiment

#### Scenario: Experiment creation succeeds but local transition fails
- **WHEN** TrafficLab returns an `experiment_id` but the local release transition fails
- **THEN** the system records the experiment ID on the run, surfaces `local_transition_failed`, and provides a reconciliation retry that does not create a second experiment

### Requirement: Human production guard

The autopilot SHALL never approve, publish to production, or roll back production, and existing human role and two-person approval rules SHALL continue to apply.

#### Scenario: Autopilot cannot publish production
- **WHEN** an autopilot run targets production
- **THEN** the request is rejected with `production_publish_requires_human` and the run never advances beyond experiment creation

#### Scenario: Agent token starts autopilot
- **WHEN** an API token with `rules:write` starts an autopilot run
- **THEN** generation, preview, version creation, gate submission, and experiment creation are allowed, but approval and production publishing remain forbidden

#### Scenario: Two-person approval still required
- **WHEN** an experiment later needs production promotion
- **THEN** the existing approval flow requires a second reviewer when the tenant setting is enabled

### Requirement: Run observability and recovery

The system SHALL expose `autopilot.get` and `autopilot.list` with step-level status, timestamps, attempts, errors, and output references, and SHALL allow retrying a failed run from its failed step.

#### Scenario: Run detail shows every step
- **WHEN** an operator opens a completed run
- **THEN** the response lists steps from generation through experiment creation with status, duration, and references

#### Scenario: Retry failed step
- **WHEN** an operator retries a run stopped at `experiment_failed`
- **THEN** the system resumes at experiment creation without regenerating rules or creating another version

#### Scenario: Cancel active run
- **WHEN** an operator cancels a run in `awaiting_adoption`
- **THEN** the run becomes `cancelled` and no version is created

#### Scenario: Tenant isolation
- **WHEN** a user requests a run belonging to another tenant
- **THEN** the action returns `not_found`

### Requirement: Autopilot audit trail

The system SHALL append immutable audit records for start, adoption, version creation, gate submission, gate result, experiment creation, retry, and cancellation.

#### Scenario: Run lifecycle audited
- **WHEN** a run reaches `completed`
- **THEN** the audit trail contains each lifecycle transition with actor, run ID, ruleset version, gate run ID, and experiment ID

#### Scenario: Retry audited
- **WHEN** an operator retries a failed step
- **THEN** the audit records the previous error code and the retry attempt number
