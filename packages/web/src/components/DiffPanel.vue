<script setup lang="ts">
import { computed } from 'vue';
import type { PreviewResult } from '../api/types.js';

const props = defineProps<{ preview: PreviewResult }>();

const blocking = computed(() => props.preview.conflicts?.blocking ?? []);
const warnings = computed(() => props.preview.conflicts?.warnings ?? []);
</script>

<template>
  <section class="panel diff-panel">
    <header class="panel-head">
      <h2>Before vs After</h2>
      <span class="badge badge-info" data-test="diff-simulated-mode">
        simulated_mode: {{ props.preview.simulated_mode }}
      </span>
    </header>

    <div class="conflict-strip">
      <span v-if="blocking.length" class="badge badge-danger" data-test="conflict-blocking">
        Blocking · {{ blocking.length }}
      </span>
      <span v-if="warnings.length" class="badge badge-warning" data-test="conflict-warning">
        Warning · {{ warnings.length }}
      </span>
      <span v-if="!blocking.length && !warnings.length" class="badge badge-success" data-test="conflict-ok">
        无冲突
      </span>
    </div>

    <p v-if="props.preview.policy_blocked" class="policy-blocked" data-test="policy-blocked">
      全局黑名单命中 Query：已直接返回空结果，未请求上游引擎。
    </p>

    <div class="diff-columns">
      <div>
        <h3>新上榜</h3>
        <ul class="diff-list">
          <li
            v-for="entry in props.preview.diff.added"
            :key="`added-${entry.item_id}`"
            :data-test="`diff-added-${entry.item_id}`"
          >
            <span>{{ entry.title }}</span>
            <span class="badge badge-success">after #{{ entry.after_rank }}</span>
          </li>
          <li v-if="!props.preview.diff.added.length" class="muted">无</li>
        </ul>
      </div>
      <div>
        <h3>上升</h3>
        <ul class="diff-list">
          <li
            v-for="entry in props.preview.diff.promoted"
            :key="`promoted-${entry.item_id}`"
            :data-test="`diff-promoted-${entry.item_id}`"
          >
            <span>{{ entry.title }}</span>
            <span class="badge badge-success">#{{ entry.before_rank }} → #{{ entry.after_rank }}</span>
          </li>
          <li v-if="!props.preview.diff.promoted.length" class="muted">无</li>
        </ul>
      </div>
      <div>
        <h3>下降</h3>
        <ul class="diff-list">
          <li
            v-for="entry in props.preview.diff.demoted"
            :key="`demoted-${entry.item_id}`"
            :data-test="`diff-demoted-${entry.item_id}`"
          >
            <span>{{ entry.title }}</span>
            <span class="badge badge-warning">#{{ entry.before_rank }} → #{{ entry.after_rank }}</span>
          </li>
          <li v-if="!props.preview.diff.demoted.length" class="muted">无</li>
        </ul>
      </div>
      <div>
        <h3>被屏蔽 / 移除</h3>
        <ul class="diff-list">
          <li
            v-for="entry in props.preview.diff.blocked"
            :key="`blocked-${entry.item_id}`"
            :data-test="`diff-blocked-${entry.item_id}`"
          >
            <span>{{ entry.title }}</span>
            <span class="badge badge-danger">被屏蔽</span>
          </li>
          <li
            v-for="entry in props.preview.diff.removed"
            :key="`removed-${entry.item_id}`"
            :data-test="`diff-removed-${entry.item_id}`"
          >
            <span>{{ entry.title }}</span>
            <span class="badge badge-neutral">移除</span>
          </li>
          <li
            v-if="!props.preview.diff.blocked.length && !props.preview.diff.removed.length"
            class="muted"
          >
            无
          </li>
        </ul>
      </div>
    </div>

    <div class="conflict-detail">
      <h3>冲突详情</h3>
      <ul>
        <li v-for="entry in [...blocking, ...warnings]" :key="`${entry.severity}-${entry.code}`">
          <span class="badge" :class="entry.severity === 'blocking' ? 'badge-danger' : 'badge-warning'">
            {{ entry.severity }}
          </span>
          <code>{{ entry.code }}</code>
          <span class="muted">{{ entry.rule_ids.join(', ') }}</span>
        </li>
        <li v-if="!blocking.length && !warnings.length" class="muted">无冲突</li>
      </ul>
      <p v-if="blocking.length" class="hint">存在 Blocking 冲突时无法发布，请先调整规则。</p>
    </div>
  </section>
</template>
