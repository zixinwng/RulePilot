<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApi } from '../api/index.js';
import { useErrorCopy } from '../composables/error-copy.js';
import { formatDateTime } from '../composables/format.js';
import type { Release, SisterLink } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import AppButton from '../components/AppButton.vue';
import ErrorState from '../components/ErrorState.vue';
import EmptyState from '../components/EmptyState.vue';
import AppSkeleton from '../components/AppSkeleton.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import TechnicalDetails from '../components/TechnicalDetails.vue';

const api = useApi();
const session = useSessionStore();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();

const releases = ref<Release[]>([]);
const links = ref<SisterLink[]>([]);
const loading = ref(false);
const error = ref<unknown>(null);
const notice = ref<string | null>(null);
const acting = ref<string | null>(null);
const rollbackTarget = ref<Release | null>(null);
const rollbackError = ref<unknown>(null);
const rollbackReason = ref('');

const canApprove = computed(() => session.can('approve'));
const canEdit = computed(() => session.can('editRules'));
const trafficlabConnected = computed(() =>
  links.value.some((link) => link.type === 'trafficlab' && link.enabled),
);
const timeline = computed(() => [...releases.value].sort((a, b) => b.seq - a.seq));

function statusTone(
  status: Release['status'],
): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  if (status === 'active') return 'success';
  if (status === 'published_experiment') return 'info';
  if (status === 'rolled_back') return 'danger';
  if (status === 'superseded') return 'warning';
  return 'neutral';
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const [releaseResponse, linkResponse] = await Promise.all([
      api.action('release.list', {}) as Promise<{ items?: Release[] }>,
      api.action('link.list') as Promise<{ items?: SisterLink[] }>,
    ]);
    releases.value = releaseResponse.items ?? [];
    links.value = linkResponse.items ?? [];
  } catch (caught) {
    error.value = caught;
  } finally {
    loading.value = false;
  }
}

async function submitGate(release: Release): Promise<void> {
  acting.value = release.ruleset_version;
  error.value = null;
  try {
    await api.action('release.submitGate', {
      ruleset_version: release.ruleset_version,
      mode: 'fast_llm',
    });
    notice.value = `${t('gates.submitted')} · ${release.ruleset_version}`;
    await load();
  } catch (caught) {
    error.value = caught;
  } finally {
    acting.value = null;
  }
}

async function requestApproval(release: Release): Promise<void> {
  acting.value = release.ruleset_version;
  error.value = null;
  try {
    await api.action('release.requestApproval', {
      ruleset_version: release.ruleset_version,
      reason: t('actions.requestApproval'),
    });
    notice.value = `${t('releases.approvalRequested')} · ${release.ruleset_version}`;
    await load();
  } catch (caught) {
    error.value = caught;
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

function openRollback(release: Release): void {
  rollbackTarget.value = release;
  rollbackReason.value = '';
  rollbackError.value = null;
}

async function submitRollback(): Promise<void> {
  const target = rollbackTarget.value;
  if (!target) return;
  acting.value = target.ruleset_version;
  rollbackError.value = null;
  try {
    await api.action('release.rollback', {
      ruleset_id: target.ruleset_id,
      target_version: target.ruleset_version,
      reason: rollbackReason.value.trim(),
    });
    notice.value = `${t('releases.rolledBack')} · ${target.ruleset_version}`;
    rollbackTarget.value = null;
    await load();
  } catch (caught) {
    rollbackError.value = caught;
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
      :title="t('releases.title')"
      :subtitle="t('releases.subtitle')"
    >
      <StatusBadge :tone="trafficlabConnected ? 'success' : 'warning'">
        {{ trafficlabConnected ? t('common.connected') : t('releases.notConnectedShort') }}
      </StatusBadge>
    </PageHeader>

    <p v-if="!trafficlabConnected" class="rp-hint" data-test="trafficlab-not-connected">
      {{ t('releases.notConnected') }}
    </p>
    <ErrorState v-if="error" :message="errorText(error)" :code="errorCode(error)" @retry="load" />
    <p v-if="notice" class="rp-notice" role="status" data-test="release-notice">{{ notice }}</p>
    <p v-if="rollbackError" class="rp-error-text">{{ errorText(rollbackError) }}</p>
    <AppSkeleton v-if="loading" />

    <ol v-else-if="timeline.length" class="rp-stack" style="list-style: none; margin: 0; padding: 0">
      <li
        v-for="release in timeline"
        :key="release.ruleset_version"
        class="rp-panel rp-stack"
        :data-test="`release-row-${release.ruleset_version}`"
      >
        <header class="rp-panel__head">
          <div>
            <h2 class="rp-panel__title">{{ release.ruleset_version }}</h2>
            <p class="rp-panel__subtitle">
              {{ t(`enums.releaseTarget.${release.target}`) }} ·
              {{ formatDateTime(release.published_at ?? release.created_at) }}
            </p>
          </div>
          <div class="rp-inline">
            <StatusBadge :tone="statusTone(release.status)">
              {{ t(`enums.releaseStatus.${release.status}`) }}
            </StatusBadge>
            <StatusBadge :tone="release.gate_verdict === 'pass' ? 'success' : 'neutral'">
              {{ t('gates.columns.verdict') }} ·
              {{ t(`enums.gateVerdict.${release.gate_verdict ?? 'none'}`) }}
            </StatusBadge>
            <StatusBadge tone="neutral">
              {{ t(`enums.approvalStatus.${release.approval_status}`) }}
            </StatusBadge>
          </div>
        </header>

        <dl class="rp-metric-grid">
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('releases.columns.rules') }}</dt>
            <dd class="rp-metric__value">{{ release.compiled_payload?.rules?.length ?? 0 }}</dd>
          </div>
          <div class="rp-metric">
            <dt class="rp-metric__label">{{ t('releases.columns.approval') }}</dt>
            <dd class="rp-metric__value">
              {{ t(`enums.approvalStatus.${release.approval_status}`) }}
            </dd>
          </div>
        </dl>

        <TechnicalDetails
          :entries="[
            { label: t('technical.releaseVersion'), value: release.ruleset_version },
            { label: t('technical.gateRun'), value: release.gate_run_id ?? '—' },
            { label: t('technical.experiment'), value: release.linked_experiment_id ?? '—' },
          ]"
        />

        <footer class="rp-inline">
          <AppButton
            v-if="canEdit && release.status === 'draft' && release.approval_status === 'none'"
            variant="secondary"
            size="sm"
            :loading="acting === release.ruleset_version"
            :test-id="`submit-gate-${release.ruleset_version}`"
            @click="submitGate(release)"
          >
            {{ t('actions.submitGate') }}
          </AppButton>
          <AppButton
            v-if="canEdit && release.status === 'draft' && release.approval_status === 'none'"
            variant="secondary"
            size="sm"
            :loading="acting === release.ruleset_version"
            :test-id="`request-approval-${release.ruleset_version}`"
            @click="requestApproval(release)"
          >
            {{ t('actions.requestApproval') }}
          </AppButton>
          <AppButton
            v-if="
              canEdit &&
              trafficlabConnected &&
              release.target !== 'trafficlab' &&
              ['draft', 'pending_approval'].includes(release.status)
            "
            variant="secondary"
            size="sm"
            :disabled="release.gate_verdict !== 'pass'"
            :title="release.gate_verdict !== 'pass' ? t('errors.gate_not_passed') : ''"
            :loading="acting === release.ruleset_version"
            :test-id="`publish-experiment-${release.ruleset_version}`"
            @click="publish(release, 'trafficlab')"
          >
            {{ t('actions.publishExperiment') }}
          </AppButton>
          <AppButton
            v-if="canApprove && release.status !== 'active'"
            variant="secondary"
            size="sm"
            :disabled="release.approval_status !== 'approved'"
            :title="
              release.approval_status !== 'approved'
                ? t('errors.approval_required')
                : t('actions.publishProduction')
            "
            :loading="acting === release.ruleset_version"
            :test-id="`publish-production-${release.ruleset_version}`"
            @click="publish(release, 'production')"
          >
            {{ t('actions.publishProduction') }}
          </AppButton>
          <AppButton
            v-if="canApprove && release.status !== 'active'"
            variant="danger-ghost"
            size="sm"
            :confirm="false"
            :test-id="`rollback-${release.ruleset_version}`"
            @click="openRollback(release)"
          >
            {{ t('releases.rollback') }}
          </AppButton>
        </footer>
      </li>
    </ol>

    <EmptyState
      v-else
      :title="t('releases.empty')"
      :description="t('releases.emptyHint')"
      test-id="releases-empty"
    />

    <ConfirmDialog
      :open="Boolean(rollbackTarget)"
      :title="t('releases.rollbackTitle')"
      test-id="rollback-dialog"
      :with-reason="false"
      confirm-test="rollback-confirm"
      :confirm-text="t('releases.rollbackConfirm')"
      tone="danger"
      @cancel="rollbackTarget = null"
      @confirm="submitRollback"
    >
      {{ t('releases.rollbackBody') }}
      <label class="rp-field">
        <span class="rp-field__label">{{ t('releases.rollbackReason') }}</span>
        <textarea v-model="rollbackReason" class="rp-textarea" data-test="rollback-reason" rows="3" />
      </label>
    </ConfirmDialog>
  </div>
</template>
