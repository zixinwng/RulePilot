<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { messageOf, useApi } from '../api/index.js';
import type { Release, SisterLink, TenantSettings } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorNotice from '../components/ErrorNotice.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';

const api = useApi();
const session = useSessionStore();

const links = ref<SisterLink[]>([]);
const releases = ref<Release[]>([]);
const settings = ref<TenantSettings>({
  require_qj_gate_for_production: false,
  require_two_person_approval: true,
});
const loading = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const acting = ref<string | null>(null);
const processed = ref<Record<string, 'approved' | 'rejected'>>({});
const rejectTarget = ref<Release | null>(null);
const rejectError = ref<string | null>(null);

const canApprove = computed(() => session.can('approve'));
const pending = computed(() => releases.value.filter((release) => release.status === 'pending_approval'));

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
  if (!canApprove.value) return '当前角色无权审批生产发布。';
  if (release.approval_requested_by && release.approval_requested_by === session.user?.id) {
    return '需要第二位审批人：不能批准自己发起的发布。';
  }
  if (settings.value.require_qj_gate_for_production && release.gate_verdict !== 'pass') {
    return '门禁未通过：生产发布前必须取得 QueryJudge Pass。';
  }
  if (processed.value[release.ruleset_version] === 'approved') return '该版本已批准。';
  if (processed.value[release.ruleset_version] === 'rejected') return '该版本已驳回。';
  return null;
}

function verdictTone(verdict: string | null): 'success' | 'danger' | 'warning' | 'neutral' {
  if (verdict === 'pass') return 'success';
  if (verdict === 'fail') return 'danger';
  if (verdict === 'inconclusive') return 'warning';
  return 'neutral';
}

function verdictLabel(verdict: string | null): string {
  if (verdict === 'pass') return 'Pass';
  if (verdict === 'fail') return 'Fail';
  if (verdict === 'inconclusive') return 'Inconclusive';
  return '未提交';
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
    error.value = messageOf(caught);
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
      reason: '通过审批',
    })) as Release;
    releases.value = releases.value.map((entry) =>
      entry.ruleset_version === updated.ruleset_version ? updated : entry,
    );
    processed.value[release.ruleset_version] = 'approved';
    notice.value = `已批准 ${release.ruleset_version}，可继续发布到生产。`;
  } catch (caught) {
    error.value = messageOf(caught);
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
    notice.value = `已驳回 ${release.ruleset_version}，版本已退回 draft。`;
    rejectTarget.value = null;
  } catch (caught) {
    rejectError.value = messageOf(caught);
  } finally {
    acting.value = null;
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <PageHeader
      eyebrow="Production approvals"
      title="生产发布审批台"
      subtitle="双人审批、规则 Diff、沙箱快照、QueryJudge 门禁与 CaseLoop 来源簇集中展示。"
    >
      <StatusBadge :tone="canApprove ? 'info' : 'warning'">
        {{ canApprove ? '可审批' : '只读' }}
      </StatusBadge>
    </PageHeader>

    <ErrorNotice v-if="error" :message="error" @retry="load" />
    <p v-if="notice" class="notice" data-test="approval-notice">{{ notice }}</p>
    <p v-if="loading" class="muted">加载待审批发布…</p>

    <div class="approval-grid">
      <section
        v-for="release in pending"
        :key="release.ruleset_version"
        class="panel approval-card"
        :data-test="`approval-card-${release.ruleset_version}`"
      >
        <header class="panel-head">
          <div>
            <h2>{{ release.ruleset_version }}</h2>
            <p class="muted">
              target {{ release.target }} · 申请人 <code>{{ release.approval_requested_by ?? '—' }}</code>
            </p>
          </div>
          <div class="badge-stack">
            <StatusBadge :tone="verdictTone(release.gate_verdict)">
              Gate {{ verdictLabel(release.gate_verdict) }}
            </StatusBadge>
            <StatusBadge tone="neutral">
              {{ processed[release.ruleset_version] === 'approved' ? '已批准' : processed[release.ruleset_version] === 'rejected' ? '已驳回' : '待审批' }}
            </StatusBadge>
          </div>
        </header>

        <div class="approval-columns">
          <div>
            <h3>规则 Diff</h3>
            <ul class="compact-list">
              <li v-for="rule in release.compiled_payload?.rules ?? []" :key="rule.rule_id">
                <StatusBadge tone="info">{{ rule.type }}</StatusBadge>
                <code>{{ rule.match?.mode }}:{{ rule.match?.pattern || 'any' }}</code>
                <span class="muted">{{ JSON.stringify(rule.payload ?? {}) }}</span>
              </li>
              <li v-if="!release.compiled_payload?.rules?.length" class="muted">无编译规则。</li>
            </ul>
          </div>

          <div>
            <h3>沙箱快照</h3>
            <p class="muted">
              Query：
              {{ snapshotOf(release).queries?.map((query) => query.query).join(', ') || '—' }}
            </p>
            <p class="muted">
              Before {{ snapshotOf(release).before_items?.length ?? 0 }} 条 → After
              {{ snapshotOf(release).after_items?.length ?? 0 }} 条
            </p>
            <ul class="compact-list">
              <li>
                <span class="muted">cluster_ids</span>
                <code>{{ snapshotOf(release).cluster_ids?.join(', ') || '—' }}</code>
              </li>
              <li>
                <span class="muted">case_ids</span>
                <code>{{ snapshotOf(release).case_ids?.join(', ') || '—' }}</code>
              </li>
            </ul>
          </div>

          <div>
            <h3>QueryJudge 门禁</h3>
            <p>
              <code data-test="approval-gate-run">{{ release.gate_run_id ?? '未提交' }}</code>
            </p>
            <p class="muted">
              Baseline {{ release.gate_result?.metrics?.baseline_ndcg ?? '—' }} · Candidate
              {{ release.gate_result?.metrics?.candidate_ndcg ?? '—' }}
            </p>
            <ul class="compact-list">
              <li v-for="check in release.gate_result?.failed_checks ?? []" :key="check.code">
                <StatusBadge tone="danger">{{ check.code }}</StatusBadge>
              </li>
              <li v-if="!(release.gate_result?.failed_checks?.length ?? 0)" class="muted">无失败检查。</li>
            </ul>
          </div>
        </div>

        <p
          v-if="disabledReason(release)"
          class="hint approval-blocked"
          :data-test="`approval-disabled-reason-${release.ruleset_version}`"
        >
          {{ disabledReason(release) }}
        </p>

        <footer class="card-footer">
          <button
            type="button"
            class="primary"
            :disabled="Boolean(disabledReason(release)) || acting === release.ruleset_version"
            :data-test="`approve-${release.ruleset_version}`"
            @click="approve(release)"
          >
            批准
          </button>
          <button
            type="button"
            class="danger"
            :disabled="!canApprove || acting === release.ruleset_version"
            :data-test="`reject-${release.ruleset_version}`"
            @click="rejectTarget = release; rejectError = null"
          >
            驳回
          </button>
        </footer>
      </section>

      <section v-if="!loading && !pending.length" class="panel">
        <p class="muted">当前没有待审批的生产发布。</p>
      </section>
    </div>

    <p v-if="rejectError" class="error-text">{{ rejectError }}</p>
    <ConfirmDialog
      :open="Boolean(rejectTarget)"
      title="驳回生产发布"
      test-id="reject-dialog"
      :min-reason="1"
      reason-label="驳回原因（必填）"
      reason-test="reject-reason"
      confirm-test="reject-confirm"
      confirm-text="确认驳回"
      tone="danger"
      @cancel="rejectTarget = null"
      @confirm="reject"
    >
      驳回后 <code>{{ rejectTarget?.ruleset_version }}</code> 将退回 draft。
    </ConfirmDialog>
  </div>
</template>
