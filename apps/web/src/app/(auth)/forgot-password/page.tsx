'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertCircle, MailCheck } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useErrorMessage } from '@/lib/query';
import { Button, Field, Input, buttonClasses } from '@/components/ui';
import { useForgotPassword } from '@/features/auth/hooks';
import { AuthLayout } from '../_components/AuthLayout';

export default function ForgotPasswordPage() {
  const { t } = useI18n();
  const errMsg = useErrorMessage();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const forgot = useForgotPassword();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await forgot.mutateAsync({ email: email.trim() });
      setSubmitted(true);
    } catch (err) {
      setError(errMsg(err, ['auth']));
    }
  }

  if (submitted) {
    return (
      <AuthLayout>
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand-700">
            <MailCheck className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-2xl font-bold text-ink-900">{t('auth.forgot.doneTitle')}</h1>
          <p className="mt-2 text-sm text-ink-600">{t('auth.forgot.doneBody')}</p>
          <Link href="/login" className={buttonClasses({ variant: 'secondary', className: 'mt-6' })}>
            {t('auth.backToLogin')}
          </Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <h1 className="text-3xl font-bold text-ink-900">{t('auth.forgot.title')}</h1>
      <p className="mt-2 text-ink-600">{t('auth.forgot.subtitle')}</p>

      <form onSubmit={submit} className="mt-8 space-y-5">
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </div>
        )}

        <Field label={t('auth.email')}>
          <Input
            type="email"
            autoComplete="email"
            required
            placeholder="name@municipality.ps"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>

        <Button type="submit" size="lg" className="w-full" loading={forgot.isPending}>
          {t('auth.forgot.submit')}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-600">
        <Link href="/login" className="inline-flex min-h-[44px] items-center font-semibold text-brand-700 hover:underline sm:min-h-0">
          {t('auth.backToLogin')}
        </Link>
      </p>
    </AuthLayout>
  );
}
