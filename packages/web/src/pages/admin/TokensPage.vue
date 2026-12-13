<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { messageOf, useApi } from '../../api/index.js';
import type { ApiToken } from '../../api/types.js';
import { useSessionStore } from '../../stores/session.js';
import PageHeader from '../../components/PageHeader.vue';
import StatusBadge from '../../components/StatusBadge.vue';
import ErrorNotice from '../../components/ErrorNotice.vue';
import ConfirmDialog from '../../components/ConfirmDialog.vue';

const api = useApi();
const session = useSessionStore();

const scopes = ['delivery:read', 'rules:write', 'mcp:agent'];
const tokens = ref<ApiToken[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const name = ref('');
const selectedScopes = ref<string[]>([]);
const creating = ref(false);
const plaintext = ref<string | null>(null);
const revokeTarget = ref<ApiToken | null>(null);

const canAdmin = computed(() => session.can('admin'));

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const response = (await api.action('token.list')) as { items?: ApiToken[] };
    tokens.value = response.items ?? [];
  } catch (caught) {
    if (codeOfForbidden(caught)) {
      tokens.value = [];
    } else {
      error.value = messageOf(caught);
    }
  } finally {
    loading.value = false;
  }
}

function codeOfForbidden(caught: unknown): boolean {
  return (
    typeof caught === 'object' &&
    caught !== null &&
    'code' in caught &&
    ((caught as { code?: unknown }).code === 'forbidden' ||
      (caught as { code?: unknown }).code === 'forbidden_scope')
  );
}

async function create(): Promise<void> {
  creating.value = true;
  error.value = null;
  plaintext.value = null;
  try {
    const response = (await api.action('token.create', {
      name: name.value.trim(),
      scopes: selectedScopes.value,
    })) as { token?: string; item?: ApiToken };
    plaintext.value = response.token ?? null;
    notice.value = 'Token 已创建，明文仅显示一次，请立即复制保存。';
    name.value = '';
    selectedScopes.value = [];
    await load();
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    creating.value = false;
  }
}

async function revoke(): Promise<void> {
  const target = revokeTarget.value;
  if (!target) return;
  try {
    await api.action('token.revoke', { id: target.id });
    notice.value = `已撤销 Token ${target.name}`;
    revokeTarget.value = null;
    await load();
  } catch (caught) {
    error.value = messageOf(caught);
  }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <PageHeader
      eyebrow="API tokens"
      title="API Token 管理"
      subtitle="Scoped Token 只存哈希、明文仅创建时显示一次；用于 Delivery、CLI 与 Agent MCP。"
    >
      <StatusBadge :tone="canAdmin ? 'info' : 'warning'">
        {{ canAdmin ? 'tenant_admin' : '只读' }}
      </StatusBadge>
    </PageHeader>

    <p v-if="!canAdmin" class="hint readonly" data-test="tokens-readonly">
      只读：仅 tenant_admin 可创建、查看与撤销 API Token。
    </p>
    <ErrorNotice v-if="error" :message="error" @retry="load" />
    <p v-if="notice" class="notice">{{ notice }}</p>
    <p v-if="plaintext" class="token-plaintext" data-test="token-plaintext">
      一次性明文：<code>{{ plaintext }}</code>
    </p>

    <section class="panel">
      <h2>创建 Token</h2>
      <div class="grid-2">
        <label class="field">
          <span>名称</span>
          <input v-model="name" data-test="token-name" placeholder="Gateway delivery" />
        </label>
        <div class="field">
          <span>Scopes</span>
          <label v-for="scope in scopes" :key="scope" class="checkbox-line">
            <input v-model="selectedScopes" type="checkbox" :value="scope" :data-test="`scope-${scope}`" />
            <code>{{ scope }}</code>
          </label>
        </div>
      </div>
      <button
        type="button"
        class="primary"
        :disabled="!canAdmin || creating || !name.trim() || !selectedScopes.length"
        data-test="token-create"
        @click="create"
      >
        {{ creating ? '创建中…' : '创建 Token' }}
      </button>
    </section>

    <p v-if="loading" class="muted">加载 Token…</p>
    <div v-else class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>名称</th>
            <th>Scopes</th>
            <th>最近使用</th>
            <th>状态</th>
            <th>创建时间</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="token in tokens" :key="token.id" :data-test="`token-row-${token.id}`">
            <td>{{ token.name }}</td>
            <td>
              <StatusBadge v-for="scope in token.scopes" :key="scope" tone="neutral">{{ scope }}</StatusBadge>
            </td>
            <td class="muted">{{ token.last_used_at ?? '—' }}</td>
            <td>
              <StatusBadge :tone="token.revoked_at ? 'danger' : 'success'">
                {{ token.revoked_at ? '已撤销' : '生效中' }}
              </StatusBadge>
            </td>
            <td class="muted">{{ token.created_at }}</td>
            <td>
              <button
                v-if="!token.revoked_at"
                type="button"
                class="mini danger"
                :disabled="!canAdmin"
                :data-test="`revoke-${token.id}`"
                @click="revokeTarget = token"
              >
                撤销
              </button>
            </td>
          </tr>
          <tr v-if="!tokens.length">
            <td colspan="6" class="muted">暂无 Token。</td>
          </tr>
        </tbody>
      </table>
    </div>

    <ConfirmDialog
      :open="Boolean(revokeTarget)"
      title="撤销 API Token"
      test-id="revoke-dialog"
      :with-reason="false"
      confirm-test="revoke-confirm"
      confirm-text="确认撤销"
      tone="danger"
      @cancel="revokeTarget = null"
      @confirm="revoke"
    >
      撤销后 <code>{{ revokeTarget?.name }}</code> 的后续请求将返回 401，且不可恢复。
    </ConfirmDialog>
  </div>
</template>
