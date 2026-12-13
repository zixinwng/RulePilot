# Spec Delta

## Purpose

全局敏感黑名单（Emergency Bypass）：独立于普通规则版本的紧急风控快通道，支持敏感词、商品、店铺、类目四维屏蔽，秒级生效、强审计、可回滚，并在执行期拥有最高仲裁权。

## ADDED Requirements

### Requirement: Emergency blocklist dimensions
The system SHALL maintain tenant-scoped `global_blocklist_entries` across four dimensions: `blocked_query` (supporting `exact` or `contains`, default `contains`), `blocked_item`, `blocked_shop`, and `blocked_category` (exact identifier match).

#### Scenario: Add a blocked query entry
- **WHEN** a safety operator adds a `blocked_query` entry with value `违禁词` and `match_mode: "contains"`
- **THEN** the system persists the entry with the mandatory reason and includes it in the next `gb-v<seq>` snapshot

#### Scenario: Add a blocked item entry
- **WHEN** a safety operator adds a `blocked_item` entry for `sku_10086`
- **THEN** the item is removed from every search result while the current blocklist version is active

#### Scenario: Add a blocked shop entry
- **WHEN** a safety operator adds a `blocked_shop` entry for `shop_bad`
- **THEN** every item whose `shop_id` is `shop_bad` is removed from results

#### Scenario: Add a blocked category entry
- **WHEN** a safety operator adds a `blocked_category` entry for `敏感类目`
- **THEN** every item in that category is removed from results

### Requirement: Independent immutable blocklist versions
The system SHALL assign `blocklist_version` in the format `gb-v<seq>` per tenant, increment the sequence on every add, remove, or rollback, persist an immutable compiled snapshot in `global_blocklist_releases`, and keep blocklist versions independent from `ruleset_version`.

#### Scenario: Publishing creates a new blocklist version
- **WHEN** a safety operator publishes a blocklist change while the active version is `gb-v41`
- **THEN** the system creates `gb-v42`, sets it active, and leaves all earlier releases unchanged

#### Scenario: Removal also creates a new version
- **WHEN** a safety operator removes an entry from `gb-v42`
- **THEN** the system creates `gb-v43` without the entry and does not mutate `gb-v42`

#### Scenario: Blocklist version does not change ruleset version
- **WHEN** a blocklist emergency is published while `rp-main-v12` is the active ruleset
- **THEN** `rp-main-v12` remains the active ruleset and only `blocklist_version` advances

### Requirement: Emergency publish permissions and mandatory reason
The system SHALL restrict blocklist add, remove, publish, and rollback operations to `tenant_admin` and `safety_operator`, and SHALL require a trimmed `reason` of at least five characters for every change.

#### Scenario: Operator cannot modify blocklist
- **WHEN** a user with `operator` role attempts to add a blocked item
- **THEN** the system returns HTTP 403 `forbidden`

#### Scenario: Missing reason rejected
- **WHEN** a safety operator submits a blocklist change with reason `"  x "`
- **THEN** the system rejects it with HTTP 400 `invalid_params` because the trimmed reason is shorter than five characters

#### Scenario: Every change audited
- **WHEN** a blocklist change is published
- **THEN** the system writes an immutable audit record with actor, dimension, value, previous version, new version, reason, and timestamp

### Requirement: Emergency bypass of TrafficLab
The system SHALL publish blocklist changes immediately as a new active `gb-v<seq>` version without requiring a TrafficLab experiment, QueryJudge gate, or production approval.

#### Scenario: Blocklist change skips experimentation
- **WHEN** a safety operator confirms an emergency blocklist addition with a valid reason
- **THEN** the new version becomes active immediately even when TrafficLab is configured and no experiment exists

#### Scenario: Blocklist change works without TrafficLab
- **WHEN** no TrafficLab link is configured and a safety operator publishes a blocklist change
- **THEN** the change still becomes active and audited with no integration error

### Requirement: Highest execution priority
The system SHALL enforce the global blocklist before `pin`, `boost`, `bury`, `fallback`, and `block`, and SHALL never allow any normal rule to reintroduce a globally blocked query, item, shop, or category.

#### Scenario: Blocked query returns empty without upstream call
- **WHEN** a query matches an active blocked query entry
- **THEN** the engine returns an empty item list with `policy_blocked: true`, `total: 0`, and does not call the search adapter

#### Scenario: Global blocklist overrides a campaign pin
- **WHEN** a campaign rule pins `sku_10086` while `sku_10086` is in the active blocklist
- **THEN** the item is excluded from results and the engine records a warning that the pin was overridden

#### Scenario: Normal block rule cannot undo global block
- **WHEN** a normal rule and the global blocklist target the same item
- **THEN** the item remains excluded regardless of rule priority or scope

### Requirement: Historical versions and one-click restore
The system SHALL list historical `gb-v<seq>` snapshots with actor and reason summaries and SHALL allow authorized users to restore a historical snapshot by creating a new version with the same content and a new sequence number.

#### Scenario: Restore a historical blocklist
- **WHEN** a safety operator restores `gb-v40` while `gb-v45` is active
- **THEN** the system creates `gb-v46` containing the `gb-v40` entries and marks it active

#### Scenario: Historical snapshot remains immutable
- **WHEN** a restore operation is performed
- **THEN** the `gb-v40` record is not modified and remains available for audit

### Requirement: SearchGateway cache invalidation
The system SHALL asynchronously notify the configured `searchgateway` link with `POST /internal/cache/invalidate` after a new blocklist version becomes active, using `x-searchlab-signature` and `x-searchlab-delivery-id`, a 5000ms timeout, and best-effort semantics.

#### Scenario: Invalidation request sent
- **WHEN** `gb-v42` becomes active and a SearchGateway link is configured
- **THEN** the system sends a signed invalidation request containing `blocklist_version: "gb-v42"`

#### Scenario: Invalidation failure does not roll back
- **WHEN** the SearchGateway invalidation request times out
- **THEN** `gb-v42` remains active, the failure is audited, and the UI shows that Gateway will refresh within the short TTL

#### Scenario: No SearchGateway configured
- **WHEN** no SearchGateway link exists and a blocklist version becomes active
- **THEN** the system skips the invalidation call without failing the publish

### Requirement: Active blocklist delivery payload
The system SHALL scope the active blocklist to the token's tenant, expose the exact Compiled Global Blocklist Envelope from `CONTRACTS.md` §3.5.B.5 without audit-only fields, and emit `Vary: Authorization` (or an equivalent tenant-aware cache key).

#### Scenario: Gateway fetches active blocklist
- **WHEN** a caller with `delivery:read` requests the active blocklist
- **THEN** the system returns the tenant's envelope with `schema_version: "2.0"`, `blocked_queries` entry objects, `blocked_items` / `blocked_categories` / `blocked_shops`, an ETag, `Vary: Authorization`, and `max-age=5`

#### Scenario: Blocklist query entry shape
- **WHEN** the active blocklist contains a `blocked_query` entry with `entry_id: "gbe_01"`, `match_mode: "contains"`, and `pattern: "违禁测试词"`
- **THEN** the delivery payload includes it as `{ "entry_id": "gbe_01", "mode": "contains", "pattern": "违禁测试词" }` inside `blocked_queries`

#### Scenario: Audit fields omitted
- **WHEN** the active blocklist is delivered
- **THEN** the response does not contain `reason`, `actor_id`, or historical entry metadata

#### Scenario: Tenant isolation on a shared cache
- **WHEN** two tenants use the same public blocklist path through a shared cache
- **THEN** each response resolves by its own Authorization token and cannot expose another tenant's entries
