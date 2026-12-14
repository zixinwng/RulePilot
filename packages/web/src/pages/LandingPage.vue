<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { getApi } from '../api/index.js';
import { useErrorCopy } from '../composables/error-copy.js';
import { useDemoStatus } from '../composables/demo.js';
import { useSessionStore } from '../stores/session.js';
import { useTheme } from '../composables/theme.js';
import BrandLockup from '../components/BrandLockup.vue';
import AppButton from '../components/AppButton.vue';

const { t } = useI18n();
const router = useRouter();
const session = useSessionStore();
const { status: demoStatus, loading: demoLoading, load: loadDemo } = useDemoStatus();
const { errorText } = useErrorCopy();
const { theme, toggle } = useTheme();

const activeStep = ref(1);
const entering = ref<string | null>(null);
const entryError = ref<unknown>(null);

const steps = computed(() => [
  {
    index: 1,
    title: t('landing.demo.step1'),
    detail: t('landing.demo.step1Detail'),
    before: t('landing.demo.step1Before'),
    after: t('landing.demo.step1After'),
  },
  {
    index: 2,
    title: t('landing.demo.step2'),
    detail: t('landing.demo.step2Detail'),
    before: t('landing.demo.step2Before'),
    after: t('landing.demo.step2After'),
  },
  {
    index: 3,
    title: t('landing.demo.step3'),
    detail: t('landing.demo.step3Detail'),
    before: t('landing.demo.step3Before'),
    after: t('landing.demo.step3After'),
  },
]);

const active = computed(() => steps.value.find((step) => step.index === activeStep.value) ?? steps.value[0]);
const demoEnabled = computed(() => demoStatus.value?.enabled === true);
const accounts = computed(() => demoStatus.value?.accounts ?? []);

async function enterDemo(role: 'tenant_admin' | 'approver'): Promise<void> {
  entryError.value = null;
  entering.value = role;
  try {
    const api = getApi() as {
      demo?: { session?: (role: 'tenant_admin' | 'approver') => Promise<unknown> };
    };
    if (!api.demo?.session) throw new Error('demo_unavailable');
    await api.demo.session(role);
    await session.refresh();
    await router.push('/workbench');
  } catch (caught) {
    entryError.value = caught;
  } finally {
    entering.value = null;
  }
}

let previousTitle = '';

onMounted(async () => {
  previousTitle = document.title;
  document.title = t('landing.metaTitle');
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute('content', t('landing.metaDescription'));
  if (!session.loaded) await session.bootstrap();
  await loadDemo();
});

onBeforeUnmount(() => {
  if (previousTitle) document.title = previousTitle;
});
</script>

<template>
  <div class="rp-landing" data-test="landing-page">
    <header class="rp-landing__nav">
      <BrandLockup />
      <nav class="rp-landing__nav-links">
        <a class="rp-landing__nav-link" href="#capabilities">{{ t('landing.nav.capabilities') }}</a>
        <a class="rp-landing__nav-link" href="#workflow">{{ t('landing.nav.workflow') }}</a>
        <a class="rp-landing__nav-link" href="#demo">{{ t('landing.nav.demo') }}</a>
      </nav>
      <div class="rp-landing__nav-actions">
        <AppButton
          variant="ghost"
          :aria-label="t('app.themeToggle')"
          :title="t('app.themeToggle')"
          test-id="landing-theme"
          @click="toggle"
        >
          <span aria-hidden="true">{{ theme === 'dark' ? '☾' : '☀' }}</span>
        </AppButton>
        <RouterLink
          v-if="session.authenticated"
          class="rp-button rp-button--secondary"
          to="/workbench"
          data-test="landing-console-link"
        >
          {{ t('app.backToConsole') }}
        </RouterLink>
        <template v-else>
          <RouterLink class="rp-button rp-button--ghost" to="/login" data-test="landing-login">
            {{ t('landing.nav.login') }}
          </RouterLink>
          <RouterLink class="rp-button rp-button--secondary" to="/login" data-test="landing-cta-login">
            {{ t('landing.nav.console') }}
          </RouterLink>
        </template>
      </div>
    </header>

    <main class="rp-landing__main">
      <section class="rp-hero">
        <div>
          <span class="rp-hero__eyebrow">{{ t('landing.hero.eyebrow') }}</span>
          <h1 class="rp-hero__title">{{ t('landing.hero.title') }}</h1>
          <p class="rp-hero__description">{{ t('landing.hero.description') }}</p>
          <div class="rp-hero__actions">
            <a class="rp-button rp-button--primary" href="#workflow" data-test="landing-hero-cta">
              {{ t('landing.hero.primaryCta') }}
            </a>
            <RouterLink class="rp-button rp-button--secondary" to="/login">
              {{ t('landing.hero.secondaryCta') }}
            </RouterLink>
          </div>
          <p class="rp-hero__proof">{{ t('landing.hero.proof') }}</p>
        </div>

        <div class="rp-hero__panel" aria-hidden="true">
          <div class="rp-hero__panel-head">
            <span class="rp-hero__dot" />
            <span>{{ t('landing.demo.stepLabel', { index: active?.index ?? 1 }) }}</span>
          </div>
          <div class="rp-hero__body">
            <div class="rp-hero__row">{{ active?.title }}</div>
            <div class="rp-hero__row">{{ t('diff.promoted') }} · {{ t('gates.columns.verdict') }}</div>
            <div class="rp-hero__row rp-hero__row--accent">{{ active?.after }}</div>
          </div>
        </div>
      </section>

      <section id="workflow" class="rp-section" data-test="landing-workflow">
        <div class="rp-section__head">
          <h2 class="rp-section__title">{{ t('landing.demo.title') }}</h2>
          <p class="rp-section__subtitle">{{ t('landing.demo.subtitle') }}</p>
        </div>

        <div class="rp-demo-steps">
          <div class="rp-demo-steps__list" role="tablist">
            <button
              v-for="step in steps"
              :key="step.index"
              type="button"
              class="rp-demo-step"
              :class="{ 'is-active': activeStep === step.index }"
              role="tab"
              :aria-selected="activeStep === step.index"
              :data-test="`landing-step-${step.index}`"
              @click="activeStep = step.index"
            >
              <span class="rp-demo-step__index">{{ step.index }}</span>
              <span>{{ step.title }}</span>
            </button>
          </div>

          <div class="rp-demo-panel" data-test="landing-demo-panel">
            <span class="rp-field__label">
              {{ t('landing.demo.stepLabel', { index: active?.index ?? 1 }) }}
            </span>
            <h3 class="rp-panel__title">{{ active?.title }}</h3>
            <p class="rp-hint">{{ active?.detail }}</p>
            <div class="rp-demo-panel__labels">
              <div>
                <p class="rp-demo-panel__label">{{ t('diff.title') }} · {{ t('workbench.compare.before') }}</p>
                <p class="rp-demo-panel__value">{{ active?.before }}</p>
              </div>
              <div>
                <p class="rp-demo-panel__label">{{ t('diff.title') }} · {{ t('workbench.compare.after') }}</p>
                <p class="rp-demo-panel__value rp-demo-panel__value--after">{{ active?.after }}</p>
              </div>
            </div>
            <p class="rp-field__hint">{{ t('landing.demo.illustrative') }}</p>
          </div>
        </div>
      </section>

      <section id="capabilities" class="rp-section" data-test="landing-capabilities">
        <div class="rp-section__head">
          <h2 class="rp-section__title">{{ t('landing.capabilities.title') }}</h2>
          <p class="rp-section__subtitle">{{ t('landing.capabilities.subtitle') }}</p>
        </div>
        <div class="rp-capabilities">
          <article class="rp-capability">
            <h3 class="rp-capability__title">{{ t('landing.capabilities.generate.title') }}</h3>
            <p class="rp-capability__desc">{{ t('landing.capabilities.generate.description') }}</p>
          </article>
          <article class="rp-capability">
            <h3 class="rp-capability__title">{{ t('landing.capabilities.replay.title') }}</h3>
            <p class="rp-capability__desc">{{ t('landing.capabilities.replay.description') }}</p>
          </article>
          <article class="rp-capability">
            <h3 class="rp-capability__title">{{ t('landing.capabilities.gate.title') }}</h3>
            <p class="rp-capability__desc">{{ t('landing.capabilities.gate.description') }}</p>
          </article>
          <article class="rp-capability">
            <h3 class="rp-capability__title">{{ t('landing.capabilities.experiment.title') }}</h3>
            <p class="rp-capability__desc">{{ t('landing.capabilities.experiment.description') }}</p>
          </article>
          <article class="rp-capability">
            <h3 class="rp-capability__title">{{ t('landing.capabilities.blocklist.title') }}</h3>
            <p class="rp-capability__desc">{{ t('landing.capabilities.blocklist.description') }}</p>
          </article>
          <article class="rp-capability">
            <h3 class="rp-capability__title">{{ t('landing.capabilities.control.title') }}</h3>
            <p class="rp-capability__desc">{{ t('landing.capabilities.control.description') }}</p>
          </article>
        </div>
      </section>

      <section class="rp-section">
        <div class="rp-section__head">
          <h2 class="rp-section__title">{{ t('landing.trust.title') }}</h2>
        </div>
        <ul class="rp-trust">
          <li>{{ t('landing.trust.item1') }}</li>
          <li>{{ t('landing.trust.item2') }}</li>
          <li>{{ t('landing.trust.item3') }}</li>
        </ul>
      </section>

      <section id="demo" class="rp-section">
        <div class="rp-demo-entry" data-test="landing-demo-entry">
          <div>
            <h2 class="rp-demo-entry__title">{{ t('landing.demoSection.title') }}</h2>
            <p class="rp-demo-entry__body">{{ t('landing.demoSection.subtitle') }}</p>
          </div>
          <div class="rp-demo-entry__roles">
            <template v-if="demoLoading">
              <p class="rp-demo-entry__meta">{{ t('landing.demoSection.loading') }}</p>
            </template>
            <template v-else-if="demoEnabled">
              <p class="rp-demo-entry__meta">
                {{ t('landing.demoSection.roles') }} · {{ t('landing.demoSection.readOnly') }}
              </p>
              <AppButton
                v-for="account in accounts"
                :key="account.role"
                variant="secondary"
                :loading="entering === account.role"
                :test-id="`demo-${account.role === 'tenant_admin' ? 'owner' : 'approver'}`"
                @click="enterDemo(account.role)"
              >
                {{
                  account.role === 'tenant_admin'
                    ? t('landing.demoSection.ownerLabel')
                    : t('landing.demoSection.approverLabel')
                }}
                · {{ account.email }}
              </AppButton>
              <p class="rp-demo-entry__meta">{{ t('landing.demoSection.simulated') }}</p>
              <p v-if="demoStatus?.seed_version" class="rp-demo-entry__meta">
                {{ t('landing.demoSection.seedVersion') }} · {{ demoStatus?.seed_version }}
              </p>
            </template>
            <template v-else>
              <p class="rp-demo-entry__unavailable" data-test="demo-unavailable">
                {{ t('landing.demoSection.unavailable') }}
              </p>
              <p class="rp-demo-entry__meta">{{ t('landing.demoSection.unavailableHint') }}</p>
              <RouterLink class="rp-button rp-button--secondary" to="/login">
                {{ t('landing.nav.login') }}
              </RouterLink>
            </template>
            <p v-if="entryError" class="rp-error-text" data-test="demo-error">
              {{ t('landing.demoSection.enterFailed') }} · {{ errorText(entryError) }}
            </p>
          </div>
        </div>
      </section>
    </main>

    <footer class="rp-landing__footer">
      <p>{{ t('landing.footer.note') }}</p>
      <p>{{ t('landing.footer.rights') }}</p>
    </footer>
  </div>
</template>
