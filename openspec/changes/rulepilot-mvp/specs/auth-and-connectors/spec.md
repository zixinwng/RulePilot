# Spec Delta

## Purpose

RulePilot 的多租户安全底座：认证、5 角色 RBAC、Scoped Token、AES-256-GCM 凭证加密、Search Connector 与姐妹系统 Link 管理，以及不可篡改审计。所有能力在未配置任何姐妹系统时仍独立可用。

## ADDED Requirements

### Requirement: Multi-tenant authentication and session management
The system SHALL provide tenant-scoped registration, login, logout, current-user (`/api/auth/me`) and first-run setup endpoints, and SHALL isolate every query and Action by `tenant_id`.

#### Scenario: First user bootstraps a tenant
- **WHEN** a new tenant calls the setup endpoint and registers the first user
- **THEN** the system creates the tenant, assigns the user the `tenant_admin` role, and issues an authenticated session

#### Scenario: Cross-tenant access is rejected
- **WHEN** an authenticated user requests a Rule Set belonging to another tenant
- **THEN** the system returns HTTP 404 `not_found` without leaking the resource existence

### Requirement: Five-role RBAC enforcement
The system SHALL enforce five roles (`tenant_admin`, `approver`, `safety_operator`, `operator`, `viewer`) on every Action and API route according to the permission matrix in `design.md`.

#### Scenario: Viewer mutation rejected
- **WHEN** a user with `viewer` role attempts to create, update, enable, or disable a rule
- **THEN** the system rejects the request with HTTP 403 `forbidden`

#### Scenario: Safety operator limited to blocklist
- **WHEN** a user with only `safety_operator` role attempts to edit a normal rule or publish a Rule Set
- **THEN** the system rejects the request with HTTP 403 `forbidden`, while blocklist emergency operations remain authorized

#### Scenario: Approver cannot manage connectors
- **WHEN** a user with `approver` role attempts to create a search connector or API token
- **THEN** the system rejects the request with HTTP 403 `forbidden`

### Requirement: Scoped API tokens
The system SHALL allow `tenant_admin` users to issue, list, and revoke scoped API tokens that are stored only as hashes, return plaintext only once at creation, and enforce the scopes `delivery:read`, `rules:write`, and `mcp:agent` within the issuing tenant.

#### Scenario: MCP client authenticates with agent scope
- **WHEN** `rulepilot-mcp` sends a Bearer token containing `mcp:agent` and `rules:write`
- **THEN** the system authorizes drafting, conflict validation, sandbox simulation, gate submission, TrafficLab publishing, and production approval requests within the token's tenant

#### Scenario: Agent token cannot bypass production approval
- **WHEN** an `mcp:agent` token attempts to approve a production release, publish directly to production, or roll back a production release
- **THEN** the system rejects the request with HTTP 403 `production_publish_requires_human`

#### Scenario: Delivery token has read-only delivery scope
- **WHEN** a token with only `delivery:read` calls a rule mutation endpoint
- **THEN** the system rejects the request with HTTP 403 `forbidden_scope`

#### Scenario: Revoked token rejected
- **WHEN** a revoked token is used on any authenticated endpoint
- **THEN** the system returns HTTP 401 `unauthorized`

### Requirement: Encrypted credential storage
The system SHALL encrypt search connector credentials and sister link tokens/secrets at rest with AES-256-GCM using the `RULEPILOT_ENCRYPTION_KEY` environment secret, and SHALL never return plaintext secrets from read APIs.

#### Scenario: Connector credentials remain masked on read
- **WHEN** an authorized user reads a configured search connector
- **THEN** the system returns the endpoint, non-secret configuration, and `has_credentials: true` without exposing the plaintext or ciphertext secret

#### Scenario: Link token remains masked on read
- **WHEN** an authorized user reads a configured sister link
- **THEN** the system returns `has_token: true` and never returns the token or webhook secret

#### Scenario: Empty encryption key prevents startup
- **WHEN** the service starts without a valid 32-byte `RULEPILOT_ENCRYPTION_KEY`
- **THEN** the service fails fast with a configuration error instead of storing plaintext secrets

### Requirement: Search connector management and adapters
The system SHALL support `search_connectors` of type `rest_json`, `elasticsearch`, `opensearch`, and `demo`, with create/list/update/delete/test Actions, REST JSON field mapping configuration, and adapter behavior conforming to the `SearchRequest` / `SearchResponse` contract in `CONTRACTS.md` §3.5.A.

#### Scenario: REST JSON connector maps standard response fields
- **WHEN** an operator configures a `rest_json` connector with field mappings for `item_id`, `title`, `score`, `category`, `brand`, and `image_url` and runs the connection test
- **THEN** the system executes a sample query, normalizes the response into the standard `SearchResponse`, and reports success with sample item count and latency

#### Scenario: Demo connector works without external engine
- **WHEN** a tenant selects the built-in `demo` connector
- **THEN** the system serves a deterministic fixture catalog that supports search, item lookup, and sandbox preview without any external service

#### Scenario: Credential update does not require resending secret
- **WHEN** an operator updates a connector's non-secret configuration without providing a new secret
- **THEN** the system preserves the previously encrypted credential and keeps `has_credentials: true`

#### Scenario: Invalid connector endpoint rejected
- **WHEN** an operator submits an empty or non-HTTP(S) endpoint for a non-demo connector
- **THEN** the system rejects the request with HTTP 400 `invalid_params` and field-level errors

### Requirement: Sister link management and health
The system SHALL allow `tenant_admin` users to configure at most one enabled link per type (`caseloop`, `queryjudge`, `trafficlab`, `searchgateway`) per tenant, store non-secret configuration such as `gate_project_id` and `all_decisions` in `config_json`, and expose connectivity status.

#### Scenario: Link health test succeeds
- **WHEN** an administrator runs a test against a configured QueryJudge link with valid credentials
- **THEN** the system performs a bounded health request and records `status: "connected"` with `last_checked_at`

#### Scenario: Link health test fails without breaking configuration
- **WHEN** a configured sister link is unreachable during a health test
- **THEN** the system records `status: "error"` and a redacted error message while preserving the stored configuration

#### Scenario: Duplicate enabled link type rejected
- **WHEN** an administrator attempts to create a second enabled `trafficlab` link for the same tenant
- **THEN** the system returns HTTP 409 `duplicate_link_type`

### Requirement: Immutable audit trail
The system SHALL append an audit record for every authentication-sensitive action, mutation, release transition, approval, blocklist change, token operation, connector/link change, and webhook state change, and SHALL NOT expose update or delete operations for audit records.

#### Scenario: Rule mutation is audited
- **WHEN** an operator updates a rule's payload or enabled flag
- **THEN** the system writes an audit record containing actor type, actor ID, action, target type, target ID, before/after summary, and timestamp

#### Scenario: Audit records cannot be modified
- **WHEN** any client attempts to update or delete an audit record through the API
- **THEN** the system returns HTTP 404 or 405 and the record remains unchanged

### Requirement: Webhook signing, idempotency, and delivery audit
The system SHALL sign every outbound webhook with HMAC-SHA256 over the raw request body using `x-searchlab-signature: sha256=<hex>`, attach a unique `x-searchlab-delivery-id`, verify inbound signatures before parsing side effects, persist processed `delivery_id` values for at least seven days, use a 5000ms best-effort timeout, and audit both successful and failed deliveries without rolling back the sender's committed transaction.

#### Scenario: Outbound webhook signed
- **WHEN** RulePilot sends `ruleset.published`, `ruleset.rolled_back`, or SearchGateway cache invalidation
- **THEN** each request carries the HMAC signature and a unique delivery ID derived from the raw body

#### Scenario: Inbound replay ignored
- **WHEN** an inbound webhook reuses a `delivery_id` recorded within the last seven days
- **THEN** the system returns HTTP 200 and does not repeat state changes or audits

#### Scenario: Webhook timeout audited
- **WHEN** an outbound webhook exceeds 5000ms or returns an error
- **THEN** the delivery is marked failed in the audit trail while the local committed state remains intact

### Requirement: Standalone-first operation without sister links
The system SHALL keep authentication, RBAC, connectors, rules, sandbox, blocklist, approvals, releases, and delivery fully functional when no sister link is configured, and SHALL return a structured error only for features that explicitly require a missing link.

#### Scenario: No sister links configured
- **WHEN** a tenant has zero sister links and an operator opens the core RulePilot pages
- **THEN** the system functions normally and the UI marks CaseLoop, QueryJudge, TrafficLab, and SearchGateway integrations as "not connected" without blocking core workflows

#### Scenario: Calling an unconfigured integration
- **WHEN** a client invokes a CaseLoop, QueryJudge, TrafficLab, or SearchGateway dependent Action without a configured link
- **THEN** the system returns HTTP 409 `integration_not_configured` with the missing link type and performs no partial side effects
