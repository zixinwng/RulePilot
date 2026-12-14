# Spec Delta

## Purpose

定义 Cloudflare `[env.demo]` 公开演示环境：零配置体验 AI 驾驶舱与发布链路，同时隔离真实数据、拦截破坏性操作，并以确定性替身代替外部系统。

## ADDED Requirements

### Requirement: Cloudflare demo environment configuration

The system SHALL provide a Worker `[env.demo]` configuration with an independent D1 database, Workers AI binding, demo mode flag, demo tenant slug, and a documented deploy command.

#### Scenario: Demo deploy uses isolated resources
- **WHEN** an operator runs the documented demo deploy command
- **THEN** the Worker is deployed to the demo environment with its own D1 database and AI binding, not the production D1 database

#### Scenario: Demo mode flag
- **WHEN** `RULEPILOT_DEMO_MODE` is `true` in the demo environment
- **THEN** the app enables demo routes, demo guards, and deterministic integration substitutes

#### Scenario: Production not affected
- **WHEN** the demo environment is deployed
- **THEN** production environment variables, secrets, and D1 data remain unchanged

### Requirement: Public demo status endpoint

The system SHALL expose `GET /api/demo/status` without authentication and SHALL return demo availability, tenant display information, demo accounts, enabled capabilities, seed version, and simulated integration names.

#### Scenario: Demo enabled
- **WHEN** an unauthenticated visitor requests the status endpoint in demo mode
- **THEN** the response returns `enabled: true` with two demo accounts and capability identifiers, and contains no real secret or token

#### Scenario: Demo disabled
- **WHEN** the status endpoint is requested outside demo mode
- **THEN** it returns `enabled: false` and the landing page does not show the one-click demo entry

#### Scenario: Status is cacheable and safe
- **WHEN** the demo status response is cached by a CDN
- **THEN** it contains no session data, no password hash, and no tenant-private configuration

### Requirement: Seeded demo accounts

The demo environment SHALL provide two demo accounts representing a `tenant_admin` and an `approver`, with public demo credentials that only work inside the demo tenant.

#### Scenario: Demo administrator login
- **WHEN** a visitor uses the demo administrator account
- **THEN** the session is scoped to the `demo` tenant and can generate suggestions, adopt rules, create versions, and submit gates

#### Scenario: Demo approver login
- **WHEN** a visitor switches to the demo approver account
- **THEN** the session can approve the seeded pending release and demonstrate the two-person approval step

#### Scenario: Demo credentials do not work elsewhere
- **WHEN** demo credentials are used against a non-demo tenant slug
- **THEN** authentication fails and no session is created

#### Scenario: Demo session expiry
- **WHEN** a demo session exceeds the configured short lifetime
- **THEN** the session expires and the visitor can re-enter the demo from the landing page

### Requirement: Demo quick session

The demo environment SHALL provide `POST /api/demo/session` to create a short-lived session for one of the two demo roles without exposing the demo password to the browser.

#### Scenario: Quick session for administrator
- **WHEN** a visitor selects the demo administrator role on the landing page
- **THEN** the endpoint creates a short-lived session for the demo `tenant_admin` member and returns the demo workbench destination

#### Scenario: Quick session for approver
- **WHEN** a visitor selects the demo approver role
- **THEN** the endpoint creates a short-lived session for the demo `approver` member so the visitor can demonstrate two-person approval

#### Scenario: Invalid role
- **WHEN** the endpoint receives a role outside `tenant_admin` and `approver`
- **THEN** it returns `invalid_params` and creates no session

#### Scenario: Demo disabled
- **WHEN** the quick-session endpoint is called outside demo mode
- **THEN** it returns `not_found` and no session is created

#### Scenario: No credential leakage
- **WHEN** the quick-session response is inspected
- **THEN** it contains no password, password hash, API token, or session token in the JSON body

### Requirement: Idempotent demo seed data

The system SHALL seed the demo tenant on first use with problem clusters, a ruleset, seven-primitive rules, a global blocklist version, passing and failing gate examples, and active and experiment versions, and SHALL NOT duplicate data on reload.

#### Scenario: First demo request
- **WHEN** the demo tenant has no seed marker
- **THEN** the system creates the demo tenant, connector, ruleset, clusters, rules, blocklist, releases, and gate examples in one transaction

#### Scenario: Subsequent demo request
- **WHEN** the demo tenant already has the current seed version
- **THEN** the system skips seeding and returns the existing data

#### Scenario: Seed failure
- **WHEN** seeding fails partway through
- **THEN** the transaction rolls back, the seed marker is not written, and the next request retries safely

#### Scenario: Seeded data covers every primitive
- **WHEN** the visitor opens the demo ruleset
- **THEN** the rules include at least one `rewrite`, `synonym`, `fallback`, `boost`, `bury`, `pin`, and `block`

### Requirement: Demo destructive operation blocking

The demo tenant SHALL reject destructive or configuration-changing actions while preserving safe demonstration flows.

#### Scenario: Tenant settings blocked
- **WHEN** a demo session calls `tenant.updateSettings`
- **THEN** the action returns `403 demo_read_only` and the settings remain unchanged

#### Scenario: Token and connector mutations blocked
- **WHEN** a demo session creates, updates, or deletes an API token, connector, or external system link
- **THEN** the action returns `403 demo_read_only` and no record is written

#### Scenario: Production publish blocked
- **WHEN** a demo session attempts to publish a release to production
- **THEN** the action returns `403 demo_read_only` and the release stays in its prior status

#### Scenario: Global blocklist writes blocked
- **WHEN** a demo session attempts to add, remove, or restore a global blocklist entry
- **THEN** the action returns `403 demo_read_only` and the active `blocklist_version` is unchanged

#### Scenario: Safe demonstration writes allowed
- **WHEN** a demo session generates suggestions, adopts rules, creates a version, submits a gate, or creates a demo experiment
- **THEN** the action succeeds inside the demo tenant and is tagged as demo data

#### Scenario: UI explains the restriction
- **WHEN** a demo action is blocked
- **THEN** the UI shows a human-readable explanation that the shared demo space cannot change system configuration

### Requirement: Deterministic external integration substitutes

The demo environment SHALL replace CaseLoop, QueryJudge, TrafficLab, and SearchGateway traffic with deterministic local substitutes and SHALL mark every affected response as simulated.

#### Scenario: Demo cluster list
- **WHEN** a demo session lists problem clusters
- **THEN** the response comes from seeded demo clusters and includes `demo_simulated: true`

#### Scenario: Demo gate result
- **WHEN** a demo session submits a gate
- **THEN** the substitute returns a deterministic `pass` or `fail` result without calling QueryJudge

#### Scenario: Demo experiment
- **WHEN** a demo gate passes and the pipeline creates an experiment
- **THEN** the substitute returns an `exp_demo_<seq>` identifier without calling TrafficLab

#### Scenario: No outbound network
- **WHEN** any demo flow runs
- **THEN** the worker performs no real outbound request to CaseLoop, QueryJudge, TrafficLab, or SearchGateway

#### Scenario: Simulated marker visible
- **WHEN** the UI displays a simulated gate or experiment result
- **THEN** it labels the result as demo data so the visitor does not mistake it for a real integration

### Requirement: Demo data isolation

The demo tenant SHALL be isolated from all other tenants for reads, writes, sessions, audit entries, and delivery tokens.

#### Scenario: Cross-tenant read blocked
- **WHEN** a demo session requests a ruleset or release from another tenant
- **THEN** the action returns `not_found`

#### Scenario: Delivery token forbidden
- **WHEN** a demo session attempts to create a delivery token
- **THEN** the action returns `403 demo_read_only` and no token is issued

#### Scenario: Audit scoped to demo
- **WHEN** an auditor inspects demo activity
- **THEN** only demo tenant audit records are returned
