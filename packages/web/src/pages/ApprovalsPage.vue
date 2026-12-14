<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi } from '../api/index.js';
import { useErrorCopy } from '../composables/error-copy.js';
import { formatNumber } from '../composables/format.js';
import type { Release, SisterLink, TenantSettings } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import AppButton from '../components/AppButton.vue';
import ErrorState from '../components/ErrorState.vue';
import AppSkeleton from '../components/AppSkeleton.vue';
import EmptyState from '../components/EmptyState.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import TechnicalDetails from '../components/TechnicalDetails.vue';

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
const notice = ref<string | null>(null);
const acting = ref<string | null>(null);
const processed = ref<Record<string, 'approved' | 'rejected'>>({});
const rejectTarget = ref<Release | null>(null);
const rejectError = ref<unknown>(null);

const canApprove = computed(() => session.can('approve'));
const trafficlabConnected = computed(() =>
  links.value.some((link) => link.type === 'trafficlab' && link.enabled),
);
const pending = computed(() =>
  releases.value.filter((release) => release.status === 'pending_approval'),
);

interface SnapshotShape {
  queries?: Array<{ query?: string; role?: string }>;
  cluster_ids?: string[];
  case_ids?: string[];
  before_items?: Array<Record<string, unknown>>;
  after_items?: Array<Record<string, unknown>>;
}

function snapshotOf(release: Release): SnapshotShape {
  return (release.preview_snapshot ?? {}) as SnapshotShape;
}

function disabledReason(release: Release): string | null {
  if (!canApprove.value) return t('approvals.disabledReason.readonly');
  if (processed.value[release.ruleset_version] === 'rejected') return t('approvals.rejected');
  if (release.approval_requested_by && release.approval_requested_by === session.user?.id) {
    return t('approvals.disabledReason.self');
  }
  if (settings.value.require_qj_gate_for_production && release.gate_verdict !== 'pass') {
    return t('approvals.disabledReason.gate');
  }
  if (processed.value[release.ruleset_version] === 'approved') return t('approvals.approved');
  return null;
}

function verdictTone(verdict: string | null): 'success' | 'danger' | 'warning' | 'neutral' {
  if (verdict === 'pass') return 'success';
  if (verdict === 'fail') return 'danger';
  if (verdict === 'inconclusive') return 'warning';
  return 'neutral';
}

function approvalTone(release: Release): 'success' | 'danger' | 'neutral' {
  if (processed.value[release.ruleset_version] === 'approved' || release.approval_status === 'approved') {
    return 'success';
  }
  if (processed.value[release.ruleset_version] === 'rejected' || release.approval_status === 'rejected') {
    return 'danger';
  }
  return 'neutral';
}

function approvalLabel(release: Release): string {
  if (processed.value[release.ruleset_version] === 'approved' || release.approval_status === 'approved') {
    return t('approvals.approved');
  }
  if (processed.value[release.ruleset_version] === 'rejected' || release.approval_status === 'rejected') {
    return t('approvals.rejected');
  }
  return t('enums.approvalStatus.pending');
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

async function approve(release: Release): Promise<void> {
  acting.value = release.ruleset_version;
  error.value = null;
  try {
    const updated = (await api.action('release.approve', {
      ruleset_version: release.ruleset_version,
      reason: t('approvals.approveReasonValue'),
    })) as Release;
    releases.value = releases.value.map((entry) =>
      entry.ruleset_version === updated.ruleset_version ? updated : entry,
    );
    processed.value[release.ruleset_version] = 'approved';
    notice.value = `${t('approvals.approved')} · ${release.ruleset_version}`;
  } catch (caught) {
    error.value = caught;
  } finally {
    acting.value = null;
  }
}

async function reject(reason: string): Promise<void> {
  const release = rejectTarget.value;
  if (!release) return;
  rejectError.value = null;
  acting.value = release.ruleset_version;
  try {
    const updated = (await api.action('release.reject', {
      ruleset_version: release.ruleset_version,
      reason,
    })) as Release;
    releases.value = releases.value.map((entry) =>
      entry.ruleset_version === updated.ruleset_version ? updated : entry,
    );
    processed.value[release.ruleset_version] = 'rejected';
    notice.value = `${t('approvals.rejected')} · ${release.ruleset_version}`;
    rejectTarget.value = null;
  } catch (caught) {
    rejectError.value = caught;
  } finally {
    acting.value = null;
  }
}

async function publish(release: Release, target: 'trafficlab' | 'production'): Promise<void> {
  acting.value = release.ruleset_version;
  error.value = null;
  try {
    await api.action('release.publish', {
      ruleset_version: release.ruleset_version,
      target,
    });
    notice.value = `${t('releases.publishSuccess')} · ${release.ruleset_version}`;
    await load();
  } catch (caught) {
    error.value = caught;
  } finally {
    acting.value = null;
  }
}

onMounted(load);
</script>

<template>
  <div class="qj-page">
    <PageHeader
      :eyebrow="t('nav.groups.run')"
      :title="t('approvals.title')"
      :subtitle="t('approvals.subtitle')"
    >
      <StatusBadge :tone="canApprove ? 'info' : 'warning'">
        {{ canApprove ? t('approvals.title') : t('common.readonly') }}
      </StatusBadge>
    </PageHeader>

    <ErrorState v-if="error" :message="errorText(error)" :code="errorCode(error)" @retry="load" />
    <p v-if="notice" class="rp-notice" role="status" data-test="approval-notice">{{ notice }}</p>
    <AppSkeleton v-if="loading" />

    <div v-else-if="pending.length" class="rp-stack">
      <section
        v-for="release in pending"
        :key="release.ruleset_version"
        class="rp-panel rp-stack"
        :data-test="`approval-card-${release.ruleset_version}`"
      >
        <header class="rp-panel__head">
          <div>
            <h2 class="rp-panel__title">{{ release.ruleset_version }}</h2>
            <p class="rp-panel__subtitle">
              {{ t(`enums.releaseTarget.${release.target}`) }} ·
              {{ t('approvals.requestedBy') }}
              {{ release.approval_requested_by ?? '—' }}
            </p>
          </div>
          <div class="rp-inline">
            <StatusBadge :tone="verdictTone(release.gate_verdict)">
              {{ t('approvals.gateResult') }} ·
              {{ t(`enums.gateVerdict.${release.gate_verdict ?? 'none'}`) }}
            </StatusBadge>
            <StatusBadge :tone="approvalTone(release)">{{ approvalLabel(release) }}</StatusBadge>
          </div>
        </header>

        <div class="rp-grid rp-grid--3">
          <div>
            <h3 class="rp-panel__title">{{ t('approvals.ruleDiff') }}</h3>
            <ul class="rp-diff-list">
              <li v-for="rule in release.compiled_payload?.rules ?? []" :key="rule.rule_id">
                <StatusBadge tone="info">{{ t(`enums.ruleType.${rule.type}`) }}</StatusBadge>
                <span class="rp-text-sm">
                  {{ t(`enums.matchMode.${rule.match?.mode ?? 'any'}`) }} ·
                  {{ rule.match?.pattern || t('drawer.anyQuery') }}
                </span>
              </li>
              <li v-if="!release.compiled_payload?.rules?.length" class="rp-muted">
                {{ t('approvals.noRuleDiff') }}
              </li>
            </ul>
          </div>

          <div>
            <h3 class="rp-panel__title">{{ t('approvals.previewSnapshot') }}</h3>
            <p class="rp-hint">
              {{ t('approvals.queryCount', { count: snapshotOf(release).queries?.length ?? 0 }) }}
            </p>
            <p class="rp-hint">
              {{ t('diff.added') }} {{ snapshotOf(release).before_items?.length ?? 0 }} →
              {{ snapshotOf(release).after_items?.length ?? 0 }}
            </p>
          </div>

          <div>
            <h3 class="rp-panel__title">{{ t('approvals.gateResult') }}</h3>
            <p class="rp-text-sm">
              {{ t('gates.metrics.baseline') }}：
              {{ formatNumber(release.gate_result?.metrics?.baseline_ndcg) }}
            </p>
            <p class="rp-text-sm">
              {{ t('gates.metrics.candidate') }}：
              {{ formatNumber(release.gate_result?.metrics?.candidate_ndcg) }}
            </p>
            <ul class="rp-diff-list">
              <li v-for="check in release.gate_result?.failed_checks ?? []" :key="check.code">
                <StatusBadge tone="danger">{{ t('gates.failedCheck') }}</StatusBadge>
                <code>{{ check.code }}</code>
              </li>
              <li v-if="!(release.gate_result?.failed_checks?.length ?? 0)" class="rp-muted">
                {{ t('gates.noFailures') }}
              </li>
            </ul>
          </div>
        </div>

        <TechnicalDetails
          :entries="[
            { label: t('technical.gateRun'), value: release.gate_run_id ?? '—' },
            {
              label: t('technical.cluster'),
              value: snapshotOf(release).cluster_ids?.join(', ') ?? '—',
            },
            {
              label: t('technical.case'),
              value: snapshotOf(release).case_ids?.join(', ') ?? '—',
            },
          ]"
        />

        <p
          v-if="disabledReason(release)"
          class="rp-hint"
          :data-test="`approval-disabled-reason-${release.ruleset_version}`"
        >
          {{ disabledReason(release) }}
        </p>

        <footer class="rp-inline">
          <AppButton
            variant="secondary"
            :disabled="Boolean(disabledReason(release)) || acting === release.ruleset_version"
            :data-test="`approve-${release.ruleset_version}`"
            @click="approve(release)"
          >
            {{ t('approvals.approve') }}
          </AppButton>
          <AppButton
            variant="danger-ghost"
            :confirm="false"
            :disabled="!canApprove || acting === release.ruleset_version"
            :data-test="`reject-${release.ruleset_version}`"
            @click="rejectTarget = release; rejectError = null"
          >
            {{ t('approvals.reject') }}
          </AppButton>
          <AppButton
            v-if="
              canApprove &&
              trafficlabConnected &&
              (processed[release.ruleset_version] === 'approved' ||
                release.approval_status === 'approved')
            "
            variant="secondary"
            :confirm="false"
            :loading="acting === release.ruleset_version"
            :data-test="`publish-experiment-${release.ruleset_version}`"
            @click="publish(release, 'trafficlab')"
          >
            {{ t('actions.publishExperiment') }}
          </AppButton>
          <AppButton
            v-if="
              canApprove &&
              (processed[release.ruleset_version] === 'approved' ||
                release.approval_status === 'approved')
            "
            variant="secondary"
            :confirm="false"
            :loading="acting === release.ruleset_version"
            :data-test="`publish-production-${release.ruleset_version}`"
            @click="publish(release, 'production')"
          >
            {{ t('actions.publishProduction') }}
          </AppButton>
        </footer>
      </section>
    </div>

    <EmptyState
      v-else
      :title="t('approvals.empty')"
      :description="t('approvals.emptyHint')"
      test-id="approvals-empty"
    />

    <p v-if="rejectError" class="rp-error-text">{{ errorText(rejectError) }}</p>
    <ConfirmDialog
      :open="Boolean(rejectTarget)"
      :title="t('approvals.rejectTitle')"
      test-id="reject-dialog"
      :min-reason="5"
      :reason-label="t('approvals.rejectReason')"
      reason-test="reject-reason"
      confirm-test="reject-confirm"
      :confirm-text="t('approvals.rejectConfirm')"
      tone="danger"
      @cancel="rejectTarget = null"
      @confirm="reject"
    >
      {{ t('approvals.rejectBody') }}
    </ConfirmDialog>
  </div>
</template>
