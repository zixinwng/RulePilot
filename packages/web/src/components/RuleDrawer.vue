<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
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

const { t } = useI18n();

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
        ? {
            min_results: Number(fallbackMin.value),
            strategy: 'inject_items',
            item_ids: fallbackItemIds.value,
          }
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
    formError.value = t('drawer.synonymError');
    return;
  }
  if (
    type.value === 'fallback' &&
    fallbackStrategy.value === 'inject_items' &&
    fallbackItemIds.value.length === 0
  ) {
    formError.value = t('drawer.fallbackError');
    return;
  }
  if (type.value === 'pin' && !pinItemId.value) {
    formError.value = t('drawer.pinError');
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
  <aside class="rp-panel rp-stack">
    <header class="rp-panel__head">
      <h2 class="rp-panel__title">{{ t('drawer.title') }}</h2>
      <StatusBadge tone="neutral">{{ t('drawer.count', { count: props.rules.length }) }}</StatusBadge>
    </header>
    <ul class="rp-stack" style="list-style: none; margin: 0; padding: 0">
      <li v-for="rule in props.rules" :key="rule.id" :data-test="`matched-rule-${rule.id}`">
        <div class="rp-inline">
          <StatusBadge :tone="rule.enabled ? 'success' : 'neutral'">
            {{ t(`enums.ruleType.${rule.type}`) }}
          </StatusBadge>
          <span class="rp-subtle">
            {{ t(`enums.matchMode.${rule.match.mode}`) }}
          </span>
          <span class="rp-subtle">{{ t('drawer.priorityShort', { value: rule.priority }) }}</span>
          <label class="rp-checkbox">
            <input
              type="checkbox"
              :checked="rule.enabled"
              :disabled="!props.canEdit"
              :data-test="`rule-toggle-${rule.id}`"
              @change="emit('toggle', rule)"
            />
            {{ t('drawer.toggle') }}
          </label>
        </div>
        <p class="rp-text-sm">{{ rule.match.pattern || t('drawer.anyQuery') }}</p>
        <p v-if="rule.expires_at" class="rp-subtle rp-text-xs">
          {{ t('drawer.expiresAt', { value: rule.expires_at }) }}
        </p>
        <p v-if="rule.source_cluster_id" class="rp-subtle rp-text-xs">
          {{ t('drawer.sourceCluster', { value: rule.source_cluster_id }) }}
        </p>
      </li>
      <li v-if="!props.rules.length" class="rp-muted rp-text-sm">{{ t('drawer.matchedEmpty') }}</li>
    </ul>

    <section class="rp-stack">
      <h3 class="rp-panel__title">{{ t('drawer.authoringTitle') }}</h3>
      <div class="rp-grid rp-grid--2">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.type') }}</span>
          <select v-model="type" class="rp-select" data-test="rule-type">
            <option value="synonym">{{ t('enums.ruleType.synonym') }}</option>
            <option value="rewrite">{{ t('enums.ruleType.rewrite') }}</option>
            <option value="fallback">{{ t('enums.ruleType.fallback') }}</option>
            <option value="boost">{{ t('enums.ruleType.boost') }}</option>
            <option value="bury">{{ t('enums.ruleType.bury') }}</option>
            <option value="pin">{{ t('enums.ruleType.pin') }}</option>
            <option value="block">{{ t('enums.ruleType.block') }}</option>
          </select>
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.matchMode') }}</span>
          <select v-model="matchMode" class="rp-select" data-test="rule-match-mode">
            <option value="exact">{{ t('enums.matchMode.exact') }}</option>
            <option value="contains">{{ t('enums.matchMode.contains') }}</option>
            <option value="any">{{ t('enums.matchMode.any') }}</option>
            <option value="regex">{{ t('enums.matchMode.regex') }}</option>
          </select>
        </label>
      </div>
      <label v-if="matchMode !== 'any'" class="rp-field">
        <span class="rp-field__label">{{ t('drawer.matchPattern') }}</span>
        <input
          v-model="pattern"
          class="rp-input"
          data-test="rule-pattern"
          :placeholder="props.query || t('drawer.queryPlaceholder')"
        />
      </label>

      <template v-if="type === 'synonym'">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.synonymDirection') }}</span>
          <select v-model="synonymDirection" class="rp-select">
            <option value="one_way">{{ t('drawer.oneWay') }}</option>
            <option value="two_way">{{ t('drawer.twoWay') }}</option>
          </select>
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.synonymTerms') }}</span>
          <input
            v-model="synonymTerms"
            class="rp-input"
            data-test="rule-synonym-terms"
            :placeholder="t('drawer.synonymTermsPlaceholder')"
          />
        </label>
      </template>

      <label v-if="type === 'rewrite'" class="rp-field">
        <span class="rp-field__label">{{ t('drawer.rewriteTarget') }}</span>
        <input
          v-model="rewriteTarget"
          class="rp-input"
          data-test="rule-rewrite-target"
          :placeholder="t('drawer.synonymTermsPlaceholder')"
        />
      </label>

      <template v-if="type === 'fallback'">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.fallbackStrategy') }}</span>
          <select v-model="fallbackStrategy" class="rp-select">
            <option value="inject_items">{{ t('drawer.injectItems') }}</option>
            <option value="fallback_query">{{ t('drawer.fallbackQuery') }}</option>
          </select>
        </label>
        <label v-if="fallbackStrategy === 'fallback_query'" class="rp-field">
          <span class="rp-field__label">{{ t('drawer.fallbackQueryLabel') }}</span>
          <input
            v-model="fallbackQuery"
            class="rp-input"
            :placeholder="t('drawer.fallbackQueryPlaceholder')"
          />
        </label>
        <div v-if="fallbackStrategy === 'inject_items'" class="rp-field">
          <span class="rp-field__label">{{ t('drawer.fallbackItems') }}</span>
          <div class="rp-inline">
            <span v-for="(id, index) in fallbackItemIds" :key="id" class="rp-inline">
              <code>{{ id }}</code>
              <button
                type="button"
                class="rp-button rp-button--ghost rp-button--sm"
                :disabled="index === 0"
                :aria-label="t('drawer.moveUp')"
                @click="moveItem(index, -1)"
              >
                ↑
              </button>
              <button
                type="button"
                class="rp-button rp-button--ghost rp-button--sm"
                :disabled="index === fallbackItemIds.length - 1"
                :aria-label="t('drawer.moveDown')"
                @click="moveItem(index, 1)"
              >
                ↓
              </button>
              <button
                type="button"
                class="rp-button rp-button--ghost rp-button--sm"
                @click="fallbackItemIds.splice(index, 1)"
              >
                {{ t('drawer.remove') }}
              </button>
            </span>
            <button
              type="button"
              class="rp-button rp-button--secondary rp-button--sm"
              data-test="rule-pick-items"
              @click="pickerMode = 'fallback'"
            >
              {{ t('drawer.selectItems') }}
            </button>
          </div>
        </div>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.minResults') }}</span>
          <input v-model.number="fallbackMin" class="rp-input" type="number" min="1" max="100" />
        </label>
      </template>

      <template v-if="type === 'boost' || type === 'bury'">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.scope') }}</span>
          <select v-model="adjustmentScope" class="rp-select">
            <option value="categories">{{ t('drawer.scopeCategories') }}</option>
            <option value="brands">{{ t('drawer.scopeBrands') }}</option>
            <option value="items">{{ t('drawer.scopeItems') }}</option>
          </select>
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.values') }}</span>
          <input
            v-model="adjustmentValues"
            class="rp-input"
            data-test="rule-adjust-values"
            :placeholder="t('drawer.valuesPlaceholder')"
          />
        </label>
        <div class="rp-grid rp-grid--2">
          <label class="rp-field">
            <span class="rp-field__label">{{ t('drawer.adjustMode') }}</span>
            <select v-model="adjustmentMode" class="rp-select" data-test="rule-adjust-mode">
              <option v-if="type === 'boost'" value="multiply">
                {{ t('enums.boostMode.multiply') }}
              </option>
              <option v-if="type === 'boost'" value="add">{{ t('enums.boostMode.add') }}</option>
              <option v-if="type === 'bury'" value="multiply">
                {{ t('enums.buryMode.multiply') }}
              </option>
              <option v-if="type === 'bury'" value="demote_to_bottom">
                {{ t('enums.buryMode.demote_to_bottom') }}
              </option>
            </select>
          </label>
          <label v-if="adjustmentMode !== 'demote_to_bottom'" class="rp-field">
            <span class="rp-field__label">{{ t('drawer.weight') }}</span>
            <input
              v-model.number="adjustmentWeight"
              class="rp-input"
              type="number"
              step="0.1"
              min="0.01"
              max="10"
            />
          </label>
        </div>
      </template>

      <template v-if="type === 'pin'">
        <div class="rp-field">
          <span class="rp-field__label">{{ t('drawer.pinItem') }}</span>
          <div class="rp-inline">
            <code v-if="pinItemId" data-test="rule-pin-item">{{ pinItemId }}</code>
            <button
              type="button"
              class="rp-button rp-button--secondary rp-button--sm"
              data-test="rule-pick-pin"
              @click="pickerMode = 'pin'"
            >
              {{ t('drawer.selectItems') }}
            </button>
          </div>
        </div>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.position') }}</span>
          <input v-model.number="pinPosition" class="rp-input" type="number" min="1" max="1000" />
          <span class="rp-field__hint">{{ t('drawer.positionHint') }}</span>
        </label>
      </template>

      <template v-if="type === 'block'">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.blockScope') }}</span>
          <select v-model="blockScope" class="rp-select">
            <option value="items">{{ t('drawer.scopeItems') }}</option>
            <option value="categories">{{ t('drawer.scopeCategories') }}</option>
            <option value="brands">{{ t('drawer.scopeBrands') }}</option>
            <option value="shops">{{ t('drawer.scopeShops') }}</option>
          </select>
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.blockValues') }}</span>
          <input
            v-model="blockValues"
            class="rp-input"
            :placeholder="t('drawer.blockValuesPlaceholder')"
          />
        </label>
      </template>

      <div class="rp-grid rp-grid--2">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('rulesets.detail.columns.priority') }}</span>
          <input v-model.number="priority" class="rp-input" type="number" />
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('drawer.expiresAtLabel') }}</span>
          <input v-model="expiresAt" class="rp-input" type="datetime-local" />
        </label>
      </div>

      <ItemPicker
        v-if="pickerMode"
        :connector-id="props.connectorId"
        :multiple="pickerMode === 'fallback'"
        @select="onPick"
      />
      <p v-if="formError" class="rp-error-text">{{ formError }}</p>
      <button
        type="button"
        class="rp-button rp-button--secondary rp-button--block"
        :disabled="!props.canEdit"
        data-test="rule-create"
        @click="submit"
      >
        {{ t('drawer.createRule') }}
      </button>
    </section>
  </aside>
</template>
