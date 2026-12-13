# Spec Delta

## Purpose

Sandbox Top-K diff simulation, immutable Rule Set release versioning and rollback, lightweight rule delivery API, TrafficLab conclusion webhooks, and MCP server exposure.

## ADDED Requirements

### Requirement: Sandbox Top-K impact simulation
The system SHALL simulate a Rule Set against a configured search connector for sample or CaseLoop-linked queries, returning before/after Top-K item lists (`before_top5`, `after_top5`) without mutating production traffic.

#### Scenario: Sandbox preview returns before and after Top-K
- **WHEN** a user or AI Agent runs sandbox simulation for a `draft` Rule Set with `test_queries`
- **THEN** the system queries the baseline search connector, applies the draft rules in memory, and returns per-query `before_top5` and `after_top5` diffs

### Requirement: Immutable Rule Set publishing and rollback
The system SHALL lock a validated Rule Set into an immutable `release_version` targeted at either `trafficlab` (experimentation) or `production` (requiring explicit human approval), and support one-click rollback to a prior `release_version`.

#### Scenario: Unapproved production publish rejected
- **WHEN** an AI Agent calls publish with `target: "production"` without `human_approval_token`
- **THEN** the system rejects the request with HTTP 403 `approval_required`

#### Scenario: Publish to TrafficLab succeeds
- **WHEN** an operator or Agent publishes a conflict-free Rule Set with `target: "trafficlab"`
- **THEN** the system creates an immutable `release_version` in `published_experiment` status

### Requirement: Lightweight rule delivery API and TrafficLab webhook
The system SHALL expose a fast, read-only delivery endpoint returning active `production` or `trafficlab`-scoped `release_version` rules for search gateways, and a signed webhook endpoint to promote or roll back a `release_version` when TrafficLab concludes an experiment.

#### Scenario: Gateway fetches rules by version
- **WHEN** a search gateway requests `/v1/delivery/rulesets/:version` with a valid delivery token
- **THEN** the system returns the immutable compiled ruleset JSON with cache headers

#### Scenario: TrafficLab conclusion webhook promotes or rolls back
- **WHEN** TrafficLab posts a signed `experiment.concluded` webhook with `decision: "rollout"` or `"rollback"`
- **THEN** RulePilot updates the bound `release_version` status accordingly and records an audit log entry

### Requirement: RulePilot MCP server
The system SHALL provide `rulepilot-mcp` exposing the RulePilot action catalog (including `rulepilot.draft`, `rulepilot.simulate`, `rulepilot.publish`, `rulepilot.rollback`) over stdio/HTTP.

#### Scenario: Agent invokes MCP tool to draft and simulate
- **WHEN** an MCP client calls `rulepilot.draft` followed by `rulepilot.simulate`
- **THEN** `rulepilot-mcp` returns structured JSON including `ruleset_id`, `conflict_warnings`, and `diff_results`
