# Spec Delta

## Purpose

Multi-tenant authentication, RBAC memberships, scoped API tokens, and encrypted search connector configuration for RulePilot.

## ADDED Requirements

### Requirement: Multi-tenant authentication and RBAC memberships
The system SHALL support tenant isolation, user registration/login, and role-based access control (`tenant_admin`, `operator`, `viewer`) across all RulePilot endpoints and actions.

#### Scenario: First-user setup and login
- **WHEN** a new tenant initializes RulePilot and registers the first user
- **THEN** the system creates the tenant, assigns the user `tenant_admin` role, and issues an authenticated session

#### Scenario: Unauthorized viewer mutation rejected
- **WHEN** a user with `viewer` role attempts to draft or publish a rule set
- **THEN** the system rejects the request with HTTP 403 `forbidden`

### Requirement: Scoped API tokens
The system SHALL allow `tenant_admin` users to issue and revoke scoped API tokens for CLI, MCP, and sister-service integrations.

#### Scenario: MCP client authenticates with scoped token
- **WHEN** `rulepilot-mcp` sends a Bearer token with `rules:write` scope
- **THEN** the system authorizes the request within the token's tenant

### Requirement: Encrypted search connector configuration
The system SHALL allow `tenant_admin` users to configure, test, update, and delete search engine connectors (REST/ES/Algolia-compatible endpoints) with credentials encrypted at rest.

#### Scenario: Connector credentials remain masked on read
- **WHEN** an authorized user reads a configured search connector
- **THEN** the system returns the endpoint and masked credential indicator without exposing plaintext secrets
