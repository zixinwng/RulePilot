<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { messageOf, useApi } from '../api/index.js';
import type { Connector, Ruleset } from '../api/types.js';
import { useSessionStore } from '../stores/session.js';
import PageHeader from '../components/PageHeader.vue';
import StatusBadge from '../components/StatusBadge.vue';
import ErrorNotice from '../components/ErrorNotice.vue';

const api = useApi();
const session = useSessionStore();
const rulesets = ref<Ruleset[]>([]);
const connectors = ref<Connector[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const showForm = ref(false);
const saving = ref(false);
const form = reactive({ slug: '', name: '', connector_id: '' });

const canEdit = computed(() => session.can('editRules'));

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const [rulesetResponse, connectorResponse] = await Promise.all([
      api.action('ruleset.list') as Promise<{ items?: Ruleset[] }>,
      api.action('connector.list') as Promise<{ items?: Connector[] }>,
    ]);
    rulesets.value = rulesetResponse.items ?? [];
    connectors.value = connectorResponse.items ?? [];
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    loading.value = false;
  }
}

async function createRuleset(): Promise<void> {
  saving.value = true;
  error.value = null;
  try {
    await api.action('ruleset.create', {
      slug: form.slug.trim(),
      name: form.name.trim(),
      ...(form.connector_id ? { connector_id: form.connector_id } : {}),
    });
    notice.value = `已创建规则集 ${form.slug}`;
    showForm.value = false;
    form.slug = '';
    form.name = '';
    form.connector_id = '';
    await load();
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <PageHeader title="规则集与规则管理" eyebrow="Rulesets" subtitle="管理草稿规则集、活跃版本与规则明细。">
      <button
        v-if="canEdit"
        type="button"
        class="primary"
        data-test="ruleset-new"
        @click="showForm = !showForm"
      >
        新建规则集
      </button>
      <StatusBadge v-else tone="warning" data-test="rulesets-readonly">只读</StatusBadge>
    </PageHeader>

    <ErrorNotice v-if="error" :message="error" @retry="load" />
    <p v-if="notice" class="notice">{{ notice }}</p>

    <form v-if="showForm" class="panel inline-form" @submit.prevent="createRuleset">
      <label class="field">
        <span>Slug</span>
        <input v-model="form.slug" data-test="ruleset-slug" placeholder="main" required />
      </label>
      <label class="field">
        <span>名称</span>
        <input v-model="form.name" data-test="ruleset-name" placeholder="主规则集" required />
      </label>
      <label class="field">
        <span>默认连接器</span>
        <select v-model="form.connector_id">
          <option value="">未绑定</option>
          <option v-for="connector in connectors" :key="connector.id" :value="connector.id">
            {{ connector.name }}
          </option>
        </select>
      </label>
      <button type="submit" class="primary" :disabled="saving" data-test="ruleset-save">
        {{ saving ? '保存中…' : '创建' }}
      </button>
    </form>

    <p v-if="loading" class="muted">加载规则集…</p>
    <div v-else class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>规则集</th>
            <th>Slug</th>
            <th>活跃版本</th>
            <th>下一序号</th>
            <th>连接器</th>
            <th>创建时间</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="ruleset in rulesets" :key="ruleset.id" :data-test="`ruleset-row-${ruleset.id}`">
            <td>
              <RouterLink :to="`/rulesets/${ruleset.id}`">{{ ruleset.name }}</RouterLink>
            </td>
            <td><code>{{ ruleset.slug }}</code></td>
            <td>
              <StatusBadge :tone="ruleset.active_ruleset_version ? 'success' : 'neutral'">
                {{ ruleset.active_ruleset_version ?? 'draft' }}
              </StatusBadge>
            </td>
            <td>v{{ ruleset.next_seq }}</td>
            <td>{{ ruleset.connector_id ?? '—' }}</td>
            <td class="muted">{{ ruleset.created_at }}</td>
          </tr>
          <tr v-if="!rulesets.length">
            <td colspan="6" class="muted">暂无规则集，请先创建并通过 Connector 绑定搜索源。</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
