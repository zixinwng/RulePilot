<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { messageOf, useApi } from '../api/index.js';
import type { Release, SisterLink } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorNotice from '../components/ErrorNotice.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';

const api = useApi();
const session = useSessionStore();

const releases = ref<Release[]>([]);
const links = ref<SisterLink[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const acting = ref<string | null>(null);
const rollbackTarget = ref<Release | null>(null);
const rollbackError = ref<string | null>(null);
const rollbackReason = ref('');

const canApprove = computed(() => session.can('approve'));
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
    error.value = messageOf(caught);
  } finally {
    loading.value = false;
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
    notice.value = `已回滚到 ${target.ruleset_version}。`;
    rollbackTarget.value = null;
    await load();
  } catch (caught) {
    rollbackError.value = messageOf(caught);
  } finally {
    acting.value = null;
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <PageHeader
      eyebrow="Releases"
      title="发布历史与回滚"
      subtitle="不可变 ruleset_version 时间线、关联 experiment_id 与稳定版本一键回滚。"
    >
      <StatusBadge :tone="trafficlabConnected ? 'success' : 'warning'">
        TrafficLab {{ trafficlabConnected ? '已连接' : '未连接' }}
      </StatusBadge>
    </PageHeader>

    <p v-if="!trafficlabConnected" class="hint" data-test="trafficlab-not-connected">
      TrafficLab 未连接：灰度实验入口与实验状态列不可用，生产审批与人工回滚仍可使用。
    </p>
    <ErrorNotice v-if="error" :message="error" @retry="load" />
    <p v-if="notice" class="notice" data-test="release-notice">{{ notice }}</p>
    <p v-if="rollbackError" class="error-text">{{ rollbackError }}</p>
    <p v-if="loading" class="muted">加载发布历史…</p>

    <ol class="timeline">
      <li
        v-for="release in timeline"
        :key="release.ruleset_version"
        class="panel timeline-item"
        :data-test="`release-row-${release.ruleset_version}`"
      >
        <div class="timeline-marker" :class="`tone-${statusTone(release.status)}`" />
        <div class="timeline-body">
          <header>
            <div>
              <h2>{{ release.ruleset_version }}</h2>
              <p class="muted">
                target {{ release.target }} · actor {{ release.published_by ?? '—' }} ·
                {{ release.published_at ?? release.created_at }}
              </p>
            </div>
            <div class="badge-stack">
              <StatusBadge :tone="statusTone(release.status)">{{ release.status }}</StatusBadge>
              <StatusBadge :tone="release.gate_verdict === 'pass' ? 'success' : 'neutral'">
                Gate {{ release.gate_verdict ?? '—' }}
              </StatusBadge>
            </div>
          </header>
          <dl class="inline-metrics">
            <div><dt>seq</dt><dd>{{ release.seq }}</dd></div>
            <div>
              <dt>experiment_id</dt>
              <dd>{{ release.linked_experiment_id ?? '—' }}</dd>
            </div>
            <div><dt>approval</dt><dd>{{ release.approval_status }}</dd></div>
            <div><dt>rules</dt><dd>{{ release.compiled_payload?.rules?.length ?? 0 }}</dd></div>
          </dl>
          <footer class="card-footer">
            <button
              v-if="canApprove && release.status !== 'active'"
              type="button"
              class="secondary"
              :disabled="acting === release.ruleset_version"
              :data-test="`rollback-${release.ruleset_version}`"
              @click="openRollback(release)"
            >
              一键回滚到此版本
            </button>
          </footer>
        </div>
      </li>
      <li v-if="!loading && !timeline.length" class="panel muted">暂无发布历史。</li>
    </ol>

    <ConfirmDialog
      :open="Boolean(rollbackTarget)"
      title="回滚规则版本"
      test-id="rollback-dialog"
      :with-reason="false"
      confirm-test="rollback-confirm"
      confirm-text="确认回滚"
      @cancel="rollbackTarget = null"
      @confirm="submitRollback"
    >
      将回滚到 <code>{{ rollbackTarget?.ruleset_version }}</code>，当前 active 版本会标记为
      rolled_back，并写入审计。
      <label class="field">
        <span>回滚说明</span>
        <textarea v-model="rollbackReason" data-test="rollback-reason" rows="3" />
      </label>
    </ConfirmDialog>
  </div>
</template>
