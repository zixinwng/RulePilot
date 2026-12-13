<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { messageOf, useApi } from '../../api/index.js';
import type { Connector } from '../../api/types.js';
import PageHeader from '../../components/PageHeader.vue';
import StatusBadge from '../../components/StatusBadge.vue';
import ErrorNotice from '../../components/ErrorNotice.vue';

const api = useApi();

const connectors = ref<Connector[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const showForm = ref(false);
const saving = ref(false);
const editingId = ref<string | null>(null);
const testingId = ref<string | null>(null);
const testResults = ref<Record<string, Record<string, unknown>>>({});

const form = reactive({
  name: '',
  type: 'demo' as Connector['type'],
  endpoint: '',
  index: '',
  response_path: '',
  items_path: '',
  fieldId: 'item_id',
  fieldTitle: 'title',
  fieldCategory: 'category',
  fieldBrand: 'brand',
  fieldPrice: 'price',
  fieldShop: 'shop_id',
  token: '',
  api_key: '',
});

const isDemo = computed(() => form.type === 'demo');
const isEngine = computed(() => form.type === 'elasticsearch' || form.type === 'opensearch');

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const response = (await api.action('connector.list')) as { items?: Connector[] };
    connectors.value = response.items ?? [];
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    loading.value = false;
  }
}

function resetForm(): void {
  editingId.value = null;
  form.name = '';
  form.type = 'demo';
  form.endpoint = '';
  form.index = '';
  form.response_path = '';
  form.items_path = '';
  form.fieldId = 'item_id';
  form.fieldTitle = 'title';
  form.fieldCategory = 'category';
  form.fieldBrand = 'brand';
  form.fieldPrice = 'price';
  form.fieldShop = 'shop_id';
  form.token = '';
  form.api_key = '';
}

function openCreate(): void {
  resetForm();
  showForm.value = true;
}

function openEdit(connector: Connector): void {
  editingId.value = connector.id;
  form.name = connector.name;
  form.type = connector.type;
  form.endpoint = connector.endpoint ?? '';
  const config = connector.config as {
    index?: string;
    response_path?: string;
    items_path?: string;
    fields?: Record<string, string>;
  };
  form.index = config.index ?? '';
  form.response_path = config.response_path ?? '';
  form.items_path = config.items_path ?? '';
  form.fieldId = config.fields?.item_id ?? 'item_id';
  form.fieldTitle = config.fields?.title ?? 'title';
  form.fieldCategory = config.fields?.category ?? 'category';
  form.fieldBrand = config.fields?.brand ?? 'brand';
  form.fieldPrice = config.fields?.price ?? 'price';
  form.fieldShop = config.fields?.shop_id ?? 'shop_id';
  form.token = '';
  form.api_key = '';
  showForm.value = true;
}

function buildPayload(): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  if (form.type === 'rest_json') {
    if (form.response_path.trim()) config.response_path = form.response_path.trim();
    if (form.items_path.trim()) config.items_path = form.items_path.trim();
    config.fields = {
      item_id: form.fieldId.trim() || 'item_id',
      title: form.fieldTitle.trim() || 'title',
      category: form.fieldCategory.trim() || 'category',
      brand: form.fieldBrand.trim() || 'brand',
      price: form.fieldPrice.trim() || 'price',
      shop_id: form.fieldShop.trim() || 'shop_id',
    };
  }
  if (isEngine.value) {
    if (form.index.trim()) config.index = form.index.trim();
  }
  const credentials: Record<string, unknown> = {};
  if (form.token.trim()) credentials.token = form.token.trim();
  if (form.api_key.trim()) credentials.api_key = form.api_key.trim();
  return {
    name: form.name.trim(),
    type: form.type,
    ...(isDemo.value ? {} : { endpoint: form.endpoint.trim() }),
    config,
    ...(Object.keys(credentials).length ? { credentials } : {}),
  };
}

async function save(): Promise<void> {
  saving.value = true;
  error.value = null;
  try {
    if (editingId.value) {
      await api.action('connector.update', { id: editingId.value, ...buildPayload() });
      notice.value = `已更新连接器 ${form.name}`;
    } else {
      await api.action('connector.create', buildPayload());
      notice.value = `已创建连接器 ${form.name}`;
    }
    showForm.value = false;
    resetForm();
    await load();
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    saving.value = false;
  }
}

async function test(connector: Connector): Promise<void> {
  testingId.value = connector.id;
  error.value = null;
  try {
    const result = (await api.action('connector.test', {
      id: connector.id,
      query: 'iphone',
    })) as Record<string, unknown>;
    testResults.value = { ...testResults.value, [connector.id]: result };
  } catch (caught) {
    error.value = messageOf(caught);
  } finally {
    testingId.value = null;
  }
}

async function remove(connector: Connector): Promise<void> {
  if (!window.confirm(`删除连接器 ${connector.name}？`)) return;
  try {
    await api.action('connector.delete', { id: connector.id });
    notice.value = `已删除连接器 ${connector.name}`;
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
      eyebrow="Connectors"
      title="搜索引擎连接器"
      subtitle="REST JSON 字段映射、Elasticsearch / OpenSearch 查询模板与内置 Demo 目录统一抽象。"
    >
      <button type="button" class="primary" data-test="connector-new" @click="openCreate">新建连接器</button>
    </PageHeader>

    <ErrorNotice v-if="error" :message="error" @retry="load" />
    <p v-if="notice" class="notice">{{ notice }}</p>

    <form v-if="showForm" class="panel connector-form" @submit.prevent="save">
      <div class="grid-3">
        <label class="field">
          <span>名称</span>
          <input v-model="form.name" data-test="connector-name" required />
        </label>
        <label class="field">
          <span>类型</span>
          <select v-model="form.type" data-test="connector-type">
            <option value="demo">demo（免凭据）</option>
            <option value="rest_json">rest_json</option>
            <option value="elasticsearch">elasticsearch</option>
            <option value="opensearch">opensearch</option>
          </select>
        </label>
        <label v-if="!isDemo" class="field">
          <span>Endpoint</span>
          <input v-model="form.endpoint" data-test="connector-endpoint" placeholder="https://search.example/api" />
        </label>
      </div>

      <template v-if="isDemo">
        <p class="hint">Demo 连接器使用内置确定性商品目录，无需 Endpoint 或凭据。</p>
      </template>

      <template v-if="form.type === 'rest_json'">
        <h3>REST JSON 字段映射（可视化）</h3>
        <div class="grid-3">
          <label class="field"><span>response_path</span><input v-model="form.response_path" placeholder="data" /></label>
          <label class="field"><span>items_path</span><input v-model="form.items_path" data-test="rest-items-path" placeholder="items" /></label>
          <label class="field"><span>item_id 字段</span><input v-model="form.fieldId" data-test="rest-field-item_id" /></label>
          <label class="field"><span>title 字段</span><input v-model="form.fieldTitle" data-test="rest-field-title" /></label>
          <label class="field"><span>category 字段</span><input v-model="form.fieldCategory" /></label>
          <label class="field"><span>brand 字段</span><input v-model="form.fieldBrand" /></label>
          <label class="field"><span>price 字段</span><input v-model="form.fieldPrice" /></label>
          <label class="field"><span>shop_id 字段</span><input v-model="form.fieldShop" /></label>
        </div>
      </template>

      <label v-if="isEngine" class="field">
        <span>索引</span>
        <input v-model="form.index" placeholder="products" />
      </label>

      <div v-if="!isDemo" class="grid-2">
        <label class="field">
          <span>Bearer Token（留空保持原值）</span>
          <input v-model="form.token" type="password" autocomplete="off" />
        </label>
        <label class="field">
          <span>API Key（留空保持原值）</span>
          <input v-model="form.api_key" type="password" autocomplete="off" />
        </label>
      </div>

      <footer class="card-footer">
        <button type="button" class="secondary" @click="showForm = false">取消</button>
        <button type="submit" class="primary" :disabled="saving" data-test="connector-save">
          {{ saving ? '保存中…' : editingId ? '保存修改' : '创建连接器' }}
        </button>
      </footer>
    </form>

    <p v-if="loading" class="muted">加载连接器…</p>
    <div v-else class="connector-grid">
      <article
        v-for="connector in connectors"
        :key="connector.id"
        class="panel connector-card"
        :data-test="`connector-row-${connector.id}`"
      >
        <header class="panel-head">
          <div>
            <h2>{{ connector.name }}</h2>
            <p class="muted">{{ connector.type }} · {{ connector.endpoint ?? '内置目录' }}</p>
          </div>
          <StatusBadge :tone="connector.status === 'connected' ? 'success' : 'neutral'">
            {{ connector.status }}
          </StatusBadge>
        </header>
        <p class="credential-line">
          凭据：
          <span :data-test="`has-credentials-${connector.id}`">
            {{ connector.has_credentials ? '已配置（已加密脱敏）' : '未配置' }}
          </span>
        </p>
        <div
          v-if="connector.type === 'rest_json'"
          class="mapping-preview"
          :data-test="`rest-mapping-${connector.id}`"
        >
          <p class="muted">REST 映射</p>
          <code>{{ JSON.stringify(connector.config ?? {}, null, 0) }}</code>
        </div>
        <div
          v-if="testResults[connector.id]"
          class="notice"
          :data-test="`connector-test-result-${connector.id}`"
        >
          测试成功：{{ testResults[connector.id]?.took_ms }}ms ·
          {{ testResults[connector.id]?.item_count }} 条 ·
          {{ JSON.stringify(testResults[connector.id]?.sample) }}
        </div>
        <footer class="card-footer">
          <button
            type="button"
            class="secondary"
            :disabled="testingId === connector.id"
            :data-test="`connector-test-${connector.id}`"
            @click="test(connector)"
          >
            测试连接
          </button>
          <button type="button" class="secondary" @click="openEdit(connector)">编辑</button>
          <button type="button" class="mini danger" @click="remove(connector)">删除</button>
        </footer>
      </article>
      <p v-if="!connectors.length" class="muted">暂无连接器，请先创建 Demo 或 REST JSON 连接器。</p>
    </div>
  </div>
</template>
