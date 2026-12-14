# Spec Delta

## Purpose

定义与 QueryJudge 同源的运营台壳层与设计系统：Element Plus、靛紫主题令牌、56px 顶栏、220px 分组侧栏、三断点响应式与统一页面原语。

## ADDED Requirements

### Requirement: Element Plus and shared design tokens

The system SHALL use Element Plus together with `tokens.css`, `theme.css`, and `layout.css`, and SHALL express colors, spacing, radius, shadow, typography, and z-index through shared custom properties.

#### Scenario: Styles loaded once
- **WHEN** the application boots
- **THEN** Element Plus, tokens, theme, and layout styles are loaded once and legacy page-specific palettes no longer override them

#### Scenario: Legacy styles retired
- **WHEN** all pages migrate to the shared primitives
- **THEN** the old monolithic stylesheet is removed or reduced to an intentional global reset

#### Scenario: Components use tokens
- **WHEN** a new component needs a color or spacing value
- **THEN** it uses a token variable rather than a hard-coded hex value or pixel value

### Requirement: Indigo theme palette

The system SHALL use `#6D28D9` as the primary color in light theme and `#A78BFA` as the primary color in dark theme, with complete hover, soft, border, text, canvas, and surface tokens.

#### Scenario: Light theme primary
- **WHEN** the light theme is active
- **THEN** primary buttons, active navigation, links, and focus rings use `#6D28D9` or its token aliases

#### Scenario: Dark theme primary
- **WHEN** the dark theme is active
- **THEN** primary accents use `#A78BFA` and surfaces use the dark canvas and surface tokens

#### Scenario: Element Plus alignment
- **WHEN** an Element Plus component renders
- **THEN** its primary color and border radius resolve from the shared theme tokens

### Requirement: Light and dark theme switching

The system SHALL support light and dark themes, default to the operating system preference, persist an explicit user choice, and avoid a flash of incorrect theme.

#### Scenario: System preference
- **WHEN** a first-time visitor has `prefers-color-scheme: dark`
- **THEN** the application starts in dark theme without requiring a toggle

#### Scenario: Persisted choice
- **WHEN** a user switches to light theme and reloads the page
- **THEN** the application restores light theme from local storage

#### Scenario: Theme toggle
- **WHEN** a user activates the theme toggle
- **THEN** the theme changes immediately and the choice is announced to assistive technology

#### Scenario: No flash
- **WHEN** the page loads with a persisted theme
- **THEN** the correct theme is applied before first paint

### Requirement: WCAG AA contrast

The system SHALL meet WCAG AA contrast for body text and key interface boundaries in both themes.

#### Scenario: Body text contrast
- **WHEN** body text renders on a surface
- **THEN** the contrast ratio is at least 4.5:1

#### Scenario: Large text and UI boundaries
- **WHEN** large text or interactive boundaries render
- **THEN** the contrast ratio is at least 3:1

#### Scenario: Automated contrast guard
- **WHEN** the theme test runs
- **THEN** it computes the contrast ratio for the key token pairs and fails if any pair drops below the required threshold

### Requirement: 56px top bar

The system SHALL render a 56px top bar containing the brand lockup, page context, one primary action, theme toggle, token entry, and user menu, with role-aware visibility.

#### Scenario: Brand and context
- **WHEN** an authenticated page renders
- **THEN** the top bar shows the RulePilot brand lockup and the current page title or breadcrumb

#### Scenario: Primary action
- **WHEN** a page declares a primary action
- **THEN** the top bar or page header shows at most one solid primary action for that screen

#### Scenario: Token entry
- **WHEN** a `tenant_admin` opens the user menu
- **THEN** the menu exposes the API token entry and account actions

#### Scenario: Mobile top bar
- **WHEN** the viewport is below 768px
- **THEN** the top bar collapses navigation into a menu button while keeping the page title and user menu reachable

### Requirement: 220px grouped sidebar

The system SHALL render a 220px grouped sidebar with `运行`, `资产`, `AI`, and `设置` groups, an `inset 2px` active indicator, and role-filtered entries.

#### Scenario: Grouped navigation
- **WHEN** a user opens the console
- **THEN** the sidebar groups workbench, rulesets, and releases under `运行`; connectors and blocklist under `资产`; AI suggestions and autopilot under `AI`; integrations, tokens, and audit under `设置`

#### Scenario: Active indicator
- **WHEN** a route is active
- **THEN** the matching item shows a 2px inset accent line and a readable active background

#### Scenario: Role filtering
- **WHEN** a user lacks admin or audit permission
- **THEN** the corresponding `设置` entries are hidden or disabled with an explanation

#### Scenario: Collapse control
- **WHEN** a user collapses the sidebar on desktop
- **THEN** the content area expands and the collapsed state persists for the session

### Requirement: Three-breakpoint responsive shell

The system SHALL support desktop, tablet, and mobile breakpoints with an accessible off-canvas drawer.

#### Scenario: Desktop
- **WHEN** the viewport is at least 1280px
- **THEN** the full 220px sidebar and content area render side by side

#### Scenario: Tablet
- **WHEN** the viewport is between 768px and 1279px
- **THEN** the sidebar becomes a compact icon rail and expands as an overlay drawer on demand

#### Scenario: Mobile
- **WHEN** the viewport is below 768px
- **THEN** navigation moves into a top-bar drawer and page content renders in a single column

#### Scenario: Drawer accessibility
- **WHEN** a navigation drawer is open
- **THEN** focus is trapped inside, `Esc` closes it, the background is inert, and the trigger reports `aria-expanded`

### Requirement: Shared page primitives

The system SHALL provide `PageHeader`, `FilterBar`, `DataTable`, `AppButton`, `EmptyState`, `ErrorState`, and `AppSkeleton` and use them consistently across pages.

#### Scenario: Page header
- **WHEN** a page renders
- **THEN** `PageHeader` renders the title, optional description, and at most one primary action slot

#### Scenario: Filter bar
- **WHEN** a page offers filters
- **THEN** `FilterBar` renders labeled controls, a reset action, and an applied-filter summary

#### Scenario: Data table loading and empty are exclusive
- **WHEN** a table is loading
- **THEN** it shows the loading state and does not show the empty state; when loading completes with no rows it shows only the empty state

#### Scenario: Mobile table cards
- **WHEN** a data table renders below 768px
- **THEN** rows become labeled cards instead of a horizontally scrolling table

#### Scenario: Button variants
- **WHEN** a button renders
- **THEN** it uses one of `primary`, `secondary`, `ghost`, or `danger-ghost`, and a screen has at most one `primary` button

#### Scenario: Danger action
- **WHEN** a destructive action renders
- **THEN** it uses `danger-ghost` with confirmation and does not become the screen's primary button

#### Scenario: Empty, error, and skeleton states
- **WHEN** content is absent, failed, or loading
- **THEN** the page uses `EmptyState`, `ErrorState`, or `AppSkeleton` respectively with a clear next action

### Requirement: Accessible interaction details

The system SHALL provide visible focus, keyboard operation, semantic landmarks, reduced-motion support, and readable status announcements.

#### Scenario: Keyboard navigation
- **WHEN** a user navigates with the keyboard
- **THEN** every interactive control is reachable and shows a visible focus ring

#### Scenario: Status announcement
- **WHEN** an asynchronous action succeeds or fails
- **THEN** the result is announced through an appropriate live region or status element

#### Scenario: Reduced motion
- **WHEN** the user prefers reduced motion
- **THEN** non-essential transitions and animations are disabled

#### Scenario: Landmarks
- **WHEN** a page renders
- **THEN** top bar, navigation, main content, and dialogs expose appropriate semantic landmarks and labels
