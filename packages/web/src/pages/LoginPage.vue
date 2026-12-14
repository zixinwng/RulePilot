<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useSessionStore } from '../stores/session.js';
import { useErrorCopy } from '../composables/error-copy.js';
import { useDemoStatus } from '../composables/demo.js';
import BrandLockup from '../components/BrandLockup.vue';
import AppButton from '../components/AppButton.vue';
import ErrorState from '../components/ErrorState.vue';

const session = useSessionStore();
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const { errorText, errorCode } = useErrorCopy();
const demo = useDemoStatus();

const mode = ref<'login' | 'setup'>('login');
const form = reactive({
  tenant_slug: '',
  email: '',
  password: '',
  tenant_name: '',
  display_name: '',
});
const submitting = ref(false);
const error = ref<unknown>(null);

async function submit(): Promise<void> {
  error.value = null;
  submitting.value = true;
  try {
    if (mode.value === 'login') {
      await session.login({
        tenant_slug: form.tenant_slug,
        email: form.email,
        password: form.password,
      });
    } else {
      await session.setup({
        tenant_slug: form.tenant_slug,
        tenant_name: form.tenant_name || form.tenant_slug,
        email: form.email,
        password: form.password,
        display_name: form.display_name || undefined,
      });
    }
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/workbench';
    await router.push(redirect);
  } catch (caught) {
    error.value = caught;
  } finally {
    submitting.value = false;
  }
}

void demo.load();
</script>

<template>
  <div class="rp-auth">
    <section class="rp-auth__card">
      <BrandLockup />
      <h1 class="rp-page-header__title">
        {{ mode === 'login' ? t('login.title') : t('login.setupTitle') }}
      </h1>
      <p class="rp-hint">{{ t('login.description') }}</p>

      <form class="rp-stack" @submit.prevent="submit">
        <label class="rp-field">
          <span class="rp-field__label">{{ t('login.tenant') }}</span>
          <input
            v-model="form.tenant_slug"
            class="rp-input"
            data-test="login-tenant"
            required
            autocomplete="organization"
            :placeholder="t('login.tenantPlaceholder')"
          />
        </label>
        <label v-if="mode === 'setup'" class="rp-field">
          <span class="rp-field__label">{{ t('login.tenantName') }}</span>
          <input v-model="form.tenant_name" class="rp-input" data-test="login-tenant-name" />
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('login.email') }}</span>
          <input
            v-model="form.email"
            class="rp-input"
            type="email"
            data-test="login-email"
            required
            autocomplete="email"
          />
        </label>
        <label class="rp-field">
          <span class="rp-field__label">{{ t('login.password') }}</span>
          <input
            v-model="form.password"
            class="rp-input"
            type="password"
            data-test="login-password"
            required
            minlength="8"
            autocomplete="current-password"
          />
        </label>
        <label v-if="mode === 'setup'" class="rp-field">
          <span class="rp-field__label">{{ t('login.displayName') }}</span>
          <input v-model="form.display_name" class="rp-input" data-test="login-display-name" />
        </label>
        <ErrorState
          v-if="error"
          :message="errorText(error)"
          :code="errorCode(error)"
          test-id="login-error"
          :retry-label="t('login.submit')"
          @retry="submit"
        />
        <AppButton type="submit" variant="primary" block :loading="submitting" test-id="login-submit">
          {{ submitting ? t('login.processing') : mode === 'login' ? t('login.submit') : t('login.setupSubmit') }}
        </AppButton>
      </form>

      <div class="rp-inline">
        <AppButton
          variant="ghost"
          test-id="login-mode-toggle"
          @click="mode = mode === 'login' ? 'setup' : 'login'"
        >
          {{ mode === 'login' ? t('login.toggleToSetup') : t('login.toggleToLogin') }}
        </AppButton>
        <RouterLink class="rp-button rp-button--ghost" to="/" data-test="login-back-landing">
          {{ t('login.backToLanding') }}
        </RouterLink>
      </div>
    </section>
  </div>
</template>
