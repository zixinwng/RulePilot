<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { messageOf, useApi } from '../api/index.js';
import type { Release, SisterLink, TenantSettings } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorNotice from '../components/ErrorNotice.vue';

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
const refreshing = ref<string | null>(null);
const notice = ref<string | null>(null);

const qjConnected = computed(() =>
  links.value.some((link) => link.type === 'queryjudge' && link.enabled),
);
const canToggle = computed(() => session.can('admin'));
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

function verdictLabel(verdict: string | null | undefined): string {
  if (verdict === 'pass') return 'Pass';
  if (verdict === 'fail') return 'Fail';
  if (verdict === 'inconclusive') return 'Inconclusive';
  return '未提交';
}

function metric(value: number | undefined, digits = 3): string {
  return value === undefined ? '—' : value.toFixed(digits);
}

function percent(value: number | undefined): string {
  return value === undefined ? '—' : `${(value * 100).toFixed(1)}%`;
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

async function toggleGate(event: Event): Promise<void> {
  const checked = (event.target as HTMLInputElement).checked;
  const previous = settings.value.require_qj_gate_for_production;
  settings.value.require_qj_gate_for_production = checked;
  try {
    settings.value = (await api.action('tenant.updateSettings', {
      require_qj_gate_for_production: checked,
    })) as TenantSettings;
    notice.value = checked ? '生产发布已强制要求 QueryJudge 门禁通过。' : '已关闭生产发布强制门禁。';
  } catch (caught) {
    settings.value.require_qj_gate_for_production = previous;
    error.value = messageOf(caught);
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
    notice.value = `已刷新 ${release.ruleset_version} 的门禁结果。`;
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    refreshing.value = null;
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <PageHeader
      eyebrow="QueryJudge gates"
      title="QueryJudge 门禁中心"
      subtitle="查看发布前离线回归门禁的 verdict、NDCG 变化、零结果与退化词，并在回调丢失时手动刷新。"
    >
      <StatusBadge :tone="qjConnected ? 'success' : 'warning'">
        QueryJudge {{ qjConnected ? '已连接' : '未连接' }}
      </StatusBadge>
    </PageHeader>

    <section v-if="qjConnected" class="panel settings-row">
      <label class="switch">
        <input
          type="checkbox"
          :checked="settings.require_qj_gate_for_production"
          :disabled="!canToggle"
          data-test="gate-toggle"
          @change="toggleGate"
        />
        生产发布必须通过 QueryJudge 门禁
      </label>
      <span v-if="!canToggle" class="hint">仅 tenant_admin 可修改租户发布设置。</span>
    </section>
    <section v-else class="panel not-connected" data-test="gate-not-connected">
      <div>
        <h2>QueryJudge 未连接</h2>
        <p class="muted">门禁入口与强制门禁开关不可用；生产发布继续走人工审批。</p>
      </div>
      <RouterLink class="button-link secondary" to="/admin/integrations">配置集成</RouterLink>
    </section>

    <ErrorNotice v-if="error" :message="error" @retry="load" />
    <p v-if="notice" class="notice">{{ notice }}</p>
    <p v-if="loading" class="muted">加载门禁状态…</p>

    <div class="gate-grid">
      <section
        v-for="release in gateReleases"
        :key="release.ruleset_version"
        class="panel gate-card"
        :data-test="`gate-card-${release.ruleset_version}`"
      >
        <header class="panel-head">
          <div>
            <h2>{{ release.ruleset_version }}</h2>
            <p class="muted">
              {{ release.gate_mode ?? release.gate_result?.mode ?? '—' }} ·
              <code>{{ release.gate_run_id ?? '未提交' }}</code>
            </p>
          </div>
          <StatusBadge
            :tone="verdictTone(release.gate_verdict)"
            :data-test="`gate-verdict-${release.ruleset_version}`"
          >
            {{ verdictLabel(release.gate_verdict) }}
          </StatusBadge>
        </header>

        <dl v-if="release.gate_result?.metrics" class="metric-grid" :data-test="`gate-metrics-${release.ruleset_version}`">
          <div><dt>Baseline NDCG</dt><dd>{{ metric(release.gate_result.metrics.baseline_ndcg) }}</dd></div>
          <div><dt>Candidate NDCG</dt><dd>{{ metric(release.gate_result.metrics.candidate_ndcg) }}</dd></div>
          <div><dt>Δ NDCG</dt><dd>{{ metric(release.gate_result.metrics.ndcg_delta) }}</dd></div>
          <div>
            <dt>零结果变化</dt>
            <dd>{{ metric(release.gate_result.metrics.zero_result_rate_delta) }}</dd>
          </div>
          <div>
            <dt>目标改善比例</dt>
            <dd>{{ percent(release.gate_result.metrics.target_improved_ratio) }}</dd>
          </div>
          <div>
            <dt>退化词数</dt>
            <dd>{{ release.gate_result.metrics.regressed_query_count ?? 0 }}</dd>
          </div>
        </dl>
        <p v-else class="muted">尚未收到门禁指标回调。</p>

        <div :data-test="`gate-regressions-${release.ruleset_version}`">
          <h3>失败检查与退化词</h3>
          <ul class="compact-list">
            <li v-for="check in release.gate_result?.failed_checks ?? []" :key="check.code">
              <StatusBadge tone="danger">{{ check.code }}</StatusBadge>
              <code>{{ JSON.stringify(check.detail ?? {}) }}</code>
            </li>
            <li
              v-for="query in release.gate_result?.regressed_queries ?? []"
              :key="query.query"
            >
              <StatusBadge tone="warning">regressed</StatusBadge>
              <code>{{ query.query }}</code>
              <span class="muted">Δ {{ query.delta ?? '—' }}</span>
            </li>
            <li
              v-if="
                !(release.gate_result?.failed_checks?.length ?? 0) &&
                !(release.gate_result?.regressed_queries?.length ?? 0)
              "
              class="muted"
            >
              无失败检查或退化词。
            </li>
          </ul>
        </div>

        <footer class="card-footer">
          <button
            type="button"
            class="secondary"
            :disabled="!release.gate_run_id || refreshing === release.ruleset_version"
            :data-test="`gate-refresh-${release.ruleset_version}`"
            @click="refresh(release)"
          >
            刷新门禁结果
          </button>
        </footer>
      </section>

      <section v-if="!loading && !gateReleases.length" class="panel">
        <p class="muted">暂无带门禁记录的发布版本。</p>
      </section>
    </div>
  </div>
</template>
