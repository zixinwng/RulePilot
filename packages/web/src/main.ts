import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import App from './App.vue';
import { i18n } from './i18n/index.js';
import { createAppRouter } from './router/index.js';
import { applyTheme, resolveInitialTheme } from './composables/theme.js';
import 'element-plus/dist/index.css';
import './ui-kit/tokens.css';
import './ui-kit/shell.css';
import './styles/tokens.css';
import './styles/theme.css';
import './styles/layout.css';
import './styles/landing.css';

applyTheme(resolveInitialTheme());

const pinia = createPinia();
const router = createAppRouter();

createApp(App).use(pinia).use(i18n).use(router).use(ElementPlus).mount('#app');
