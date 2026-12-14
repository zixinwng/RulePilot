# Spec Delta

## Purpose

定义 RulePilot 内置的 AI 规则生成能力：从 CaseLoop 问题簇或异常搜索词出发，生成可解释、可追溯、可校验的 7 原语候选规则，并保证 AI 永不静默改写生产规则。

## ADDED Requirements

### Requirement: LLM provider abstraction

The system SHALL provide a provider abstraction with Cloudflare Workers AI and OpenAI-compatible HTTP implementations, selected by explicit request, tenant setting, environment variable, Worker binding, or OpenAI-compatible fallback in that order.

#### Scenario: Worker uses Workers AI binding
- **WHEN** a Worker request runs in an environment with an `AI` binding and no explicit provider override
- **THEN** `ai.suggestRules` uses the Workers AI provider and records the provider name and model name in the suggestion

#### Scenario: Node uses OpenAI-compatible endpoint
- **WHEN** `RULEPILOT_AI_BASE_URL` and `RULEPILOT_AI_API_KEY` are configured on the Node host
- **THEN** the system calls the OpenAI-compatible chat completions endpoint with the configured model and a JSON response format request

#### Scenario: No provider configured
- **WHEN** no provider, binding, or OpenAI-compatible credentials are available
- **THEN** `ai.suggestRules` returns `ai_not_configured` with an actionable message and the workbench keeps the manual rule drawer available

#### Scenario: Provider timeout
- **WHEN** the LLM does not respond within the configured timeout
- **THEN** the action returns `ai_timeout`, the suggestion is marked `failed`, and the user can retry without losing the selected cluster or query

### Requirement: Generate rules from a CaseLoop problem cluster

The system SHALL accept a `cluster_id` with optional `case_ids` and generate candidate rules limited to the existing seven primitives, using cluster metadata, root cause, representative queries, and supporting cases as prompt context.

#### Scenario: Generate synonym from a cluster
- **WHEN** an operator requests suggestions for a cluster whose representative queries include `iphone16pro` and supporting cases show a rewritten query `苹果16 pro`
- **THEN** the response includes a `synonym` candidate with `match`, `payload`, a recommendation reason, and `source_cluster_id`

#### Scenario: Cluster context includes provenance
- **WHEN** a suggestion is generated from a cluster and one supporting case
- **THEN** the suggestion source contains `type: "cluster"`, `cluster_id`, the selected `case_ids`, and every generated rule may carry a `source_case_id`

#### Scenario: CaseLoop unavailable
- **WHEN** the CaseLoop link is not configured or the cluster request fails
- **THEN** the action returns `integration_not_configured` or `upstream_error` and does not attempt to hallucinate cluster context

#### Scenario: Prompt context is bounded
- **WHEN** a cluster contains more representative queries or cases than the prompt budget allows
- **THEN** the system deterministically truncates context, records the truncation warning, and still returns a valid suggestion or a clear failure

### Requirement: Generate rules from an anomalous search query

The system SHALL accept an abnormal search query with an optional ruleset and connector, and generate candidate rules that address recall, ranking, or filtering intent while preserving the original query as provenance.

#### Scenario: Generate from a raw query
- **WHEN** an operator enters the abnormal query `蓝牙耳机 降噪` without a cluster
- **THEN** the suggestion source contains `type: "query"`, `query`, and no `cluster_id`, and candidate rules are scoped to that query where appropriate

#### Scenario: Query-based suggestion is previewable
- **WHEN** a query-based suggestion is returned with a connector
- **THEN** the response includes enough match and payload data for the workbench to run a sandbox preview without additional editing

### Requirement: Explainable confidence and rationale

The system SHALL attach to each candidate rule a confidence between `0` and `1`, a human-readable reason, and a review state derived from a configurable threshold.

#### Scenario: High-confidence suggestion
- **WHEN** a candidate rule has confidence `0.86`
- **THEN** the UI marks it as ready to adopt and still requires an explicit human adoption action

#### Scenario: Low-confidence suggestion
- **WHEN** a candidate rule has confidence below the review threshold
- **THEN** the system marks it `needs_review`, explains why, and rejects adoption unless the caller explicitly confirms low confidence

#### Scenario: Missing rationale
- **WHEN** the model returns a rule without a reason or with an empty reason
- **THEN** the system rejects that rule as `ai_invalid_rule` and reports the missing field

### Requirement: AI output safety validation

The system SHALL validate every generated rule against the existing primitive schema, reject unsupported primitives and unsafe regex patterns, and never execute model-provided code or SQL.

#### Scenario: Unsupported primitive
- **WHEN** the model returns a rule type outside `rewrite`, `synonym`, `fallback`, `boost`, `bury`, `pin`, and `block`
- **THEN** the system drops that rule, reports `ai_invalid_rule`, and keeps other valid candidates

#### Scenario: ReDoS pattern
- **WHEN** a generated `regex` match exceeds the configured complexity or fails the ReDoS check
- **THEN** the rule is rejected before persistence and the response explains that the pattern is unsafe

#### Scenario: Prompt injection in cluster text
- **WHEN** cluster text contains instructions attempting to change system behavior or expose secrets
- **THEN** the text is treated as untrusted data, the output is still schema-validated, and no secret or system prompt is returned

#### Scenario: Oversized payload
- **WHEN** a generated payload exceeds field length or list size limits
- **THEN** the system rejects the rule with a field-level validation error instead of truncating silently

### Requirement: Persist and adopt AI suggestions

The system SHALL persist each suggestion with its source, model, confidence, status, and rules, and SHALL create draft rules only after an authorized human accepts the suggestion.

#### Scenario: Suggestion persisted before display
- **WHEN** `ai.suggestRules` succeeds
- **THEN** the suggestion is stored with status `ready` and the response returns a stable `suggestion_id`

#### Scenario: Accept suggestion creates draft rules
- **WHEN** an `operator`, `approver`, or `tenant_admin` accepts a suggestion for a ruleset
- **THEN** the selected rules are created as draft rules in that ruleset with `source_cluster_id` and `source_case_id` preserved, and the suggestion becomes `accepted`

#### Scenario: Accept is atomic
- **WHEN** one selected rule fails schema or conflict validation during acceptance
- **THEN** no rules from that acceptance are created, the suggestion remains adoptable, and the field-level error is returned

#### Scenario: Duplicate acceptance
- **WHEN** the same suggestion acceptance request is repeated
- **THEN** the system returns the existing accepted result without creating duplicate rules

#### Scenario: Viewer cannot generate or accept
- **WHEN** a `viewer` or `safety_operator` calls `ai.suggestRules` or `ai.acceptSuggestion`
- **THEN** the action returns `forbidden` and the UI explains which role is required

### Requirement: AI usage audit

The system SHALL append an immutable audit record for generation and adoption without storing API keys, full prompts, or customer secrets.

#### Scenario: Generation audited
- **WHEN** a suggestion is generated
- **THEN** the audit record includes actor, tenant, source cluster or query hash, provider, model, latency, and token usage

#### Scenario: Adoption audited
- **WHEN** a suggestion is adopted
- **THEN** the audit record includes the suggestion ID, ruleset ID, created rule IDs, and resulting conflict summary

#### Scenario: Secrets excluded
- **WHEN** either audit record is queried through the audit page
- **THEN** no API key, authorization header, or full prompt text is present
