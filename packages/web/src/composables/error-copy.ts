import { useI18n } from 'vue-i18n';
import { codeOf } from '../api/index.js';

/**
 * Maps API error codes to readable, actionable copy.
 * Unknown codes fall back to a generic message; the raw code stays available in technical details.
 */
export function useErrorCopy() {
  const { t, te } = useI18n();

  function errorCode(error: unknown): string | null {
    return codeOf(error);
  }

  function errorText(error: unknown): string {
    const code = errorCode(error);
    if (code && te(`errors.${code}`)) return t(`errors.${code}`);
    return t('errors.generic');
  }

  return { errorText, errorCode };
}
