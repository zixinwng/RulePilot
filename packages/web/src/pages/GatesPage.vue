<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi } from '../api/index.js';
import { useErrorCopy } from '../composables/error-copy.js';
import { formatNumber, formatPercent } from '../composables/format.js';
import type { Release, SisterLink, TenantSettings } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import AppButton from '../components/AppButton.vue';
import ErrorState from '../components/ErrorState.vue';
import AppSkeleton from '../components/AppSkeleton.vue';
import EmptyState from '../components/EmptyState.vue';
import TechnicalDetails from '../components/TechnicalDetails.vue';
import AppSelect from '../components/AppSelect.vue';

const api = useApi();
const session = useSessionStore();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const links = ref<SisterLink[]>([]);
const releases = ref<Release[]>([]);
const settings = ref<TenantSettings>({
  require_qj_gate_for_production: false,
  require_two_person_approval: true,
});
const loading = ref(false);
const error = ref<unknown>(null);
const refreshing = ref<string | null>(null);
const notice = ref<string | null>(null);
const submitTarget = ref<Release | null>(null);
const gateMode = ref<'fast_llm' | 'hybrid_async'>('fast_llm');
const submitting = ref(false);

const qjConnected = computed(() =>
  links.value.some((link) => link.type === 'queryjudge' && link.enabled),
);
const canToggle = computed(() => session.can('admin'));
const canSubmit = computed(() => session.can('editRules'));
const gateReleases = computed(() =>
  releases.value.filter(
    (release) => release.gate_run_id || release.gate_verdict || release.status === 'draft',
  ),
);

function verdictTone(verdict: string | null | undefined): 'success' | 'danger' | 'warning' | 'neutral' {
  if (verdict === 'pass') return 'success';
  if (verdict === 'fail') return 'danger';
  if (verdict === 'inconclusive') return 'warning';
  return 'neutral';
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const [linkResponse, releaseResponse, settingsResponse] = await Promise.all([
      api.action('link.list') as Promise<{ items?: SisterLink[] }>,
      api.action('release.list') as Promise<{ items?: Release[] }>,
      api.action('tenant.getSettings') as Promise<TenantSettings>,
    ]);
    links.value = linkResponse.items ?? [];
    releases.value = releaseResponse.items ?? [];
    settings.value = settingsResponse;
  } catch (caught) {
    error.value = caught;
  } finally {
    loading.value = false;
  }
}

async function toggleGate(event: Event): Promise<void> {
  const checked = (event.target as HTMLInputElement).checked;
  const previous = settings.value.require_qj_gate_for_production;
  settings.value.require_qj_gate_for_production = checked;
  try {
    settings.value = (await api.action('tenant.updateSettings', {
      require_qj_gate_for_production: checked,
    })) as TenantSettings;
    notice.value = checked ? t('gates.toggleOn') : t('gates.toggleOff');
  } catch (caught) {
    settings.value.require_qj_gate_for_production = previous;
    error.value = caught;
  }
}

async function refresh(release: Release): Promise<void> {
  refreshing.value = release.ruleset_version;
  error.value = null;
  try {
    const updated = (await api.action('release.refreshGate', {
      ruleset_version: release.ruleset_version,
    })) as Release;
    releases.value = releases.value.map((entry) =>
      entry.ruleset_version === updated.ruleset_version ? updated : entry,
    );
    notice.value = t('gates.refreshed');
  } catch (caught) {
    error.value = caught;
  } finally {
    refreshing.value = null;
  }
}

async function submitGate(): Promise<void> {
  const release = submitTarget.value;
  if (!release) return;
  submitting.value = true;
  error.value = null;
  try {
    await api.action('release.submitGate', {
      ruleset_version: release.ruleset_version,
      mode: gateMode.value,
    });
    notice.value = `${t('gates.submitted')} · ${release.ruleset_version}`;
    submitTarget.value = null;
    await load();
  } catch (caught) {
    error.value = caught;
  } finally {
    submitting.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="qj-page">
    <PageHeader
      :eyebrow="t('nav.groups.run')"
      :title="t('gates.title')"
      :subtitle="t('gates.subtitle')"
    >
      <StatusBadge :tone="qjConnected ? 'success' : 'warning'">
        {{ qjConnected ? t('gates.connected') : t('common.notConnected') }}
      </StatusBadge>
    </PageHeader>

    <section v-if="qjConnected" class="rp-panel rp-inline">
      <label class="rp-checkbox">
        <input
          type="checkbox"
          :checked="settings.require_qj_gate_for_production"
          :disabled="!canToggle"
          data-test="gate-toggle"
          @change="toggleGate"
        />
        {{ t('gates.mandatoryToggle') }}
      </label>
      <span v-if="!canToggle" class="rp-hint">{{ t('gates.adminOnly') }}</span>
    </section>
    <section v-else class="rp-panel rp-stack" data-test="gate-not-connected">
      <div>
        <h2 class="rp-panel__title">{{ t('gates.notConnectedTitle') }}</h2>
        <p class="rp-hint">{{ t('gates.notConnectedBody') }}</p>
      </div>
      <RouterLink class="rp-button rp-button--secondary" to="/admin/integrations">
        {{ t('gates.setup') }}
      </RouterLink>
    </section>

    <ErrorState v-if="error" :message="errorText(error)" :code="errorCode(error)" @retry="load" />
    <p v-if="notice" class="rp-notice" role="status">{{ notice }}</p>
    <AppSkeleton v-if="loading" />

    <div v-else-if="gateReleases.length" class="rp-grid rp-grid--2">
      <section
        v-for="release in gateReleases"
        :key="release.ruleset_version"
        class="rp-panel rp-stack"
        :data-test="`gate-card-${release.ruleset_version}`"
      >
        <header class="rp-panel__head">
          <div>
            <h2 class="rp-panel__title">{{ release.ruleset_version }}</h2>
            <p class="rp-panel__subtitle">
              {{ t(`enums.gateMode.${release.gate_mode ?? release.gate_result?.mode ?? 'fast_llm'}`) }}
            </p>
          </div>
          <StatusBadge
            :tone="verdictTone(release.gate_verdict)"
            :data-test="`gate-verdict-${release.ruleset_version}`"
          >
            {{ t(`enums.gateVerdict.${release.gate_verdict ?? 'none'}`) }}
          </StatusBadge>
        </header>

        <dl
          v-if="release.gate_result?.metrics"
          class="rp-metric-grid"
          :data-test="`gate-metrics-${release.ruleset_version}`"
        >
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('gates.metrics.baseline') }}</dt>
            <dd class="rp-metric__value">
              {{ formatNumber(release.gate_result.metrics.baseline_ndcg) }}
            </dd>
          </div>
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('gates.metrics.candidate') }}</dt>
            <dd class="rp-metric__value">
              {{ formatNumber(release.gate_result.metrics.candidate_ndcg) }}
            </dd>
          </div>
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('gates.metrics.delta') }}</dt>
            <dd class="rp-metric__value">{{ formatNumber(release.gate_result.metrics.ndcg_delta) }}</dd>
          </div>
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('gates.metrics.zeroResult') }}</dt>
            <dd class="rp-metric__value">
              {{ formatNumber(release.gate_result.metrics.zero_result_rate_delta) }}
            </dd>
          </div>
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('gates.metrics.improved') }}</dt>
            <dd class="rp-metric__value">
              {{ formatPercent(release.gate_result.metrics.target_improved_ratio) }}
            </dd>
          </div>
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('gates.metrics.regressed') }}</dt>
            <dd class="rp-metric__value">
              {{ release.gate_result.metrics.regressed_query_count ?? 0 }}
            </dd>
          </div>
        </dl>
        <p v-else class="rp-hint">{{ t('gates.pendingMetrics') }}</p>

        <p class="rp-field__hint">{{ t('gates.metricsHint') }}</p>

        <div :data-test="`gate-regressions-${release.ruleset_version}`">
          <h3 class="rp-panel__title">{{ t('gates.failedChecks') }}</h3>
          <ul class="rp-diff-list">
            <li v-for="check in release.gate_result?.failed_checks ?? []" :key="check.code">
              <StatusBadge tone="danger">{{ t('gates.failedCheck') }}</StatusBadge>
              <code>{{ check.code }}</code>
            </li>
            <li v-for="query in release.gate_result?.regressed_queries ?? []" :key="query.query">
              <StatusBadge tone="warning">{{ t('gates.regressedQuery') }}</StatusBadge>
              <code>{{ query.query }}</code>
              <span class="rp-muted">Δ {{ query.delta ?? '—' }}</span>
            </li>
            <li
              v-if="
                !(release.gate_result?.failed_checks?.length ?? 0) &&
                !(release.gate_result?.regressed_queries?.length ?? 0)
              "
              class="rp-muted"
            >
              {{ t('gates.noFailures') }}
            </li>
          </ul>
        </div>

        <TechnicalDetails
          :entries="[
            { label: t('technical.gateRun'), value: release.gate_run_id ?? '—' },
            { label: t('technical.releaseVersion'), value: release.ruleset_version },
          ]"
        />

        <footer class="rp-inline">
          <AppButton
            v-if="canSubmit && !release.gate_run_id"
            variant="secondary"
            size="sm"
            :test-id="`gate-submit-${release.ruleset_version}`"
            @click="submitTarget = release; gateMode = 'fast_llm'"
          >
            {{ t('gates.submit') }}
          </AppButton>
          <AppButton
            variant="secondary"
            size="sm"
            :disabled="!release.gate_run_id || refreshing === release.ruleset_version"
            :test-id="`gate-refresh-${release.ruleset_version}`"
            @click="refresh(release)"
          >
            {{ t('gates.refresh') }}
          </AppButton>
        </footer>
      </section>
    </div>

    <EmptyState
      v-else
      :title="t('gates.empty')"
      :description="t('gates.emptyHint')"
      test-id="gates-empty"
    />

    <div v-if="submitTarget" class="rp-modal-backdrop" data-test="gate-submit-dialog">
      <section class="rp-modal" role="dialog" aria-modal="true">
        <h2 class="rp-modal__title">{{ t('gates.submitTitle') }}</h2>
        <p class="rp-hint">{{ t('gates.submitBody') }}</p>
        <p class="rp-text-sm">
          {{ t('gates.version') }}：{{ submitTarget.ruleset_version }}
        </p>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('gates.mode') }}</span>
          <AppSelect v-model="gateMode" data-test="gate-mode">
            <option value="fast_llm">{{ t('enums.gateMode.fast_llm') }}</option>
            <option value="hybrid_async">{{ t('enums.gateMode.hybrid_async') }}</option>
          </AppSelect>
        </label>
        <footer class="rp-modal__actions">
          <AppButton variant="secondary" @click="submitTarget = null">
            {{ t('common.cancel') }}
          </AppButton>
          <AppButton
            variant="primary"
            :confirm="false"
            :loading="submitting"
            test-id="gate-submit-confirm"
            @click="submitGate"
          >
            {{ t('gates.submitConfirm') }}
          </AppButton>
        </footer>
      </section>
    </div>
  </div>
</template>
