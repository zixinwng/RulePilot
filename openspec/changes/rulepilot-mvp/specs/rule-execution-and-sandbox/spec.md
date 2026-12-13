# Spec Delta

## Purpose

规则执行内核与沙箱预览：与 SearchGateway `@searchlab/runtime` 完全同源的确定性执行顺序、共享 `query_hash`、黄金测试向量、Before/After 预览与商品检索选择器。

## ADDED Requirements

### Requirement: Shared canonical query hash
The system SHALL compute `query_hash` as `sha256(lowercase(collapseWhitespace(trim(NFKC(raw_query)))))` and return the 64-character lowercase hex digest, matching every other SearchLab project for the same raw query.

#### Scenario: Whitespace and case normalization
- **WHEN** the raw query is `  iPhone   16 Pro  `
- **THEN** `query_hash` equals `sha256("iphone 16 pro")` = `db653e587aced9258d7f6dab01205e0e799f31748bd74f2785787fb4ef8bc307`

#### Scenario: Missing whitespace is not inserted
- **WHEN** the raw query is `iphone16pro`
- **THEN** `query_hash` equals `e8691a224ac772ab3e7359c254b36c7a656f46ddde0396f4d4efba22940af238`

#### Scenario: Full-width characters normalized
- **WHEN** the raw query is `Ａpple  iPhone`
- **THEN** the normalized query is `apple iphone` and `query_hash` equals `1c3eabff025cf8375cb8aa31d553722a53a3c76333f8eebce713b9756f12cd58`

### Requirement: Deterministic execution order
The system SHALL execute a compiled ruleset in the fixed order: global blocked queries, rewrite, synonym, upstream search, global blocked items/categories/shops, block, fallback, boost/bury, and pin, matching `CONTRACTS.md` §3.5.B.

#### Scenario: Blocked query short-circuits upstream
- **WHEN** a query matches `global_blocklist.blocked_queries`
- **THEN** the engine returns an empty result set with `policy_blocked: true` without calling the search adapter

#### Scenario: Global blocklist overrides pin
- **WHEN** a `pin` targets an item that also appears in the active global blocklist
- **THEN** the item is removed by the global blocklist, the pin is not applied, and a warning is recorded

#### Scenario: Block runs before boost
- **WHEN** a `block` removes an item that a `boost` would otherwise match
- **THEN** the final result excludes the item and no boost score is computed for it

#### Scenario: Fallback runs before scoring adjustments
- **WHEN** filtering triggers a `fallback` injection and `boost`/`bury` rules also match
- **THEN** injected items participate in the subsequent boost/bury scoring pass

### Requirement: Upstream over-fetch
The system SHALL request `min(top_k * 2, 100)` upstream results when the adapter supports it, so that filtering and re-ranking can still fill the requested `top_k`.

#### Scenario: Over-fetch for filtered results
- **WHEN** a caller requests `top_k: 20`
- **THEN** the adapter request uses an upstream limit of `40`

#### Scenario: Over-fetch capped at one hundred
- **WHEN** a caller requests `top_k: 80`
- **THEN** the adapter request uses an upstream limit of `100`

### Requirement: Search adapter request and response contract
The system SHALL call adapters with the standard `SearchRequest` fields (`query`, `top_k`, `offset`, `filters`, `boost_clauses`, `exclude_item_ids`, `user_context`, `extra`) and normalize adapter output into the standard `SearchResponse` envelope (`total`, `took_ms`, `items`) whose items include `item_id`, `title`, `score`, `rank`, `category`, `brand`, `shop_id`, `price`, `image_url`, `attributes`, and `raw`.

#### Scenario: Adapter result normalized
- **WHEN** a REST connector returns vendor-specific JSON and the connector field mapping is applied
- **THEN** each result contains the standard item fields and preserves the original object in `raw`

#### Scenario: Adapter failure surfaces structured error
- **WHEN** the upstream search engine times out
- **THEN** the system returns HTTP 502 `upstream_error` with a redacted adapter error and does not fabricate results

### Requirement: Pin slot semantics
The system SHALL place pinned items at 1-based absolute positions, fetch missing item metadata through the adapter, clamp positions beyond the available list to the end, apply the smallest position when the same item is pinned multiple times, and record `pin_missing` when metadata cannot be resolved.

#### Scenario: Pin fetch fills a missing item
- **WHEN** a pin references an item not present in the candidate set but the adapter can resolve its metadata
- **THEN** the item is inserted at the requested position

#### Scenario: Unresolvable pin skipped
- **WHEN** a pin references an item absent from candidates and the adapter returns no metadata
- **THEN** the pin is skipped, the remaining order is unchanged, and a `pin_missing` warning is returned

#### Scenario: Pin position beyond list length
- **WHEN** a pin requests position `50` while only 10 results are available
- **THEN** the item is appended at the end of the list

### Requirement: Stable deterministic ranking
The system SHALL re-rank adjusted results by descending score with ties broken by ascending original upstream rank, round scores to six decimal places, and produce identical ordering for identical inputs across Node and Worker runtimes.

#### Scenario: Tied scores preserve upstream order
- **WHEN** two items end with the same rounded score
- **THEN** the item with the smaller original upstream rank appears first

#### Scenario: Floating point stability
- **WHEN** the same ruleset and upstream response are executed repeatedly
- **THEN** the serialized result ordering and scores are byte-for-byte identical

### Requirement: Sandbox Before/After preview
The system SHALL provide `workbench.searchPreview` that fetches a baseline result through the selected connector, applies the draft rules with the shared execution kernel, and returns `before_items`, `after_items`, a structured diff, conflict status, and `simulated_mode`.

#### Scenario: Preview returns before and after lists
- **WHEN** an operator previews a draft with a test query and connector
- **THEN** the response includes baseline items, after items, and diff markers for promoted, demoted, blocked, added, and removed entries

#### Scenario: Connector query mode
- **WHEN** the connector can execute rewritten or synonym-expanded queries
- **THEN** the response sets `simulated_mode: "connector_query"` because the upstream query was re-executed

#### Scenario: Local rerank mode
- **WHEN** the connector cannot re-execute the changed query and only baseline candidates are available
- **THEN** the response sets `simulated_mode: "local_rerank"` and applies rewrite/synonym effects only where the local candidate data permits

#### Scenario: Preview reports blocking conflicts
- **WHEN** the draft contains a blocking conflict
- **THEN** the preview still returns the diff but includes `conflicts` with `severity: "blocking"` so the UI can disable publishing

### Requirement: Item search for visual rule authoring
The system SHALL provide `workbench.itemSearch` to search the selected connector by keyword or exact `item_id`, returning card-ready fields (`item_id`, `title`, `image_url`, `category`, `brand`, `price`, `shop_id`) for pin and fallback selection.

#### Scenario: Search items by keyword
- **WHEN** an operator types `iphone` in the item picker
- **THEN** the system returns matching catalog items with card fields and a stable limit

#### Scenario: Resolve item by exact ID
- **WHEN** an operator enters `sku_16p` in the item picker
- **THEN** the system returns that item even when keyword search would not surface it

#### Scenario: Demo connector powers standalone item search
- **WHEN** a tenant uses the built-in demo connector and opens the item picker
- **THEN** the system returns deterministic fixture items without any sister system or external engine

### Requirement: Golden vector conformance
The system SHALL ship a versioned golden-vector fixture covering all seven primitives, execution order, global blocklist precedence, fallback, pin edge cases, stable sorting, and score precision, and SHALL fail the test suite when engine output diverges from the fixture.

#### Scenario: Golden vectors pass for the core engine
- **WHEN** the core engine test suite runs the shared golden vectors
- **THEN** every case matches expected ordering, scores, warnings, and `policy_blocked` flags exactly

#### Scenario: Golden vector drift is detected
- **WHEN** an implementation change alters any expected golden vector output
- **THEN** the test suite fails and identifies the divergent vector and field

### Requirement: Standalone sandbox without sister systems
The system SHALL run sandbox preview and item search with only a configured connector, including the built-in demo connector, when CaseLoop, QueryJudge, TrafficLab, and SearchGateway are all absent.

#### Scenario: Sandbox without sister links
- **WHEN** a tenant with no sister links previews a draft using the demo connector
- **THEN** the system returns baseline and after results and does not attempt any sister-system call
