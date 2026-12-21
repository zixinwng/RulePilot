import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import AppSelect from '../src/components/AppSelect.vue';

function mountSelect() {
  return mount(AppSelect, {
    props: { modelValue: 'a' },
    attrs: { 'data-test': 'demo-select', 'aria-label': '演示选择' },
    slots: {
      default: `
        <option value="a">选项 A</option>
        <option value="b">选项 B</option>
        <option value="c" disabled>选项 C</option>
      `,
    },
    attachTo: document.body,
  });
}

describe('AppSelect', () => {
  it('keeps a native select for form semantics and quick selection', async () => {
    const wrapper = mountSelect();
    const select = wrapper.find('select[data-test="demo-select"]');
    expect(select.exists()).toBe(true);
    expect(select.classes()).toContain('rp-select');
    expect(select.findAll('option')).toHaveLength(3);
    expect(select.attributes('aria-label')).toBe('演示选择');

    await select.setValue('b');
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['b']);
    expect(wrapper.emitted('change')?.[0]).toEqual(['b']);
    wrapper.unmount();
  });

  it('opens a rounded custom option list and selects an option', async () => {
    const wrapper = mountSelect();
    const select = wrapper.find('select');
    await select.trigger('click');
    expect(wrapper.find('.rp-select__menu').exists()).toBe(true);
    const options = wrapper.findAll('.rp-select__option');
    expect(options).toHaveLength(3);
    expect(options[0]?.classes()).toContain('is-selected');
    expect(options[2]?.classes()).toContain('is-disabled');

    await options[1]?.trigger('click');
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['b']);
    expect(wrapper.emitted('change')?.[0]).toEqual(['b']);
    expect(wrapper.find('.rp-select__menu').exists()).toBe(false);
    wrapper.unmount();
  });

  it('supports keyboard navigation and ignores disabled options', async () => {
    const wrapper = mountSelect();
    const select = wrapper.find('select');
    await select.trigger('keydown', { key: 'ArrowDown' });
    const menu = wrapper.find('.rp-select__menu');
    expect(menu.exists()).toBe(true);
    expect(wrapper.findAll('.rp-select__option')[0]?.classes()).toContain('is-active');

    await select.trigger('keydown', { key: 'ArrowDown' });
    expect(wrapper.findAll('.rp-select__option')[1]?.classes()).toContain('is-active');
    await select.trigger('keydown', { key: 'ArrowDown' });
    expect(wrapper.findAll('.rp-select__option')[0]?.classes()).toContain('is-active');
    await select.trigger('keydown', { key: 'ArrowUp' });
    expect(wrapper.findAll('.rp-select__option')[1]?.classes()).toContain('is-active');

    await select.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['b']);
    expect(wrapper.find('.rp-select__menu').exists()).toBe(false);
    wrapper.unmount();
  });
});
