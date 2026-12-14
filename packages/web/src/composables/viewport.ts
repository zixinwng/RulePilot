import { onBeforeUnmount, ref } from 'vue';

export type Viewport = 'mobile' | 'tablet' | 'desktop';

export function viewportOf(width: number): Viewport {
  if (width < 768) return 'mobile';
  if (width < 1280) return 'tablet';
  return 'desktop';
}

function currentWidth(): number {
  if (typeof window === 'undefined') return 1280;
  return window.innerWidth || 1280;
}

/**
 * Reactive viewport classification matching the three responsive breakpoints:
 * mobile (<768), tablet (768–1279) and desktop (>=1280).
 */
export function useViewport() {
  const width = ref(currentWidth());
  const viewport = ref<Viewport>(viewportOf(width.value));

  function update(): void {
    width.value = currentWidth();
    viewport.value = viewportOf(width.value);
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', update);
    onBeforeUnmount(() => window.removeEventListener('resize', update));
  }

  return { width, viewport, update };
}
