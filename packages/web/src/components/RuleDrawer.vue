<script setup lang="ts">
import { ref } from 'vue';
import type { Rule, SearchItem } from '../api/types.js';
import ItemPicker from './ItemPicker.vue';
import StatusBadge from './StatusBadge.vue';

const props = withDefaults(
  defineProps<{
    rules: Rule[];
    query: string;
    connectorId: string;
    canEdit?: boolean;
  }>(),
  { canEdit: true },
);

const emit = defineEmits<{
  create: [input: Record<string, unknown>];
  toggle: [rule: Rule];
}>();

const type = ref('synonym');
const matchMode = ref('exact');
const pattern = ref(props.query);
const priority = ref(10);
const expiresAt = ref('');

const synonymDirection = ref<'one_way' | 'two_way'>('one_way');
const synonymTerms = ref('');
const rewriteTarget = ref('');
const fallbackStrategy = ref<'inject_items' | 'fallback_query'>('inject_items');
const fallbackQuery = ref('');
const fallbackMin = ref(1);
const fallbackItemIds = ref<string[]>([]);
const adjustmentScope = ref<'items' | 'categories' | 'brands'>('categories');
const adjustmentValues = ref('');
const adjustmentMode = ref<'multiply' | 'add' | 'demote_to_bottom'>('multiply');
const adjustmentWeight = ref(2);
const pinItemId = ref('');
const pinPosition = ref(1);
const blockScope = ref<'items' | 'categories' | 'brands' | 'shops'>('items');
const blockValues = ref('');
const pickerMode = ref<'fallback' | 'pin' | null>(null);
const formError = ref<string | null>(null);

function split(value: string): string[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function buildPayload(): Record<string, unknown> {
  switch (type.value) {
    case 'rewrite':
      return { target_query: rewriteTarget.value.trim() };
    case 'synonym':
      return { direction: synonymDirection.value, terms: split(synonymTerms.value) };
    case 'fallback':
      return fallbackStrategy.value === 'inject_items'
        ? { min_results: Number(fallbackMin.value), strategy: 'inject_items', item_ids: fallbackItemIds.value }
        : {
            min_results: Number(fallbackMin.value),
            strategy: 'fallback_query',
            fallback_query: fallbackQuery.value.trim(),
          };
    case 'boost':
      return {
        scope: adjustmentScope.value,
        values: split(adjustmentValues.value),
        mode: adjustmentMode.value === 'add' ? 'add' : 'multiply',
        weight: Number(adjustmentWeight.value),
      };
    case 'bury':
      return {
        scope: adjustmentScope.value,
        values: split(adjustmentValues.value),
        mode: adjustmentMode.value === 'demote_to_bottom' ? 'demote_to_bottom' : 'multiply',
        ...(adjustmentMode.value === 'demote_to_bottom'
          ? {}
          : { weight: Number(adjustmentWeight.value) }),
      };
    case 'pin':
      return { pins: [{ item_id: pinItemId.value, position: Number(pinPosition.value) }] };
    case 'block':
      return { scope: blockScope.value, values: split(blockValues.value) };
    default:
      return {};
  }
}

function submit(): void {
  formError.value = null;
  const payload = buildPayload();
  const matchPattern = matchMode.value === 'any' ? '' : pattern.value.trim() || props.query;
  if (type.value === 'synonym' && (payload.terms as string[]).length < 2) {
    formError.value = 'synonym 需要至少两个词';
    return;
  }
  if (type.value === 'fallback' && fallbackStrategy.value === 'inject_items' && fallbackItemIds.value.length === 0) {
    formError.value = '请通过商品选择器添加兜底商品';
    return;
  }
  if (type.value === 'pin' && !pinItemId.value) {
    formError.value = '请通过商品选择器选择置顶商品';
    return;
  }
  emit('create', {
    type: type.value,
    match: { mode: matchMode.value, pattern: matchPattern },
    priority: Number(priority.value),
    payload,
    expires_at: expiresAt.value ? new Date(expiresAt.value).toISOString() : null,
    enabled: true,
  });
}

function onPick(item: SearchItem): void {
  if (pickerMode.value === 'fallback') {
    if (!fallbackItemIds.value.includes(item.item_id)) fallbackItemIds.value.push(item.item_id);
  } else if (pickerMode.value === 'pin') {
    pinItemId.value = item.item_id;
  }
}

function moveItem(index: number, direction: -1 | 1): void {
  const next = index + direction;
  const value = fallbackItemIds.value[index];
  const target = fallbackItemIds.value[next];
  if (value === undefined || target === undefined) return;
  fallbackItemIds.value[index] = target;
  fallbackItemIds.value[next] = value;
}
</script>

<template>
  <aside class="panel rule-drawer">
    <header class="panel-head">
      <h2>命中规则</h2>
      <span class="badge badge-neutral">{{ props.rules.length }} 条</span>
    </header>
    <ul class="rule-list">
      <li v-for="rule in props.rules" :key="rule.id" :data-test="`matched-rule-${rule.id}`">
        <div class="rule-line">
          <StatusBadge :tone="rule.enabled ? 'success' : 'neutral'">{{ rule.type }}</StatusBadge>
          <code>{{ rule.match.mode }}</code>
          <span class="muted">P{{ rule.priority }}</span>
          <label class="switch">
            <input
              type="checkbox"
              :checked="rule.enabled"
              :disabled="!props.canEdit"
              :data-test="`rule-toggle-${rule.id}`"
              @change="emit('toggle', rule)"
            />
            启用
          </label>
        </div>
        <p class="rule-pattern">{{ rule.match.pattern || 'any' }}</p>
        <p v-if="rule.expires_at" class="muted">过期：{{ rule.expires_at }}</p>
        <p v-if="rule.source_cluster_id" class="muted">来源簇 {{ rule.source_cluster_id }}</p>
      </li>
      <li v-if="!props.rules.length" class="muted">当前查询暂无命中规则。</li>
    </ul>

    <section class="rule-authoring">
      <h3>一键新增规则</h3>
      <div class="grid-2">
        <label class="field">
          <span>原语类型</span>
          <select v-model="type" data-test="rule-type">
            <option value="synonym">synonym 同义词</option>
            <option value="rewrite">rewrite 改写</option>
            <option value="fallback">fallback 兜底</option>
            <option value="boost">boost 加权</option>
            <option value="bury">bury 降权</option>
            <option value="pin">pin 置顶</option>
            <option value="block">block 屏蔽</option>
          </select>
        </label>
        <label class="field">
          <span>匹配模式</span>
          <select v-model="matchMode" data-test="rule-match-mode">
            <option value="exact">exact</option>
            <option value="contains">contains</option>
            <option value="any">any</option>
            <option value="regex">regex</option>
          </select>
        </label>
      </div>
      <label v-if="matchMode !== 'any'" class="field">
        <span>匹配 Query</span>
        <input v-model="pattern" data-test="rule-pattern" :placeholder="props.query || 'iphone16pro'" />
      </label>

      <template v-if="type === 'synonym'">
        <label class="field">
          <span>扩展方向</span>
          <select v-model="synonymDirection">
            <option value="one_way">one_way</option>
            <option value="two_way">two_way</option>
          </select>
        </label>
        <label class="field">
          <span>词组（逗号分隔，至少两个）</span>
          <input v-model="synonymTerms" data-test="rule-synonym-terms" placeholder="苹果16 pro, iphone 16 pro" />
        </label>
      </template>

      <label v-if="type === 'rewrite'" class="field">
        <span>目标 Query</span>
        <input v-model="rewriteTarget" data-test="rule-rewrite-target" placeholder="苹果16 pro" />
      </label>

      <template v-if="type === 'fallback'">
        <label class="field">
          <span>兜底策略</span>
          <select v-model="fallbackStrategy">
            <option value="inject_items">inject_items</option>
            <option value="fallback_query">fallback_query</option>
          </select>
        </label>
        <label v-if="fallbackStrategy === 'fallback_query'" class="field">
          <span>兜底 Query</span>
          <input v-model="fallbackQuery" placeholder="苹果手机" />
        </label>
        <div v-if="fallbackStrategy === 'inject_items'" class="field">
          <span>兜底商品（可视化选择，杜绝手抄 ID）</span>
          <div class="picked-items">
            <span v-for="(id, index) in fallbackItemIds" :key="id" class="picked-item">
              <code>{{ id }}</code>
              <button type="button" class="mini" :disabled="index === 0" @click="moveItem(index, -1)">↑</button>
              <button
                type="button"
                class="mini"
                :disabled="index === fallbackItemIds.length - 1"
                @click="moveItem(index, 1)"
              >
                ↓
              </button>
              <button type="button" class="mini" @click="fallbackItemIds.splice(index, 1)">移除</button>
            </span>
            <button type="button" class="secondary" data-test="rule-pick-items" @click="pickerMode = 'fallback'">
              选择商品
            </button>
          </div>
        </div>
        <label class="field">
          <span>最少结果数</span>
          <input v-model.number="fallbackMin" type="number" min="1" max="100" />
        </label>
      </template>

      <template v-if="type === 'boost' || type === 'bury'">
        <label class="field">
          <span>作用维度</span>
          <select v-model="adjustmentScope">
            <option value="categories">categories 类目</option>
            <option value="brands">brands 品牌</option>
            <option value="items">items 商品</option>
          </select>
        </label>
        <label class="field">
          <span>维度值（逗号分隔）</span>
          <input v-model="adjustmentValues" data-test="rule-adjust-values" placeholder="手机, 配件" />
        </label>
        <div class="grid-2">
          <label class="field">
            <span>调整模式</span>
            <select v-model="adjustmentMode" data-test="rule-adjust-mode">
              <option v-if="type === 'boost'" value="multiply">multiply</option>
              <option v-if="type === 'boost'" value="add">add</option>
              <option v-if="type === 'bury'" value="multiply">multiply</option>
              <option v-if="type === 'bury'" value="demote_to_bottom">demote_to_bottom</option>
            </select>
          </label>
          <label v-if="adjustmentMode !== 'demote_to_bottom'" class="field">
            <span>权重</span>
            <input v-model.number="adjustmentWeight" type="number" step="0.1" min="0.01" max="10" />
          </label>
        </div>
      </template>

      <template v-if="type === 'pin'">
        <div class="field">
          <span>置顶商品</span>
          <div class="picked-items">
            <code v-if="pinItemId" data-test="rule-pin-item">{{ pinItemId }}</code>
            <button type="button" class="secondary" data-test="rule-pick-pin" @click="pickerMode = 'pin'">
              选择商品
            </button>
          </div>
        </div>
        <label class="field">
          <span>坑位（1-based）</span>
          <input v-model.number="pinPosition" type="number" min="1" max="1000" />
        </label>
      </template>

      <template v-if="type === 'block'">
        <label class="field">
          <span>屏蔽维度</span>
          <select v-model="blockScope">
            <option value="items">items</option>
            <option value="categories">categories</option>
            <option value="brands">brands</option>
            <option value="shops">shops</option>
          </select>
        </label>
        <label class="field">
          <span>维度值（逗号分隔）</span>
          <input v-model="blockValues" placeholder="sku_bad_1" />
        </label>
      </template>

      <div class="grid-2">
        <label class="field">
          <span>优先级</span>
          <input v-model.number="priority" type="number" />
        </label>
        <label class="field">
          <span>过期时间</span>
          <input v-model="expiresAt" type="datetime-local" />
        </label>
      </div>

      <ItemPicker
        v-if="pickerMode"
        :connector-id="props.connectorId"
        :multiple="pickerMode === 'fallback'"
        @select="onPick"
      />
      <p v-if="formError" class="error-text">{{ formError }}</p>
      <button type="button" class="primary" :disabled="!props.canEdit" data-test="rule-create" @click="submit">
        写入草稿规则
      </button>
    </section>
  </aside>
</template>
