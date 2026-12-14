# Spec Delta

## Purpose

定义公开落地页与文案治理：`/` 与认证工作台分离，提供可交互的 Demo 体验；所有前端文案收敛到单一语言文件，并通过自动化守卫阻止术语回潮与硬编码。

## ADDED Requirements

### Requirement: Public interactive landing page

The system SHALL serve a public interactive landing page at `/` that is reachable without authentication and visually distinct from the authenticated console shell.

#### Scenario: Unauthenticated visit
- **WHEN** an unauthenticated visitor opens `/`
- **THEN** the landing page renders without redirecting to login

#### Scenario: Authenticated visit
- **WHEN** an authenticated user opens `/`
- **THEN** the landing page remains viewable and offers a clear entry back to the console

#### Scenario: Console routes unchanged
- **WHEN** a user opens `/workbench` without a session
- **THEN** the router still redirects to login with the original destination

#### Scenario: Public metadata
- **WHEN** the landing page renders
- **THEN** it sets a public page title and description without exposing tenant or user data

### Requirement: Landing page content and interaction

The landing page SHALL explain the product in operator language and include an interactive three-step demonstration of choosing a problem, reviewing an AI-generated fix, and seeing the gate and experiment result.

#### Scenario: Three-step demo
- **WHEN** a visitor steps through the landing demo
- **THEN** each step shows a concrete before/after state without requiring login

#### Scenario: Value proposition
- **WHEN** a visitor reads the hero section
- **THEN** it states that AI drafts search interventions, humans stay in control, and every release is gated and reversible

#### Scenario: Capability overview
- **WHEN** a visitor scrolls to capabilities
- **THEN** the page explains rule generation, batch replay, quality gates, experiments, and emergency blocklist in plain language

#### Scenario: No fabricated metrics
- **WHEN** the landing page shows outcome numbers
- **THEN** they are labeled as illustrative or omitted; the page does not present invented customer metrics as facts

#### Scenario: Responsive landing
- **WHEN** the landing page renders below 768px
- **THEN** the hero, demo, and capability sections stack without horizontal scrolling

### Requirement: Demo entry from landing page

The system SHALL show a demo entry on the landing page driven by `/api/demo/status`, and SHALL explain when the demo is unavailable.

#### Scenario: Demo available
- **WHEN** the status endpoint returns `enabled: true`
- **THEN** the page shows a one-click demo entry and the two available demo roles

#### Scenario: Demo unavailable
- **WHEN** the status endpoint returns `enabled: false` or fails
- **THEN** the page hides the one-click entry, keeps the normal login entry, and shows a non-blocking explanation

#### Scenario: Demo entry result
- **WHEN** a visitor activates the demo entry
- **THEN** the visitor enters the demo tenant workbench through the demo quick-session endpoint or an explicit role choice, and can return to the landing page

#### Scenario: Demo entry does not leak credentials
- **WHEN** the landing page displays demo roles
- **THEN** it shows demo labels and emails without exposing password hashes or session tokens

### Requirement: Single locale source

The system SHALL keep all user-facing frontend copy in `packages/web/src/locales/zh-CN.ts`, and `.vue` files SHALL NOT contain hard-coded Chinese text.

#### Scenario: Template copy uses keys
- **WHEN** a `.vue` template displays a label, title, hint, error, or empty state
- **THEN** it resolves the text through the i18n `t()` function

#### Scenario: Script copy uses keys
- **WHEN** a `.vue` script produces a message, validation error, or status label
- **THEN** it uses a locale key rather than a Chinese string literal

#### Scenario: Locale file organized by domain
- **WHEN** a developer adds copy
- **THEN** the key is added under an existing domain group such as `landing`, `workbench`, `ai`, `autopilot`, `gates`, `releases`, or `errors`

#### Scenario: Missing key
- **WHEN** a template references a key that does not exist
- **THEN** the terminology test fails with the missing key and file name

### Requirement: Terminology cleanup

The system SHALL remove ambiguous or internal terminology from user-facing copy, including `姐妹系统`, bare field identifiers, raw JSON, mixed-language fragments, and unexplained acronyms.

#### Scenario: Replace sister-system wording
- **WHEN** integrations are described in the UI
- **THEN** the copy uses `外部系统` or `系统集成` and never `姐妹系统`

#### Scenario: Explain status values
- **WHEN** a release or gate status is displayed
- **THEN** the UI shows a localized plain-language label rather than `pending_approval`, `published_experiment`, or `pass` as raw values

#### Scenario: Technical details disclosure
- **WHEN** a user needs `ruleset_version`, `gate_run_id`, `experiment_id`, or a JSON payload
- **THEN** the value is available inside a labeled technical details disclosure with copy support, not as primary body copy

#### Scenario: Acronym first use
- **WHEN** `NDCG` appears for the first time on a page
- **THEN** it is accompanied by a plain-language explanation such as `排序质量分`

#### Scenario: Mixed-language cleanup
- **WHEN** a label mixes Chinese and English without explanation
- **THEN** it is rewritten in consistent Chinese or the English term is explained and kept intentionally

### Requirement: Automated terminology guard

The system SHALL provide `terminology.test.ts` that fails on hard-coded Chinese in `.vue` files, banned terms, missing locale keys, or missing page titles.

#### Scenario: Hard-coded Chinese detected
- **WHEN** a `.vue` file contains a Chinese character outside the locale source
- **THEN** the test fails and reports the file, line, and character snippet

#### Scenario: Banned term detected
- **WHEN** `zh-CN.ts` contains `姐妹系统` or another banned term
- **THEN** the test fails with the offending key and suggested replacement

#### Scenario: Route title coverage
- **WHEN** a route has a navigation entry or page header
- **THEN** the test confirms a corresponding title key exists

#### Scenario: Guard runs with web tests
- **WHEN** `pnpm --filter @rulepilot/web test` runs
- **THEN** the terminology guard executes and blocks the suite on failure

### Requirement: Actionable error copy

The system SHALL map backend error codes to readable, actionable messages and SHALL avoid exposing stack traces, raw upstream bodies, or internal action names in the primary UI.

#### Scenario: Known error code
- **WHEN** the API returns `conflict_blocking`, `gate_not_passed`, `integration_not_configured`, `ai_not_configured`, `ai_timeout`, or `demo_read_only`
- **THEN** the UI shows a localized explanation and a next action

#### Scenario: Unknown error code
- **WHEN** the API returns an unmapped error code
- **THEN** the UI shows a generic actionable message and keeps the code available in technical details

#### Scenario: No raw upstream body
- **WHEN** an external system fails
- **THEN** the primary error copy summarizes the failure without dumping the raw response body

#### Scenario: Error copy test coverage
- **WHEN** the terminology guard runs
- **THEN** every known error code used by the web client has a readable locale entry
