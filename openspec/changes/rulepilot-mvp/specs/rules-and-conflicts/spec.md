# Spec Delta

## Purpose

Structured intervention rule drafting, schema validation, CaseLoop linkage, and intra-ruleset conflict detection for RulePilot.

## ADDED Requirements

### Requirement: Structured MVP intervention rule drafting
The system SHALL allow drafting rules in a Rule Set across five MVP intervention types (`synonym`, `pin`, `boost`, `block`, `rewrite`) with trigger (`exact`, `contains`, `regex` and `query_pattern`), typed action payload, optional `expires_at`, and optional `cluster_id` / `case_id` provenance from CaseLoop.

#### Scenario: Valid synonym and pin rules drafted
- **WHEN** an operator or AI Agent submits a draft containing a `synonym` rule and a `pin` rule for a CaseLoop `cluster_id`
- **THEN** the system persists a `draft` Rule Set with a unique `ruleset_id`, increments its draft revision, and returns `conflict_warnings`

#### Scenario: Invalid rule payload rejected
- **WHEN** a `pin` or `block` rule is submitted without `item_ids` or with an invalid regex trigger
- **THEN** the system rejects the draft with HTTP 400 `invalid_params` and field-level validation errors

### Requirement: Intra-ruleset conflict detection
The system SHALL detect conflicting rules within a Rule Set (such as the same `query_pattern` and `item_id` being both `pin`/`boost` and `block`, or duplicate conflicting `rewrite` targets) and return structured `conflict_warnings`.

#### Scenario: Contradictory pin and block detected
- **WHEN** a Rule Set contains both `pin` and `block` for `sku_10086` on overlapping trigger `苹果16pro`
- **THEN** the system flags a conflict warning identifying both rule IDs and the overlapping target
