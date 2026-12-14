export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateTimeShort(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatNumber(value: number | undefined, digits = 3): string {
  return value === undefined || value === null || Number.isNaN(value)
    ? '—'
    : value.toFixed(digits);
}

export function formatPercent(value: number | undefined, digits = 1): string {
  return value === undefined || value === null || Number.isNaN(value)
    ? '—'
    : `${(value * 100).toFixed(digits)}%`;
}

export function formatConfidence(value: number): number {
  return Math.round(Math.min(Math.max(value, 0), 1) * 100);
}
