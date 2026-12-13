# Spec Delta

## Purpose

Rule Set 与 7 种干预原语的精确定义、校验、来源追溯和发布前冲突分级。该能力是 RulePilot 的领域核心，独立于任何姐妹系统可完整使用。

## ADDED Requirements

### Requirement: Rule Set management
The system SHALL allow authorized users to create, list, read, update, and archive Rule Sets scoped to a tenant, where each Rule Set binds one search connector and owns its own `ruleset_version` sequence and `active_ruleset_version` pointer.

#### Scenario: Create a Rule Set
- **WHEN** an operator creates a Rule Set with `slug: "main"`, a name, and a configured connector
- **THEN** the system persists it with `ruleset_id: "rs_main"`, `next_seq: 1`, and an empty `active_ruleset_version`

#### Scenario: Duplicate slug rejected within tenant
- **WHEN** an operator creates another Rule Set with an existing slug in the same tenant
- **THEN** the system returns HTTP 409 `duplicate_ruleset_slug`

### Requirement: Recall-layer primitives
The system SHALL support `rewrite`, `synonym`, and `fallback` rules with the exact authoring payloads `{ target_query }`, `{ direction, terms }`, and `{ min_results, strategy, item_ids?, fallback_query? }` respectively.

#### Scenario: Rewrite replaces the query
- **WHEN** a `rewrite` rule with `target_query: "iphone 16 pro"` matches query `iphone16pro`
- **THEN** the engine sends `iphone 16 pro` upstream as the effective query

#### Scenario: Two-way synonym expands terms
- **WHEN** a `synonym` rule with `direction: "two_way"` and `terms: ["iphone", "苹果手机"]` matches a query containing either term
- **THEN** the engine records both terms as expansion candidates for the adapter

#### Scenario: One-way synonym expands from the first term
- **WHEN** a `synonym` rule with `direction: "one_way"` and `terms: ["iphone16pro", "苹果16 Pro"]` matches the first term
- **THEN** the engine expands only from `iphone16pro` to `苹果16 Pro` and not the reverse

#### Scenario: Fallback injects configured items
- **WHEN** filtering leaves fewer results than `min_results` for a matching `fallback` rule with `strategy: "inject_items"`
- **THEN** the engine injects the configured `item_ids` in the declared order, de-duplicated against existing results

#### Scenario: Fallback query triggers secondary recall
- **WHEN** filtering leaves fewer results than `min_results` for a matching `fallback` rule with `strategy: "fallback_query"`
- **THEN** the engine performs a bounded secondary recall with `fallback_query` and merges results by `item_id`

### Requirement: Ranking-layer primitives
The system SHALL support `boost`, `bury`, and `pin` rules with the exact authoring payloads `{ scope, values, attr_key?, mode, weight }`, `{ scope, values, attr_key?, mode, weight? }`, and `{ pins: [{ item_id, position }] }` respectively.

#### Scenario: Multiply boost raises scores
- **WHEN** a `boost` rule with `mode: "multiply"`, `weight: 2.5`, and `scope: "brands"` matches results of the configured brands
- **THEN** each matching item's score is multiplied by `2.5` before stable re-ranking

#### Scenario: Add boost applies a fixed score
- **WHEN** a `boost` rule with `mode: "add"`, `weight: 25`, and `scope: "categories"` matches results in the configured categories
- **THEN** `25` is added to each matching item's score

#### Scenario: Multiply bury lowers scores
- **WHEN** a `bury` rule with `mode: "multiply"` and `weight: 0.2` matches an item
- **THEN** the item's score is multiplied by `0.2`

#### Scenario: Demote-to-bottom bury sinks items
- **WHEN** a `bury` rule with `mode: "demote_to_bottom"` matches items
- **THEN** those items are moved after all non-demoted results while preserving relative order among themselves

#### Scenario: Pin occupies an absolute slot
- **WHEN** a `pin` rule contains `{ item_id: "sku_16p", position: 1 }` and the item exists in the candidate set or can be fetched by the adapter
- **THEN** the item is fixed at the 1-based first position in the final list

### Requirement: Filtering primitive
The system SHALL support `block` rules with the authoring payload `{ scope, values, attr_key? }` where `scope` is one of `items`, `categories`, `shops`, or `attr`, and SHALL remove all matching items from the query result.

#### Scenario: Block by item ID
- **WHEN** a matching `block` rule with `scope: "items"` lists `sku_10086`
- **THEN** `sku_10086` is removed from the result set before re-ranking

#### Scenario: Block by category
- **WHEN** a matching `block` rule with `scope: "categories"` lists `配件`
- **THEN** every item whose category is `配件` is removed from the result set

#### Scenario: Block by shop
- **WHEN** a matching `block` rule with `scope: "shops"` lists `shop_bad`
- **THEN** every item whose `shop_id` is `shop_bad` is removed from the result set

#### Scenario: Block by attribute requires attr_key
- **WHEN** a client submits a `block` rule with `scope: "attr"` and no `attr_key`
- **THEN** the system rejects it with HTTP 400 `invalid_params`

### Requirement: Trigger matching, priority, and scheduling
The system SHALL match rules against the normalized query (`NFKC`, trim, collapse whitespace, lowercase) using `match.mode` (`exact`, `contains`, `regex`, `any`), apply rules in descending `priority` then ascending `rule_id` order, and skip rules outside the `[starts_at, expires_at)` window.

#### Scenario: Exact match uses normalized query
- **WHEN** a rule uses `match.mode: "exact"` with pattern `iphone 16 pro` and the incoming query is `  iPhone   16 Pro `
- **THEN** the rule matches because both normalize to `iphone 16 pro`

#### Scenario: Any matches every query
- **WHEN** a rule uses `match.mode: "any"` with an empty pattern
- **THEN** the rule matches every non-blocked query

#### Scenario: Expired rule is skipped
- **WHEN** a rule's `expires_at` is earlier than the request time
- **THEN** the rule does not participate in matching or execution

#### Scenario: Priority orders stacked adjustments
- **WHEN** two matching boost rules have priorities `10` and `5`
- **THEN** the priority `10` rule is applied before the priority `5` rule in the deterministic stacking order

### Requirement: Rule validation and range limits
The system SHALL validate every primitive payload and reject invalid values with HTTP 400 `invalid_params`, including empty match patterns for non-`any` modes, non-positive pin positions, duplicate synonym terms, missing fallback fields, and out-of-range numeric weights.

#### Scenario: Boost multiplier out of range rejected
- **WHEN** a client submits `boost` with `mode: "multiply"` and `weight: 12`
- **THEN** the system rejects it because the allowed range is `(1.0, 10.0]`

#### Scenario: Bury multiplier out of range rejected
- **WHEN** a client submits `bury` with `mode: "multiply"` and `weight: 1.0`
- **THEN** the system rejects it because the allowed range is `[0.01, 1.0)`

#### Scenario: Pin position zero rejected
- **WHEN** a client submits a pin with `position: 0`
- **THEN** the system rejects it because positions are 1-based positive integers

#### Scenario: Fallback missing required field rejected
- **WHEN** a client submits a `fallback` rule with `strategy: "inject_items"` but no `item_ids`
- **THEN** the system rejects it with a field-level error for `item_ids`

### Requirement: CaseLoop provenance linkage
The system SHALL accept optional opaque `source_cluster_id` and `source_case_id` values on rules, support filtering rules by them, and preserve them through compilation and release snapshots without requiring a CaseLoop link.

#### Scenario: Rule stores cluster provenance without CaseLoop
- **WHEN** an operator creates a rule with `source_cluster_id: "clu_01"` while no CaseLoop link is configured
- **THEN** the system persists the value as an opaque string and exposes it in rule listings and release payloads

#### Scenario: Filter rules by provenance
- **WHEN** a user filters the Rule Set by `source_cluster_id: "clu_01"`
- **THEN** the system returns only rules carrying that provenance

### Requirement: Blocking conflict detection
The system SHALL detect and block publication for four conflict classes: multiple rewrites with different targets for the same match, `pin` and `block` targeting the same item under the same match, different items pinned to the same position under the same match, and invalid or ReDoS-prone regular expressions.

#### Scenario: Conflicting rewrite targets block publication
- **WHEN** two rules with the same match rewrite to `iphone 16 pro` and `apple iphone` respectively
- **THEN** validation returns HTTP 422 `conflict_blocking` with a `rewrite_target_conflict` entry listing both rule IDs

#### Scenario: Pin and block contradiction blocks publication
- **WHEN** the same match contains a `pin` and a `block` for `sku_10086`
- **THEN** validation returns HTTP 422 `conflict_blocking` with a `pin_block_conflict` entry

#### Scenario: Two items compete for one pin slot
- **WHEN** the same match pins `sku_a` to position `1` and `sku_b` to position `1`
- **THEN** validation returns HTTP 422 `conflict_blocking` with a `pin_position_conflict` entry for position `1`

#### Scenario: Invalid regex blocks publication
- **WHEN** a rule uses `match.mode: "regex"` with an unparsable pattern
- **THEN** validation returns HTTP 422 `conflict_blocking` with an `invalid_regex` entry

### Requirement: Regex ReDoS protection
The system SHALL reject regular expressions longer than 256 characters, containing backreferences or lookbehind assertions, nested quantifiers, or overlapping alternation patterns, both at validation time and before runtime matching.

#### Scenario: Nested quantifier rejected
- **WHEN** a rule submits the regex `(a+)+$`
- **THEN** validation returns HTTP 422 `conflict_blocking` with a `redos_risk` entry

#### Scenario: Overlong regex rejected
- **WHEN** a rule submits a regex longer than 256 characters
- **THEN** the system rejects it with `redos_risk` before any matching occurs

### Requirement: Non-blocking conflict warnings
The system SHALL return warnings without blocking publication when a pinned item is currently in the global blocklist, when multiple boost/bury rules stack on the same target, or when a rule is already expired or expires within one hour.

#### Scenario: Pinned item is globally blocked
- **WHEN** a draft pins `sku_10086` and the active global blocklist contains `sku_10086`
- **THEN** validation returns a `pin_globally_blocked` warning stating the global blocklist will override the pin

#### Scenario: Multiple adjustments stack
- **WHEN** two matching boost rules target brand `Apple`
- **THEN** validation returns a `boost_bury_stacking` warning with the composite multiplier

#### Scenario: Rule expires soon
- **WHEN** a rule's `expires_at` is 30 minutes in the future
- **THEN** validation returns a `rule_expiring_soon` warning

### Requirement: Batch rule operations
The system SHALL allow authorized users to batch enable or disable rules within a Rule Set and to filter rules by primitive type, enabled state, expiration state, and provenance.

#### Scenario: Batch disable rules
- **WHEN** an operator selects three rules and disables them in one request
- **THEN** the system updates all three atomically and records one audit entry per rule

#### Scenario: Filter by primitive and expiry
- **WHEN** a user filters by `type: "boost"` and `expiration: "expiring_soon"`
- **THEN** the system returns only matching boost rules whose `expires_at` is within one hour
