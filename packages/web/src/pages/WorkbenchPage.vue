<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type {
  AiSuggestion,
  AiSuggestionRule,
  AutopilotRunDetail,
  BatchPreviewResult,
} from '@rulepilot/api-client';
import { normalizeQuery } from '@rulepilot/api-client';
import { useApi, codeOf } from '../api/index.js';
import { useErrorCopy } from '../composables/error-copy.js';
import type {
  CaseLoopCluster,
  Connector,
  PreviewResult,
  Rule,
  Ruleset,
  SearchItem,
  SisterLink,
} from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorState from '../components/ErrorState.vue';
import EmptyState from '../components/EmptyState.vue';
import AppSkeleton from '../components/AppSkeleton.vue';
import AppButton from '../components/AppButton.vue';
import TechnicalDetails from '../components/TechnicalDetails.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import ItemCard from '../components/ItemCard.vue';
import DiffPanel from '../components/DiffPanel.vue';
import RuleDrawer from '../components/RuleDrawer.vue';

const api = useApi();
const session = useSessionStore();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const rulesets = ref<Ruleset[]>([]);
const connectors = ref<Connector[]>([]);
const links = ref<SisterLink[]>([]);
const rules = ref<Rule[]>([]);
const clusters = ref<CaseLoopCluster[]>([]);
const selectedRulesetId = ref('');
const selectedConnectorId = ref('');
const selectedClusterId = ref('');
const sourceMode = ref<'cluster' | 'query'>('query');
const query = ref('');
const mode = ref<'ai' | 'manual'>('ai');
const loading = ref(false);
const error = ref<unknown>(null);
const notice = ref<string | null>(null);
const aiUnavailable = ref(false);

const suggestion = ref<AiSuggestion | null>(null);
const generating = ref(false);
const selectedIndexes = ref<number[]>([]);
const lowConfidenceConfirmed = ref(false);
const adopting = ref(false);
const acceptedRuleIds = ref<string[]>([]);

const batch = ref<BatchPreviewResult | null>(null);
const singlePreview = ref<PreviewResult | null>(null);
const selectedQueryIndex = ref(0);
const previewing = ref(false);

const run = ref<AutopilotRunDetail | null>(null);
const pipelineBusy = ref(false);

const pinTarget = ref<SearchItem | null>(null);
const pinPosition = ref(1);
const boostTarget = ref<SearchItem | null>(null);
const boostMode = ref<'multiply' | 'add'>('multiply');
const boostWeight = ref(2);
const buryTarget = ref<SearchItem | null>(null);
const buryMode = ref<'multiply' | 'demote_to_bottom'>('multiply');
const buryWeight = ref(0.2);
const globalTarget = ref<SearchItem | null>(null);
const globalError = ref<unknown>(null);
const globalVersion = ref<string | null>(null);

const canIntervene = computed(() => session.can('editRules'));
const canPreview = computed(() =>
  session.hasRole(['tenant_admin', 'approver', 'operator', 'safety_operator']),
);
const canGlobal = computed(() => session.can('blocklist'));
const caseloopConnected = computed(() =>
  links.value.some((link) => link.type === 'caseloop' && link.enabled),
);
const trafficlabConnected = computed(() =>
  links.value.some((link) => link.type === 'trafficlab' && link.enabled),
);
const qjConnected = computed(() =>
  links.value.some((link) => link.type === 'queryjudge' && link.enabled),
);
const selectedRuleset = computed(() =>
  rulesets.value.find((ruleset) => ruleset.id === selectedRulesetId.value),
);
const selectedCluster = computed(() =>
  clusters.value.find((cluster) => cluster.cluster_id === selectedClusterId.value),
);

const previewQueries = computed<string[]>(() => {
  const representatives =
    selectedCluster.value?.representative_queries?.map((entry) => entry.query).filter(Boolean) ?? [];
  if (representatives.length) return representatives.slice(0, 20);
  return query.value.trim() ? [query.value.trim()] : [];
});

const activeBatchItem = computed(() => batch.value?.items[selectedQueryIndex.value] ?? null);
const diffPreview = computed<PreviewResult | null>(() => {
  if (activeBatchItem.value) {
    return {
      ...activeBatchItem.value,
      ruleset_version: batch.value?.ruleset_version ?? '—',
      blocklist_version: '—',
    } as unknown as PreviewResult;
  }
  return singlePreview.value;
});
const itemCards = computed(() => diffPreview.value?.before_items ?? []);
const suggestedRules = computed<AiSuggestionRule[]>(() => suggestion.value?.rules ?? []);
const hasLowConfidence = computed(() =>
  suggestedRules.value.some((rule) => rule.needs_review || rule.confidence < 0.6),
);
const canAdopt = computed(
  () =>
    canIntervene.value &&
    selectedIndexes.value.length > 0 &&
    (!hasLowConfidence.value || lowConfidenceConfirmed.value),
);
const pipelineSteps = computed(() => run.value?.run.steps ?? []);
const runErrorCode = computed(() => {
  const raw = run.value?.run.error;
  return raw && typeof raw === 'object' && 'code' in raw ? String((raw as { code: unknown }).code) : null;
});
const runErrorText = computed(() => {
  const raw = run.value?.run.error;
  if (!raw) return null;
  const code = runErrorCode.value;
  if (code) {
    const localized = t(`errors.${code}`);
    if (localized !== `errors.${code}`) return localized;
  }
  if (typeof raw === 'object' && 'message' in raw) return String((raw as { message: unknown }).message);
  return t('errors.generic');
});

function ruleMatches(rule: Rule, value: string): boolean {
  if (!value.trim()) return false;
  const normalized = normalizeQuery(value);
  const pattern = normalizeQuery(rule.match.pattern ?? '');
  if (rule.match.mode === 'any') return true;
  if (rule.match.mode === 'exact') return normalized === pattern;
  if (rule.match.mode === 'contains') return normalized.includes(pattern);
  if (rule.match.mode === 'regex') {
    try {
      return new RegExp(pattern).test(normalized);
    } catch {
      return false;
    }
  }
  return false;
}

const matchedRules = computed(() => rules.value.filter((rule) => ruleMatches(rule, query.value)));

function codeIs(caught: unknown, code: string): boolean {
  return codeOf(caught) === code;
}

async function loadContext(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const [rulesetResponse, connectorResponse, linkResponse] = await Promise.all([
      api.action('ruleset.list') as Promise<{ items?: Ruleset[] }>,
      api.action('connector.list') as Promise<{ items?: Connector[] }>,
      api.action('link.list') as Promise<{ items?: SisterLink[] }>,
    ]);
    rulesets.value = rulesetResponse.items ?? [];
    connectors.value = connectorResponse.items ?? [];
    links.value = linkResponse.items ?? [];
    if (!selectedRulesetId.value) selectedRulesetId.value = rulesets.value[0]?.id ?? '';
    if (!selectedConnectorId.value) {
      selectedConnectorId.value =
        selectedRuleset.value?.connector_id ?? connectors.value[0]?.id ?? '';
    }
    await loadRules();
    if (caseloopConnected.value) await loadClusters();
  } catch (caught) {
    error.value = caught;
  } finally {
    loading.value = false;
  }
}

async function loadRules(): Promise<void> {
  if (!selectedRulesetId.value) {
    rules.value = [];
    return;
  }
  try {
    const response = (await api.action('rule.list', {
      ruleset_id: selectedRulesetId.value,
    })) as { items?: Rule[] };
    rules.value = response.items ?? [];
  } catch {
    rules.value = [];
  }
}

async function loadClusters(): Promise<void> {
  try {
    const response = (await api.action('caseloop.listClusters', {})) as {
      items?: CaseLoopCluster[];
      clusters?: CaseLoopCluster[];
    };
    clusters.value = response.items ?? response.clusters ?? [];
  } catch {
    clusters.value = [];
  }
}

async function onRulesetChange(): Promise<void> {
  selectedConnectorId.value =
    selectedRuleset.value?.connector_id ?? connectors.value[0]?.id ?? '';
  await loadRules();
}

function sourcePayload(): Record<string, unknown> {
  const base: Record<string, unknown> = {
    ...(selectedRulesetId.value ? { ruleset_id: selectedRulesetId.value } : {}),
    ...(selectedConnectorId.value ? { connector_id: selectedConnectorId.value } : {}),
  };
  if (sourceMode.value === 'cluster' && selectedClusterId.value) {
    return { ...base, cluster_id: selectedClusterId.value };
  }
  return { ...base, query: query.value.trim() };
}

async function runSinglePreview(): Promise<void> {
  error.value = null;
  notice.value = null;
  if (!selectedRulesetId.value || !selectedConnectorId.value || !query.value.trim()) {
    error.value = new Error(t('workbench.previewNoSource'));
    return;
  }
  previewing.value = true;
  try {
    singlePreview.value = (await api.action('workbench.searchPreview', {
      ruleset_id: selectedRulesetId.value,
      connector_id: selectedConnectorId.value,
      query: query.value.trim(),
    })) as PreviewResult;
    batch.value = null;
  } catch (caught) {
    error.value = caught;
  } finally {
    previewing.value = false;
  }
}

async function runBatchPreview(): Promise<void> {
  if (!canPreview.value) return;
  if (!selectedRulesetId.value || !selectedConnectorId.value) return;
  const queries = previewQueries.value;
  if (!queries.length) return;
  previewing.value = true;
  try {
    batch.value = (await api.action('workbench.batchPreview', {
      ruleset_id: selectedRulesetId.value,
      connector_id: selectedConnectorId.value,
      queries,
      top_k: 20,
    })) as BatchPreviewResult;
    selectedQueryIndex.value = 0;
    singlePreview.value = null;
  } catch (caught) {
    error.value = caught;
  } finally {
    previewing.value = false;
  }
}

async function generate(): Promise<void> {
  error.value = null;
  notice.value = null;
  aiUnavailable.value = false;
  suggestion.value = null;
  run.value = null;
  acceptedRuleIds.value = [];
  lowConfidenceConfirmed.value = false;
  if (!canIntervene.value) return;
  if (sourceMode.value === 'cluster' && !selectedClusterId.value) {
    error.value = new Error(t('workbench.previewNoSource'));
    return;
  }
  if (sourceMode.value === 'query' && !query.value.trim()) {
    error.value = new Error(t('workbench.previewNoSource'));
    return;
  }
  generating.value = true;
  try {
    suggestion.value = (await api.action('ai.suggestRules', sourcePayload())) as AiSuggestion;
    selectedIndexes.value = suggestion.value.rules.map((rule) => rule.index);
    notice.value = t('workbench.generated', { count: suggestion.value.rules.length });
    await runBatchPreview();
  } catch (caught) {
    if (codeIs(caught, 'ai_not_configured')) {
      aiUnavailable.value = true;
    } else {
      error.value = caught;
    }
  } finally {
    generating.value = false;
  }
}

function toggleSuggestion(index: number, checked: boolean): void {
  selectedIndexes.value = checked
    ? [...new Set([...selectedIndexes.value, index])]
    : selectedIndexes.value.filter((entry) => entry !== index);
}

async function adoptAndStart(): Promise<void> {
  const current = suggestion.value;
  if (!current) return;
  error.value = null;
  notice.value = null;
  if (!selectedIndexes.value.length) {
    error.value = new Error(t('workbench.noRulesSelected'));
    return;
  }
  if (hasLowConfidence.value && !lowConfidenceConfirmed.value) {
    error.value = new Error(t('workbench.adoptNeedsReview'));
    return;
  }
  adopting.value = true;
  try {
    const accepted = (await api.action('ai.acceptSuggestion', {
      suggestion_id: current.suggestion_id,
      ruleset_id: selectedRulesetId.value,
      rule_indexes: selectedIndexes.value,
      confirm_low_confidence: lowConfidenceConfirmed.value,
    })) as { accepted_rule_ids?: string[] };
    acceptedRuleIds.value = accepted.accepted_rule_ids ?? [];
    notice.value = t('workbench.adoptSuccess', { count: acceptedRuleIds.value.length });
    await loadRules();
    await startAutopilot();
  } catch (caught) {
    error.value = caught;
  } finally {
    adopting.value = false;
  }
}

async function startAutopilot(): Promise<void> {
  pipelineBusy.value = true;
  try {
    run.value = (await api.action('autopilot.start', {
      ruleset_id: selectedRulesetId.value,
      source:
        sourceMode.value === 'cluster' && selectedClusterId.value
          ? { type: 'cluster', cluster_id: selectedClusterId.value }
          : { type: 'query', query: query.value.trim() },
      ...(selectedConnectorId.value ? { connector_id: selectedConnectorId.value } : {}),
      queries: previewQueries.value,
      top_k: 20,
    })) as AutopilotRunDetail;
    notice.value = t('workbench.pipeline.started');
  } catch (caught) {
    error.value = caught;
  } finally {
    pipelineBusy.value = false;
  }
}

async function continueAutopilot(): Promise<void> {
  const current = run.value;
  if (!current) return;
  pipelineBusy.value = true;
  error.value = null;
  try {
    run.value = (await api.action('autopilot.continue', {
      run_id: current.run.run_id,
      rule_indexes: selectedIndexes.value,
      confirm_low_confidence: lowConfidenceConfirmed.value,
    })) as AutopilotRunDetail;
    notice.value = t('workbench.pipeline.continue');
  } catch (caught) {
    error.value = caught;
  } finally {
    pipelineBusy.value = false;
  }
}

async function refreshGate(): Promise<void> {
  const current = run.value;
  if (!current) return;
  pipelineBusy.value = true;
  try {
    run.value = (await api.action('autopilot.refreshGate', {
      run_id: current.run.run_id,
    })) as AutopilotRunDetail;
  } catch (caught) {
    error.value = caught;
  } finally {
    pipelineBusy.value = false;
  }
}

async function retryAutopilot(): Promise<void> {
  const current = run.value;
  if (!current) return;
  pipelineBusy.value = true;
  try {
    run.value = (await api.action('autopilot.retry', {
      run_id: current.run.run_id,
    })) as AutopilotRunDetail;
  } catch (caught) {
    error.value = caught;
  } finally {
    pipelineBusy.value = false;
  }
}

async function cancelAutopilot(): Promise<void> {
  const current = run.value;
  if (!current) return;
  pipelineBusy.value = true;
  try {
    await api.action('autopilot.cancel', { run_id: current.run.run_id });
    notice.value = t('workbench.pipeline.cancelled');
    run.value = null;
  } catch (caught) {
    error.value = caught;
  } finally {
    pipelineBusy.value = false;
  }
}

async function refreshAfterMutation(): Promise<void> {
  await loadRules();
  if (singlePreview.value) await runSinglePreview();
}

async function createRule(input: Record<string, unknown>): Promise<void> {
  try {
    await api.action('rule.create', {
      ruleset_id: selectedRulesetId.value,
      ...input,
    });
    notice.value = t('workbench.cards.ruleCreated');
    await refreshAfterMutation();
  } catch (caught) {
    error.value = caught;
  }
}

async function toggleRule(rule: Rule): Promise<void> {
  try {
    await api.action('rule.update', { id: rule.id, enabled: !rule.enabled });
    await refreshAfterMutation();
  } catch (caught) {
    error.value = caught;
  }
}

async function confirmPin(): Promise<void> {
  const target = pinTarget.value;
  if (!target) return;
  await createRule({
    type: 'pin',
    match: { mode: 'exact', pattern: query.value.trim() },
    priority: 10,
    payload: { pins: [{ item_id: target.item_id, position: Number(pinPosition.value) }] },
    enabled: true,
    expires_at: null,
  });
  pinTarget.value = null;
}

async function confirmBoost(): Promise<void> {
  const target = boostTarget.value;
  if (!target) return;
  await createRule({
    type: 'boost',
    match: { mode: 'exact', pattern: query.value.trim() },
    priority: 20,
    payload: {
      scope: 'items',
      values: [target.item_id],
      mode: boostMode.value,
      weight: Number(boostWeight.value),
    },
    enabled: true,
    expires_at: null,
  });
  boostTarget.value = null;
}

async function confirmBury(): Promise<void> {
  const target = buryTarget.value;
  if (!target) return;
  await createRule({
    type: 'bury',
    match: { mode: 'exact', pattern: query.value.trim() },
    priority: 20,
    payload: {
      scope: 'items',
      values: [target.item_id],
      mode: buryMode.value,
      ...(buryMode.value === 'multiply' ? { weight: Number(buryWeight.value) } : {}),
    },
    enabled: true,
    expires_at: null,
  });
  buryTarget.value = null;
}

async function blockForQuery(target: SearchItem): Promise<void> {
  await createRule({
    type: 'block',
    match: { mode: 'exact', pattern: query.value.trim() },
    priority: 30,
    payload: { scope: 'items', values: [target.item_id] },
    enabled: true,
    expires_at: null,
  });
}

async function publishGlobal(reason: string): Promise<void> {
  const target = globalTarget.value;
  if (!target) return;
  globalError.value = null;
  try {
    const response = (await api.action('blocklist.publishEmergency', {
      reason,
      changes: [{ action: 'add', dimension: 'blocked_item', value: target.item_id }],
    })) as { blocklist_version?: string };
    globalVersion.value = response.blocklist_version ?? null;
    notice.value = `${t('workbench.cards.globalApplied')} · ${response.blocklist_version ?? ''}`;
    globalTarget.value = null;
    await refreshAfterMutation();
  } catch (caught) {
    globalError.value = caught;
  }
}

function stepLabel(name: string): string {
  const key = `enums.stepName.${name}`;
  return t(key) === key ? name : t(key);
}

function stepStatusLabel(status: string): string {
  const key = `enums.stepStatus.${status}`;
  return t(key) === key ? status : t(key);
}

onMounted(loadContext);
</script>

<template>
  <div class="qj-page workbench-page">
    <PageHeader
      :eyebrow="t('nav.groups.ai')"
      :title="t('workbench.title')"
      :subtitle="t('workbench.subtitle')"
    >
      <StatusBadge :tone="caseloopConnected ? 'success' : 'neutral'">
        {{ t('enums.linkShort.caseloop') }} ·
        {{ caseloopConnected ? t('common.connected') : t('common.notConnected') }}
      </StatusBadge>
      <StatusBadge :tone="canIntervene ? 'info' : 'warning'">
        {{ canIntervene ? t('common.enabled') : t('common.readonly') }}
      </StatusBadge>
    </PageHeader>

    <section class="rp-panel rp-stack" data-test="workbench-context">
      <header class="rp-panel__head">
        <div>
          <h2 class="rp-panel__title">{{ t('workbench.context.title') }}</h2>
          <p class="rp-panel__subtitle">{{ t('workbench.context.sourceHint') }}</p>
        </div>
        <span class="rp-panel__meta">
          {{ sourceMode === 'cluster' ? t('workbench.modeCluster') : t('workbench.modeQuery') }}
        </span>
      </header>
      <div class="rp-grid rp-grid--3">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('workbench.context.ruleset') }}</span>
          <select
            v-model="selectedRulesetId"
            class="rp-select"
            data-test="workbench-ruleset"
            @change="onRulesetChange"
          >
            <option v-for="ruleset in rulesets" :key="ruleset.id" :value="ruleset.id">
              {{ ruleset.name }}
            </option>
          </select>
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('workbench.context.connector') }}</span>
          <select v-model="selectedConnectorId" class="rp-select" data-test="workbench-connector">
            <option v-for="connector in connectors" :key="connector.id" :value="connector.id">
              {{ connector.name }}
            </option>
          </select>
        </label>
        <div class="rp-field">
          <span class="rp-field__label">{{ t('workbench.sourceMode') }}</span>
          <div class="rp-inline">
            <button
              type="button"
              class="rp-button rp-button--sm rp-choice"
              :class="{ 'is-selected': sourceMode === 'query' }"
              :aria-pressed="sourceMode === 'query'"
              data-test="source-query"
              @click="sourceMode = 'query'"
            >
              {{ t('workbench.modeQuery') }}
            </button>
            <button
              type="button"
              class="rp-button rp-button--sm rp-choice"
              :class="{ 'is-selected': sourceMode === 'cluster' }"
              :aria-pressed="sourceMode === 'cluster'"
              :disabled="!caseloopConnected || !clusters.length"
              data-test="source-cluster"
              @click="sourceMode = 'cluster'"
            >
              {{ t('workbench.modeCluster') }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="sourceMode === 'cluster'" class="rp-field">
        <span class="rp-field__label">{{ t('workbench.context.cluster') }}</span>
        <select
          v-if="clusters.length"
          v-model="selectedClusterId"
          class="rp-select"
          data-test="cluster-select"
        >
          <option value="">{{ t('workbench.context.clusterPlaceholder') }}</option>
          <option
            v-for="cluster in clusters"
            :key="cluster.cluster_id"
            :value="cluster.cluster_id"
          >
            {{ cluster.title }}
          </option>
        </select>
        <EmptyState
          v-else
          :title="t('states.emptyClusters')"
          :description="
            caseloopConnected ? t('states.emptyClustersHint') : t('states.caseloopUnavailableHint')
          "
          test-id="caseloop-empty"
        >
          <template #actions>
            <RouterLink class="rp-button rp-button--secondary" to="/admin/integrations">
              {{ t('gates.setup') }}
            </RouterLink>
          </template>
        </EmptyState>
        <div v-if="selectedCluster?.representative_queries?.length" class="rp-inline">
          <span class="rp-field__label">{{ t('workbench.context.representativeQueries') }}</span>
          <button
            v-for="item in selectedCluster.representative_queries"
            :key="item.case_id"
            type="button"
            class="rp-button rp-button--sm rp-choice"
            :data-test="`cluster-query-${item.query}`"
            @click="query = item.query; sourceMode = 'query'"
          >
            {{ item.query }}
          </button>
        </div>
        <div v-if="selectedCluster" class="rp-metric-grid rp-cluster-metrics">
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('workbench.context.affectedPv') }}</dt>
            <dd class="rp-metric__value">{{ selectedCluster.affected_pv ?? 0 }}</dd>
          </div>
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('workbench.context.caseCount') }}</dt>
            <dd class="rp-metric__value">{{ selectedCluster.case_count ?? 0 }}</dd>
          </div>
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('workbench.context.rootCause') }}</dt>
            <dd class="rp-metric__value rp-metric__value--text">
              {{ selectedCluster.root_cause_summary ?? selectedCluster.root_cause_category ?? '—' }}
            </dd>
          </div>
        </div>
      </div>

      <div class="rp-grid rp-grid--3">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('workbench.context.query') }}</span>
          <input
            v-model="query"
            class="rp-input"
            data-test="workbench-query"
            :placeholder="t('workbench.context.queryPlaceholder')"
            @keyup.enter="runSinglePreview"
          />
        </label>
        <div class="rp-inline rp-sticky-action" style="align-self: end">
          <AppButton
            variant="primary"
            :disabled="!canIntervene || generating"
            :loading="generating"
            test-id="workbench-suggest"
            @click="generate"
          >
            {{ generating ? t('workbench.suggestion.generating') : t('actions.generateSuggestions') }}
          </AppButton>
          <AppButton
            variant="secondary"
            :disabled="previewing || !canPreview"
            :title="canPreview ? t('actions.runPreview') : t('common.readonly')"
            test-id="workbench-preview"
            @click="runSinglePreview"
          >
            {{ previewing ? t('common.loading') : t('actions.runPreview') }}
          </AppButton>
        </div>
        <p class="rp-hint" style="align-self: end">{{ t('workbench.suggestHint') }}</p>
      </div>

      <p v-if="!caseloopConnected" class="rp-hint" data-test="caseloop-not-connected">
        {{ t('enums.linkShort.caseloop') }} {{ t('common.notConnected') }} ·
        {{ t('states.caseloopUnavailableHint') }}
      </p>
    </section>

    <div v-if="!canPreview" class="rp-notice rp-notice--info" data-test="workbench-readonly">
      {{ t('workbench.cards.readonlyHint') }}
    </div>
    <p v-else-if="!canIntervene" class="rp-hint" data-test="workbench-readonly">
      {{ t('workbench.cards.previewOnlyHint') }}
    </p>
    <p v-if="!canGlobal" class="rp-hint" data-test="role-explanation">
      {{ t('workbench.cards.globalRoleHint') }}
    </p>

    <ErrorState
      v-if="error"
      :message="errorText(error)"
      :code="errorCode(error)"
      test-id="workbench-error"
      retry-test="workbench-retry"
      @retry="runSinglePreview"
    />
    <p v-if="notice" class="rp-notice" role="status" data-test="workbench-notice">{{ notice }}</p>
    <p v-if="globalError" class="rp-error-text" data-test="global-error">
      {{ errorText(globalError) }}
    </p>
    <p v-if="globalVersion" class="rp-notice" role="status" data-test="global-version">
      {{ t('workbench.cards.globalApplied') }} · {{ globalVersion }}
    </p>

    <div v-if="aiUnavailable" class="rp-state" data-test="workbench-ai-unavailable">
      <h2 class="rp-state__title">{{ t('states.aiUnavailable') }}</h2>
      <p class="rp-state__desc">{{ t('states.aiUnavailableHint') }}</p>
      <div class="rp-state__actions">
        <AppButton variant="secondary" data-test="open-manual" @click="mode = 'manual'">
          {{ t('actions.openManualDrawer') }}
        </AppButton>
      </div>
    </div>

    <div class="rp-tabs" role="tablist">
      <button
        type="button"
        class="rp-tab"
        :class="{ 'is-active': mode === 'ai' }"
        role="tab"
        :aria-selected="mode === 'ai'"
        data-test="ai-tab"
        @click="mode = 'ai'"
      >
        {{ t('workbench.tabs.ai') }}
      </button>
      <button
        type="button"
        class="rp-tab"
        :class="{ 'is-active': mode === 'manual' }"
        role="tab"
        :aria-selected="mode === 'manual'"
        data-test="manual-tab"
        @click="mode = 'manual'"
      >
        {{ t('workbench.tabs.manual') }}
      </button>
    </div>

    <div v-if="mode === 'ai'" class="rp-workbench">
      <section class="rp-panel rp-stack" data-test="suggestion-panel">
        <header class="rp-panel__head">
          <div>
            <h2 class="rp-panel__title">{{ t('workbench.suggestion.title') }}</h2>
            <p class="rp-panel__subtitle">{{ t('workbench.suggestion.subtitle') }}</p>
          </div>
          <span class="rp-panel__meta">{{ t('common.itemCount', { count: suggestedRules.length }) }}</span>
        </header>

        <AppSkeleton v-if="generating" data-test="suggestion-skeleton" />
        <EmptyState
          v-else-if="!suggestedRules.length"
          :title="t('workbench.suggestion.emptyTitle')"
          :description="t('workbench.suggestion.emptyHint')"
          test-id="suggestion-empty"
        />
        <template v-else>
          <article
            v-for="rule in suggestedRules"
            :key="rule.index"
            class="rp-suggestion-card"
            :class="{ 'is-blocked': rule.needs_review }"
            :data-test="`suggestion-card-${rule.index}`"
          >
            <label class="rp-checkbox">
              <input
                type="checkbox"
                :checked="selectedIndexes.includes(rule.index)"
                :data-test="`suggestion-select-${rule.index}`"
                @change="toggleSuggestion(rule.index, ($event.target as HTMLInputElement).checked)"
              />
              <StatusBadge tone="info">{{ t(`enums.ruleType.${rule.type}`) }}</StatusBadge>
              <span class="rp-text-sm">{{ t(`enums.ruleTypeHint.${rule.type}`) }}</span>
            </label>

            <div class="rp-confidence">
              <span>{{ t('workbench.suggestion.confidence') }}</span>
              <span class="rp-confidence__track" aria-hidden="true">
                <span
                  class="rp-confidence__bar"
                  :class="{ 'is-low': rule.needs_review }"
                  :style="{ width: `${Math.round(rule.confidence * 100)}%` }"
                />
              </span>
              <span>{{ Math.round(rule.confidence * 100) }}%</span>
              <StatusBadge v-if="rule.needs_review" tone="warning">
                {{ t('workbench.suggestion.lowConfidence') }}
              </StatusBadge>
            </div>

            <p class="rp-text-sm">
              <span class="rp-field__label">{{ t('workbench.suggestion.reason') }}</span>
              {{ rule.reason }}
            </p>
            <p class="rp-hint">
              {{ t('workbench.suggestion.match') }} ·
              {{ t(`enums.matchMode.${rule.match.mode}`) }} {{ rule.match.pattern }}
            </p>
            <p class="rp-subtle rp-text-xs">
              {{ t('workbench.suggestion.source') }} ·
              {{ rule.source_case_id ?? selectedCluster?.title ?? query }}
            </p>
            <TechnicalDetails
              :entries="[
                { label: t('workbench.suggestion.priority'), value: String(rule.priority) },
                { label: t('workbench.suggestion.payload'), value: JSON.stringify(rule.payload) },
                { label: t('workbench.suggestion.source'), value: rule.source_case_id ?? '—' },
                { label: t('workbench.suggestion.model'), value: suggestion?.model.name ?? '—' },
              ]"
            />
          </article>

          <label v-if="hasLowConfidence" class="rp-checkbox">
            <input v-model="lowConfidenceConfirmed" type="checkbox" data-test="confirm-low-confidence" />
            {{ t('workbench.lowConfidenceConfirm') }}
          </label>
          <AppButton
            variant="secondary"
            :disabled="!canAdopt || adopting"
            :loading="adopting"
            test-id="suggestion-adopt"
            @click="adoptAndStart"
          >
            {{ t('actions.adoptSelected') }}
          </AppButton>
        </template>

        <TechnicalDetails
          v-if="suggestion"
          :entries="[
            { label: t('workbench.suggestion.model'), value: suggestion.model.name },
            { label: t('workbench.suggestion.source'), value: suggestion.source.type },
          ]"
        />
      </section>

      <section class="rp-stack" data-test="compare-panel">
        <div class="rp-panel rp-stack">
          <header class="rp-panel__head">
            <div>
              <h2 class="rp-panel__title">{{ t('workbench.compare.title') }}</h2>
              <p class="rp-panel__subtitle">{{ t('workbench.compare.subtitle') }}</p>
            </div>
            <AppButton
              variant="secondary"
              size="sm"
              :disabled="previewing || !canPreview || !previewQueries.length"
              test-id="workbench-batch-preview"
              @click="runBatchPreview"
            >
              {{ t('actions.runBatchPreview') }}
            </AppButton>
          </header>

          <div v-if="batch" class="rp-metric-grid rp-batch-summary" data-test="batch-summary">
            <div class="rp-metric">
              <dt class="rp-metric__label">{{ t('workbench.compare.improved') }}</dt>
              <dd class="rp-metric__value">{{ batch.summary.improved_queries }}</dd>
            </div>
            <div class="rp-metric">
              <dt class="rp-metric__label">{{ t('workbench.compare.regressed') }}</dt>
              <dd class="rp-metric__value">{{ batch.summary.regressed_queries }}</dd>
            </div>
            <div class="rp-metric">
              <dt class="rp-metric__label">{{ t('workbench.compare.unchanged') }}</dt>
              <dd class="rp-metric__value">{{ batch.summary.unchanged_queries }}</dd>
            </div>
            <div class="rp-metric">
              <dt class="rp-metric__label">{{ t('workbench.compare.zeroResult') }}</dt>
              <dd class="rp-metric__value">{{ batch.summary.zero_result_queries }}</dd>
            </div>
            <div class="rp-metric">
              <dt class="rp-metric__label">{{ t('workbench.compare.avgLatency') }}</dt>
              <dd class="rp-metric__value">
                {{ batch.summary.avg_latency_ms }}
                <span class="rp-text-xs">{{ t('workbench.compare.latencyUnit') }}</span>
              </dd>
            </div>
          </div>

          <div v-if="batch?.items.length" class="rp-inline">
            <button
              v-for="(item, index) in batch.items"
              :key="item.query"
              type="button"
              class="rp-button rp-button--sm rp-choice"
              :class="{ 'is-selected': selectedQueryIndex === index }"
              :aria-pressed="selectedQueryIndex === index"
              :data-test="`preview-query-${index}`"
              @click="selectedQueryIndex = index"
            >
              {{ item.query }}
            </button>
          </div>

          <div v-if="batch?.failures.length" class="rp-failure-list rp-stack" data-test="batch-failures">
            <p class="rp-field__label">{{ t('workbench.failuresTitle') }}</p>
            <p v-for="failure in batch.failures" :key="failure.query" class="rp-error-text">
              {{ failure.query }} · {{ failure.error?.message ?? t('common.unknown') }}
            </p>
            <AppButton variant="secondary" size="sm" data-test="retry-failed" @click="runBatchPreview">
              {{ t('workbench.retryFailed') }}
            </AppButton>
          </div>

          <EmptyState
            v-if="!diffPreview"
            :title="t('states.emptyPreview')"
            :description="t('states.emptyPreviewHint')"
            test-id="preview-empty"
          />
        </div>

        <DiffPanel v-if="diffPreview" :preview="diffPreview" />

        <section class="rp-panel rp-stack">
          <header class="rp-panel__head">
            <div>
              <h2 class="rp-panel__title">{{ t('workbench.cards.baselineTitle') }}</h2>
              <p class="rp-panel__subtitle">{{ t('workbench.cards.baselineHint') }}</p>
            </div>
            <span class="rp-panel__meta">{{ t('common.itemCount', { count: itemCards.length }) }}</span>
          </header>
          <p v-if="!itemCards.length" class="rp-hint">{{ t('workbench.cards.noResultHint') }}</p>
          <div v-else class="rp-stack">
            <ItemCard
              v-for="(item, index) in itemCards"
              :key="item.item_id"
              :item="{ ...item, rank: item.rank ?? index + 1 }"
              :can-intervene="canIntervene"
              :can-global="canGlobal"
              :disabled-reason="t('workbench.cards.globalDisabled')"
              @pin="pinTarget = $event; pinPosition = 1"
              @boost="boostTarget = $event"
              @bury="buryTarget = $event"
              @block="blockForQuery"
              @global-block="globalTarget = $event; globalError = null"
            />
          </div>
        </section>
      </section>

      <section class="rp-panel rp-stack" data-test="pipeline-panel">
        <header class="rp-panel__head">
          <div>
            <h2 class="rp-panel__title">{{ t('workbench.pipeline.title') }}</h2>
            <p class="rp-panel__subtitle">{{ t('workbench.pipeline.subtitle') }}</p>
          </div>
          <StatusBadge v-if="run" tone="info">
            {{ t(`enums.autopilotStatus.${run.run.status}`) }}
          </StatusBadge>
        </header>

        <p v-if="!run" class="rp-hint">{{ t('workbench.pipelineEmpty') }}</p>
        <template v-else>
          <p class="rp-hint">{{ t('workbench.startHint') }}</p>
          <ol class="rp-timeline">
            <li
              v-for="step in pipelineSteps"
              :key="step.name"
              class="rp-step"
              :class="`is-${step.status}`"
              :data-test="`pipeline-step-${step.name}`"
            >
              <span class="rp-step__index" aria-hidden="true">
                {{ pipelineSteps.indexOf(step) + 1 }}
              </span>
              <div class="rp-step__body">
                <p class="rp-step__title">{{ stepLabel(step.name) }}</p>
                <p class="rp-hint">{{ stepStatusLabel(step.status) }}</p>
                <p v-if="step.error_message" class="rp-error-text">{{ step.error_message }}</p>
              </div>
            </li>
          </ol>

          <TechnicalDetails
            :entries="[
              { label: t('technical.releaseVersion'), value: run.run.ruleset_version ?? '—' },
              { label: t('technical.gateRun'), value: run.run.gate_run_id ?? '—' },
              { label: t('technical.experiment'), value: run.run.experiment_id ?? '—' },
            ]"
          />

          <p v-if="run.run.experiment_id" class="rp-notice" role="status" data-test="autopilot-experiment">
            {{ t('workbench.experimentReady') }} · {{ run.run.experiment_id }}
          </p>

          <p
            v-if="run.run.error"
            class="rp-error-text"
            data-test="autopilot-error"
          >
            {{ runErrorText }}
          </p>

          <div class="rp-inline">
            <AppButton
              v-if="run.run.status === 'awaiting_adoption'"
              variant="secondary"
              :confirm="false"
              :loading="pipelineBusy"
              test-id="autopilot-continue"
              @click="continueAutopilot"
            >
              {{ t('actions.continuePipeline') }}
            </AppButton>
            <AppButton
              v-if="run.run.status === 'waiting_gate'"
              variant="secondary"
              size="sm"
              :loading="pipelineBusy"
              test-id="autopilot-refresh-gate"
              @click="refreshGate"
            >
              {{ t('actions.refreshGate') }}
            </AppButton>
            <AppButton
              v-if="['gate_failed', 'experiment_failed', 'version_failed'].includes(run.run.status)"
              variant="secondary"
              size="sm"
              :loading="pipelineBusy"
              test-id="autopilot-retry"
              @click="retryAutopilot"
            >
              {{ t('workbench.pipeline.retry') }}
            </AppButton>
            <AppButton
              v-if="run.run.status !== 'completed' && run.run.status !== 'cancelled'"
              variant="ghost"
              size="sm"
              :confirm="false"
              :loading="pipelineBusy"
              test-id="autopilot-cancel"
              @click="cancelAutopilot"
            >
              {{ t('workbench.pipeline.cancel') }}
            </AppButton>
            <RouterLink
              v-if="run.run.ruleset_version"
              class="rp-button rp-button--ghost rp-button--sm"
              to="/releases"
            >
              {{ t('workbench.pipeline.viewRelease') }}
            </RouterLink>
          </div>

          <p v-if="!qjConnected" class="rp-hint" data-test="pipeline-qj-missing">
            {{ t('states.qjUnavailable') }}
          </p>
          <p v-if="!trafficlabConnected" class="rp-hint" data-test="pipeline-trafficlab-missing">
            {{ t('states.trafficlabUnavailable') }}
          </p>
        </template>
      </section>
    </div>

    <div v-else class="rp-workbench">
      <RuleDrawer
        :rules="matchedRules"
        :query="query"
        :connector-id="selectedConnectorId"
        :can-edit="canIntervene"
        data-test="manual-drawer"
        @create="createRule"
        @toggle="toggleRule"
      />

      <section class="rp-panel rp-stack">
        <header class="rp-panel__head">
          <div>
            <h2 class="rp-panel__title">{{ t('workbench.cards.baselineTitle') }}</h2>
            <p class="rp-panel__subtitle">{{ t('workbench.manual.drawerHint') }}</p>
          </div>
        </header>
        <p v-if="!itemCards.length" class="rp-hint">{{ t('workbench.cards.noResultHint') }}</p>
        <div v-else class="rp-stack">
          <ItemCard
            v-for="(item, index) in itemCards"
            :key="item.item_id"
            :item="{ ...item, rank: item.rank ?? index + 1 }"
            :can-intervene="canIntervene"
            :can-global="canGlobal"
            :disabled-reason="t('workbench.cards.globalDisabled')"
            @pin="pinTarget = $event; pinPosition = 1"
            @boost="boostTarget = $event"
            @bury="buryTarget = $event"
            @block="blockForQuery"
            @global-block="globalTarget = $event; globalError = null"
          />
        </div>
      </section>

      <DiffPanel v-if="diffPreview" :preview="diffPreview" />
      <section v-else class="rp-panel">
        <h2 class="rp-panel__title">{{ t('diff.title') }}</h2>
        <p class="rp-hint">{{ t('states.emptyPreviewHint') }}</p>
      </section>
    </div>

    <div v-if="pinTarget" class="rp-modal-backdrop" data-test="pin-dialog">
      <section class="rp-modal" role="dialog" aria-modal="true">
        <h2 class="rp-modal__title">{{ t('workbench.cards.pinTitle') }}</h2>
        <p class="rp-text-sm">{{ pinTarget.title }} · <code>{{ pinTarget.item_id }}</code></p>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('workbench.cards.pinPosition') }}</span>
          <input v-model.number="pinPosition" class="rp-input" type="number" min="1" data-test="pin-position" />
          <span class="rp-field__hint">{{ t('workbench.cards.pinPositionHint') }}</span>
        </label>
        <footer class="rp-modal__actions">
          <AppButton variant="secondary" @click="pinTarget = null">{{ t('common.cancel') }}</AppButton>
          <AppButton
            variant="secondary"
            :disabled="Number(pinPosition) < 1"
            test-id="pin-confirm"
            @click="confirmPin"
          >
            {{ t('workbench.cards.pinConfirm') }}
          </AppButton>
        </footer>
      </section>
    </div>

    <div v-if="boostTarget" class="rp-modal-backdrop" data-test="boost-dialog">
      <section class="rp-modal" role="dialog" aria-modal="true">
        <h2 class="rp-modal__title">{{ t('workbench.cards.boostTitle') }}</h2>
        <p class="rp-text-sm">{{ boostTarget.title }}</p>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('workbench.cards.boostMode') }}</span>
          <select v-model="boostMode" class="rp-select" data-test="boost-mode">
            <option value="multiply">{{ t('enums.boostMode.multiply') }}</option>
            <option value="add">{{ t('enums.boostMode.add') }}</option>
          </select>
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('workbench.cards.boostWeight') }}</span>
          <input v-model.number="boostWeight" class="rp-input" type="number" step="0.1" data-test="boost-weight" />
          <span class="rp-field__hint">{{ t('workbench.cards.boostWeightHint') }}</span>
        </label>
        <footer class="rp-modal__actions">
          <AppButton variant="secondary" @click="boostTarget = null">{{ t('common.cancel') }}</AppButton>
          <AppButton variant="secondary" test-id="boost-confirm" @click="confirmBoost">
            {{ t('workbench.cards.boostConfirm') }}
          </AppButton>
        </footer>
      </section>
    </div>

    <div v-if="buryTarget" class="rp-modal-backdrop" data-test="bury-dialog">
      <section class="rp-modal" role="dialog" aria-modal="true">
        <h2 class="rp-modal__title">{{ t('workbench.cards.buryTitle') }}</h2>
        <p class="rp-text-sm">{{ buryTarget.title }}</p>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('workbench.cards.buryMode') }}</span>
          <select v-model="buryMode" class="rp-select" data-test="bury-mode">
            <option value="multiply">{{ t('enums.buryMode.multiply') }}</option>
            <option value="demote_to_bottom">{{ t('enums.buryMode.demote_to_bottom') }}</option>
          </select>
        </label>
        <label v-if="buryMode === 'multiply'" class="rp-field">
          <span class="rp-field__label">{{ t('workbench.cards.buryWeight') }}</span>
          <input v-model.number="buryWeight" class="rp-input" type="number" step="0.01" data-test="bury-weight" />
          <span class="rp-field__hint">{{ t('workbench.cards.buryWeightHint') }}</span>
        </label>
        <footer class="rp-modal__actions">
          <AppButton variant="secondary" @click="buryTarget = null">{{ t('common.cancel') }}</AppButton>
          <AppButton variant="secondary" test-id="bury-confirm" @click="confirmBury">
            {{ t('workbench.cards.buryConfirm') }}
          </AppButton>
        </footer>
      </section>
    </div>

    <ConfirmDialog
      :open="Boolean(globalTarget)"
      :title="t('workbench.cards.globalConfirmTitle')"
      test-id="global-dialog"
      :with-reason="true"
      :min-reason="5"
      :reason-label="t('workbench.cards.globalReason')"
      reason-test="global-reason"
      confirm-test="global-confirm"
      :confirm-text="t('workbench.cards.globalConfirm')"
      tone="danger"
      @cancel="globalTarget = null"
      @confirm="publishGlobal"
    >
      {{ t('workbench.cards.globalConfirmBody') }}
      <code>{{ globalTarget?.item_id }}</code>
    </ConfirmDialog>
  </div>
</template>
