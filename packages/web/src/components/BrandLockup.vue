<script setup lang="ts">
import { useI18n } from 'vue-i18n';

const { t } = useI18n();
</script>

<template>
  <span class="rp-brand" data-test="brand-lockup">
    <span class="rp-brand__mark" aria-hidden="true">{{ t('app.brandMark') }}</span>
    <span class="rp-brand__text">
      <span class="rp-brand__name">{{ t('app.name') }}</span>
      <span class="rp-brand__tag">{{ t('app.taglineShort') }}</span>
    </span>
  </span>
</template>
