import { createApp as createVueApp } from 'vue';
import { App } from './App.js';

const root = document.querySelector('#app');
if (root) {
  createVueApp(App).mount(root);
}
