<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import PageHeader from '../components/PageHeader.vue';

const { t } = useI18n();
</script>

<template>
  <div class="qj-page rp-page-narrow">
    <PageHeader
      :eyebrow="t('forbidden.code')"
      :title="t('forbidden.title')"
      :subtitle="t('forbidden.description')"
    >
      <RouterLink class="rp-button rp-button--secondary" to="/workbench" data-test="forbidden-back">
        {{ t('forbidden.back') }}
      </RouterLink>
    </PageHeader>
  </div>
</template>
