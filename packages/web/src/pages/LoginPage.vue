<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSessionStore } from '../stores/session.js';
import { messageOf } from '../api/index.js';

const session = useSessionStore();
const route = useRoute();
const router = useRouter();

const mode = ref<'login' | 'setup'>('login');
const form = reactive({
  tenant_slug: '',
  email: '',
  password: '',
  tenant_name: '',
  display_name: '',
});
const submitting = ref(false);
const error = ref<string | null>(null);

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
    error.value = messageOf(caught);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="login-screen">
    <section class="login-card">
      <div class="brand big">
        <span class="brand-mark">RP</span>
        <div>
          <strong>RulePilot</strong>
          <span class="brand-tagline">搜索干预控制台</span>
        </div>
      </div>
      <h1>{{ mode === 'login' ? '登录工作区' : '初始化租户工作区' }}</h1>
      <p class="muted">
        使用租户 Slug 与账号登录。首次部署可由租户管理员创建租户并写入初始角色。
      </p>

      <form @submit.prevent="submit">
        <label class="field">
          <span>租户 Slug</span>
          <input v-model="form.tenant_slug" data-test="login-tenant" required autocomplete="organization" />
        </label>
        <label v-if="mode === 'setup'" class="field">
          <span>租户名称</span>
          <input v-model="form.tenant_name" data-test="login-tenant-name" />
        </label>
        <label class="field">
          <span>邮箱</span>
          <input v-model="form.email" type="email" data-test="login-email" required autocomplete="email" />
        </label>
        <label class="field">
          <span>密码</span>
          <input
            v-model="form.password"
            type="password"
            data-test="login-password"
            required
            minlength="8"
            autocomplete="current-password"
          />
        </label>
        <label v-if="mode === 'setup'" class="field">
          <span>显示名称</span>
          <input v-model="form.display_name" data-test="login-display-name" />
        </label>
        <p v-if="error" class="error-text" data-test="login-error">{{ error }}</p>
        <button type="submit" class="primary block" :disabled="submitting" data-test="login-submit">
          {{ submitting ? '处理中…' : mode === 'login' ? '登录' : '创建并登录' }}
        </button>
      </form>

      <button type="button" class="link-button" data-test="login-mode-toggle" @click="mode = mode === 'login' ? 'setup' : 'login'">
        {{ mode === 'login' ? '首次部署？初始化租户' : '已有账号？返回登录' }}
      </button>
    </section>
  </div>
</template>
