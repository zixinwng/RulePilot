import { createI18n } from 'vue-i18n';
import { messages } from '../locales/zh-CN.js';

export const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages,
});
