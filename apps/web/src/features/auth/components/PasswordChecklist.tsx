'use client';

import { CheckCircle2, Circle } from 'lucide-react';
import { useI18n, type DictKey } from '@/i18n';
import { checkPasswordRules, type PasswordChecks } from '../password';

const RULES: Array<{ key: keyof PasswordChecks; labelKey: DictKey }> = [
  { key: 'minLength', labelKey: 'auth.passwordPolicy.minLength' },
  { key: 'upper', labelKey: 'auth.passwordPolicy.upper' },
  { key: 'lower', labelKey: 'auth.passwordPolicy.lower' },
  { key: 'digit', labelKey: 'auth.passwordPolicy.digit' },
  { key: 'symbol', labelKey: 'auth.passwordPolicy.symbol' },
];

/** Live accessible checklist displaying strong-password policy requirements. */
export function PasswordChecklist({ password, id }: { password: string; id?: string }) {
  const { t } = useI18n();
  const checks = checkPasswordRules(password);

  return (
    <div id={id} className="rounded-xl border border-ink-200 bg-ink-50 p-3.5 text-xs" aria-live="polite">
      <div className="mb-2 font-semibold text-ink-800">{t('auth.passwordPolicy.title')}</div>
      <ul className="space-y-1.5">
        {RULES.map((rule) => {
          const ok = checks[rule.key];
          return (
            <li
              key={rule.key}
              className={`flex items-center gap-2 ${ok ? 'font-medium text-brand-800' : 'text-ink-600'}`}
            >
              {ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-700" aria-hidden="true" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-ink-500" aria-hidden="true" />
              )}
              <span>{t(rule.labelKey)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
