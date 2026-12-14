# Spec Delta

## Purpose

定义以 AI 自动修复为中心的运营驾驶舱：用户从问题簇或异常搜索词出发，查看 AI 方案与改前/改后对比，一键采纳并推进版本、门禁与实验，同时保留人工 7 原语与紧急黑名单作为兜底。

## ADDED Requirements

### Requirement: AI-first workbench entry

The system SHALL open `/workbench` in an AI cockpit view by default, offering a problem cluster picker and an abnormal query input as the two starting points for AI suggestions.

#### Scenario: Select a problem cluster
- **WHEN** an operator opens the workbench and CaseLoop or demo clusters are available
- **THEN** the cockpit lists clusters with title, affected PV, root cause summary, and representative queries, and allows selecting one

#### Scenario: Enter an abnormal query
- **WHEN** an operator types an abnormal search query instead of selecting a cluster
- **THEN** the cockpit uses that query as the suggestion source and keeps it visible in the summary

#### Scenario: No AI provider
- **WHEN** no LLM provider is configured
- **THEN** the cockpit shows an AI-unavailable notice, keeps the query and cluster selection, and offers the manual rule drawer without blocking preview

#### Scenario: No clusters available
- **WHEN** CaseLoop is not connected and demo data is not enabled
- **THEN** the cluster picker shows an empty state with a link to integration settings and the query input remains usable

### Requirement: AI suggestion review

The system SHALL display generated candidate rules with primitive type, plain-language summary, confidence, recommendation reason, and source provenance before adoption.

#### Scenario: Suggestion cards
- **WHEN** AI returns three candidate rules
- **THEN** the cockpit shows three selectable cards with type labels, confidence bars, reasons, and related cluster or case references

#### Scenario: Low-confidence review
- **WHEN** a candidate is below the confidence threshold
- **THEN** the card shows a review warning and adoption requires an explicit confirmation

#### Scenario: Conflict warning before adoption
- **WHEN** candidate rules introduce a blocking conflict with existing rules
- **THEN** the cockpit marks the affected cards, disables adoption, and links to the conflicting rules

#### Scenario: Technical details collapsed
- **WHEN** an operator views a suggestion
- **THEN** raw payloads and field identifiers are hidden under a collapsible technical details section

### Requirement: Before-and-after comparison

The cockpit SHALL run single-query and batch sandbox previews and present per-query and aggregate before/after differences without requiring manual query copying.

#### Scenario: Single query preview
- **WHEN** an operator previews the selected suggestion for one query
- **THEN** the cockpit shows promoted, demoted, blocked, added, and removed items with rank changes

#### Scenario: Batch preview
- **WHEN** an operator runs batch preview for the cluster representative queries
- **THEN** the cockpit shows summary counts and lets the operator switch between per-query diffs

#### Scenario: Partial preview failure
- **WHEN** one query fails in batch preview
- **THEN** successful queries remain viewable and the failed query is listed with a retry action

#### Scenario: Preview uses shared kernel
- **WHEN** any preview runs
- **THEN** the result reports `simulated_mode` and uses the same execution semantics as the delivery runtime

### Requirement: One-click adoption and pipeline timeline

The cockpit SHALL let an operator adopt selected suggestions and continue through version creation, QueryJudge gate submission, and TrafficLab experiment creation with an always-visible step timeline.

#### Scenario: Adopt and create version
- **WHEN** an operator clicks adopt on selected suggestions
- **THEN** the cockpit creates draft rules, creates an immutable version, and shows the resulting `ruleset_version`

#### Scenario: Gate step
- **WHEN** the version is created and QueryJudge is connected
- **THEN** the timeline shows gate submission and current status, including `gate_run_id` in technical details

#### Scenario: Gate failure
- **WHEN** the gate returns fail or inconclusive
- **THEN** the cockpit shows failed checks, regressed queries, and a retry or edit action, and does not show a success experiment

#### Scenario: Experiment created
- **WHEN** the gate passes and TrafficLab is connected
- **THEN** the cockpit shows the real `experiment_id`, experiment status, and a link to the release history

#### Scenario: Experiment failure
- **WHEN** experiment creation fails
- **THEN** the cockpit shows the upstream reason and a retry action without displaying a fake experiment ID

### Requirement: Manual intervention fallback

The cockpit SHALL retain the seven-primitive rule drawer, quick pin, bury, and per-query block dialogs, and the emergency global blocklist dialog as secondary manual controls.

#### Scenario: Open manual drawer
- **WHEN** an operator switches from the AI cockpit to manual mode
- **THEN** the seven-primitive drawer opens with existing authoring, validation, and preview behavior

#### Scenario: Quick pin
- **WHEN** an operator pins an item to position N from a result card
- **THEN** a draft pin rule is created for that item and the preview refreshes

#### Scenario: Quick bury
- **WHEN** an operator buries an item by multiplier or to the bottom
- **THEN** a draft bury rule is created and the preview reflects the new order

#### Scenario: Per-query block
- **WHEN** an operator blocks an item for the current query
- **THEN** a block rule scoped to that query is created without affecting other queries

#### Scenario: Emergency global blocklist
- **WHEN** a `safety_operator` or `tenant_admin` opens the emergency dialog from a card
- **THEN** the dialog requires a reason of at least five characters and clearly states that it bypasses experiment rollout

#### Scenario: Manual mode is clearly secondary
- **WHEN** the cockpit displays both modes
- **THEN** AI is the default tab and manual intervention is labeled as precise or emergency control rather than a competing primary action

### Requirement: Complete version and release chain

The system SHALL provide UI actions to create a version, submit a QueryJudge gate, request approval, approve or reject, and publish to experiment or production in accordance with role permissions and tenant settings.

#### Scenario: Create version from ruleset detail
- **WHEN** an operator with rule write permission clicks create version
- **THEN** the UI confirms the new immutable version, shows the conflict summary, and refreshes the release list

#### Scenario: Submit gate
- **WHEN** an operator submits a version to QueryJudge
- **THEN** the UI shows the selected mode, gate status, and metrics when complete

#### Scenario: Request and grant approval
- **WHEN** an operator requests approval and an approver reviews the release
- **THEN** the approver sees the rule diff, preview snapshot, gate result, and cluster provenance and can approve or reject with a reason

#### Scenario: Publish experiment
- **WHEN** an approver or operator publishes an approved version to TrafficLab
- **THEN** the UI shows the real experiment identifier returned by TrafficLab and updates the release status

#### Scenario: Publish production blocked
- **WHEN** a user lacks production permission or the required gate or approval is missing
- **THEN** the publish production action is disabled with the specific blocking reason

#### Scenario: Viewer read-only
- **WHEN** a `viewer` opens the cockpit and release pages
- **THEN** all mutation controls are disabled and the pages remain readable

### Requirement: Cockpit state and resilience

The cockpit SHALL cover loading, empty, error, read-only, and integration-missing states, and SHALL preserve unsaved work when a request fails.

#### Scenario: Loading skeleton
- **WHEN** the cockpit loads clusters or suggestions
- **THEN** it shows a skeleton instead of an empty state

#### Scenario: Empty suggestion
- **WHEN** AI returns no valid candidate rule
- **THEN** the cockpit explains why, offers retry, and keeps the query and selected cluster

#### Scenario: Retryable error
- **WHEN** a request fails due to network or upstream error
- **THEN** the cockpit shows an error state with retry and keeps the current draft and selections

#### Scenario: Integration missing
- **WHEN** QueryJudge or TrafficLab is not connected
- **THEN** the relevant step is marked not connected, the reason is explained, and earlier steps remain usable

### Requirement: Cockpit responsive layout

The cockpit SHALL adapt its context, suggestion, and comparison regions across desktop, tablet, and mobile breakpoints without horizontal scrolling.

#### Scenario: Desktop three regions
- **WHEN** the viewport is at least 1280px wide
- **THEN** context, suggestions, and comparison are visible together

#### Scenario: Tablet stacked panels
- **WHEN** the viewport is between 768px and 1279px
- **THEN** the regions stack or move into drawers while keeping the primary action reachable

#### Scenario: Mobile single column
- **WHEN** the viewport is below 768px
- **THEN** the cockpit renders a single column with a sticky primary action and no horizontal overflow
