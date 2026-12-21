<script setup lang="ts">
import {
  Fragment,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type VNode,
  useSlots,
} from 'vue';

defineOptions({ inheritAttrs: false });

interface SelectOption {
  value: string;
  label: string;
  disabled: boolean;
}

const props = withDefaults(
  defineProps<{
    modelValue: string;
    disabled?: boolean;
  }>(),
  { disabled: false },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  change: [value: string];
}>();

const slots = useSlots();
const rootRef = ref<HTMLElement | null>(null);
const selectRef = ref<HTMLSelectElement | null>(null);
const open = ref(false);
const activeIndex = ref(-1);

function textOf(children: unknown): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(textOf).join('');
  if (children && typeof children === 'object' && 'children' in children) {
    return textOf((children as { children: unknown }).children);
  }
  return '';
}

function slotOptions(): SelectOption[] {
  const result: SelectOption[] = [];
  const walk = (nodes: unknown): void => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const vnode = node as VNode;
      if (vnode.type === Fragment) {
        walk(vnode.children);
        continue;
      }
      if (vnode.type === 'option') {
        const rawValue = vnode.props?.value;
        const label = textOf(vnode.children).replace(/\s+/g, ' ').trim();
        const rawDisabled = vnode.props?.disabled;
        result.push({
          value: rawValue == null ? label : String(rawValue),
          label,
          disabled: rawDisabled === true || rawDisabled === '',
        });
      }
    }
  };
  walk(slots.default?.() ?? []);
  return result;
}

function firstEnabledIndex(options: SelectOption[]): number {
  const index = options.findIndex((option) => !option.disabled);
  return index === -1 ? 0 : index;
}

function lastEnabledIndex(options: SelectOption[]): number {
  for (let index = options.length - 1; index >= 0; index -= 1) {
    if (!options[index]?.disabled) return index;
  }
  return 0;
}

function selectedIndex(options: SelectOption[]): number {
  const index = options.findIndex((option) => option.value === props.modelValue && !option.disabled);
  return index === -1 ? firstEnabledIndex(options) : index;
}

function openMenu(): void {
  if (props.disabled) return;
  open.value = true;
  activeIndex.value = selectedIndex(slotOptions());
}

function closeMenu(): void {
  open.value = false;
}

function choose(option: SelectOption | undefined): void {
  if (!option || option.disabled) return;
  emit('update:modelValue', option.value);
  emit('change', option.value);
  closeMenu();
  selectRef.value?.focus();
}

function onNativeChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  emit('update:modelValue', value);
  emit('change', value);
  closeMenu();
}

function onTriggerMouseDown(): void {
  if (props.disabled) return;
  selectRef.value?.focus();
  if (open.value) closeMenu();
  else openMenu();
}

function onTriggerClick(event: MouseEvent): void {
  if (props.disabled) return;
  // Real pointer clicks already toggled on mousedown; detail===0 covers
  // keyboard activation and programmatic clicks.
  if (event.detail === 0) {
    if (open.value) closeMenu();
    else openMenu();
  }
}

function moveActive(step: number, options: SelectOption[]): void {
  if (!options.length) return;
  let next = activeIndex.value;
  for (let count = 0; count < options.length; count += 1) {
    next = (next + step + options.length) % options.length;
    if (!options[next]?.disabled) {
      activeIndex.value = next;
      return;
    }
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (props.disabled) return;
  const options = slotOptions();
  if (event.key === 'Escape') {
    if (open.value) {
      event.preventDefault();
      closeMenu();
    }
    return;
  }
  if (event.key === 'Tab') {
    closeMenu();
    return;
  }
  if (!open.value) {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault();
      openMenu();
      if (event.key === 'ArrowUp') activeIndex.value = lastEnabledIndex(options);
    }
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    moveActive(1, options);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    moveActive(-1, options);
  } else if (event.key === 'Home') {
    event.preventDefault();
    activeIndex.value = firstEnabledIndex(options);
  } else if (event.key === 'End') {
    event.preventDefault();
    activeIndex.value = lastEnabledIndex(options);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    choose(options[activeIndex.value] ?? options.find((option) => option.value === props.modelValue));
  }
}

function onDocumentPointer(event: MouseEvent): void {
  if (!open.value) return;
  if (rootRef.value && !rootRef.value.contains(event.target as Node)) closeMenu();
}

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) closeMenu();
  },
);

watch(
  () => props.modelValue,
  () => {
    if (open.value) activeIndex.value = selectedIndex(slotOptions());
  },
);

onMounted(() => document.addEventListener('mousedown', onDocumentPointer));
onBeforeUnmount(() => document.removeEventListener('mousedown', onDocumentPointer));
</script>

<template>
  <div
    ref="rootRef"
    class="rp-select-wrap"
    :class="{ 'is-open': open, 'is-disabled': props.disabled }"
  >
    <select
      ref="selectRef"
      class="rp-select"
      :value="props.modelValue"
      :disabled="props.disabled"
      :aria-expanded="open"
      aria-haspopup="listbox"
      v-bind="$attrs"
      @change="onNativeChange"
      @mousedown.prevent="onTriggerMouseDown"
      @click="onTriggerClick"
      @keydown="onKeydown"
    >
      <slot />
    </select>
    <span class="rp-select__chevron" aria-hidden="true">
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="m4 6 4 4 4-4" />
      </svg>
    </span>
    <ul v-if="open" class="rp-select__menu" role="listbox">
      <li
        v-for="(option, index) in slotOptions()"
        :key="`${option.value}-${index}`"
        class="rp-select__option"
        :class="{
          'is-selected': option.value === props.modelValue,
          'is-active': index === activeIndex,
          'is-disabled': option.disabled,
        }"
        role="option"
        :aria-selected="option.value === props.modelValue"
        :aria-disabled="option.disabled || undefined"
        @mouseenter="!option.disabled && (activeIndex = index)"
        @mousedown.prevent
        @click="choose(option)"
      >
        <span class="rp-select__option-label">{{ option.label }}</span>
        <svg
          v-if="option.value === props.modelValue"
          class="rp-select__check"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m3.5 8.5 3 3 6-7" />
        </svg>
      </li>
    </ul>
  </div>
</template>
