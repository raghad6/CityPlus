'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlertCircle, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { useErrorMessage } from '@/lib/query';
import { Button, Field, Input, Loading, buttonClasses } from '@/components/ui';
import { PasswordChecklist } from '@/features/auth/components/PasswordChecklist';
import { useSetup, useSetupStatus } from '@/features/auth/hooks';
import { isStrongPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@/features/auth/password';
import { AuthLayout } from '../_components/AuthLayout';

export default function SetupPage() {
  const { t } = useI18n();
  const router = useRouter();
  const errMsg = useErrorMessage();
  const status = useSetupStatus();
  const setup = useSetup();

  const [form, setForm] = useState({
    bootstrapToken: '',
    name: '',
    email: '',
    password: '',
    confirm: '',
  });
  const [error, setError] = useState('');

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!isStrongPassword(form.password)) {
      return setError(t('auth.passwordPolicy.invalid'));
    }
    if (form.password !== form.confirm) {
      return setError(t('auth.passwordMismatch'));
    }

    try {
      await setup.mutateAsync({
        bootstrapToken: form.bootstrapToken.trim(),
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
      });
      toast.success(t('auth.setup.done'));
      router.replace('/login');
    } catch (err) {
      setError(errMsg(err, ['auth']));
    }
  }

  if (status.isLoading) {
    return (
      <AuthLayout>
        <Loading />
      </AuthLayout>
    );
  }

  if (status.data && !status.data.needsSetup) {
    return (
      <AuthLayout>
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand-700">
            <ShieldCheck className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-2xl font-bold text-ink-900">{t('auth.setup.alreadyTitle')}</h1>
          <p className="mt-2 text-sm text-ink-600">{t('auth.setup.alreadyBody')}</p>
          <Link href="/login" className={buttonClasses({ className: 'mt-6' })}>
            {t('auth.login')}
          </Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <h1 className="text-3xl font-bold text-ink-900">{t('auth.setup.title')}</h1>
      <p className="mt-2 text-ink-600">{t('auth.setup.subtitle')}</p>

      <form onSubmit={submit} className="mt-8 space-y-4">
        {(error || status.isError) && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {error || errMsg(status.error, ['auth'])}
          </div>
        )}

        <Field label={t('auth.setup.token')} hint={t('auth.setup.tokenHint')}>
          <Input
            type="password"
            dir="ltr"
            required
            autoComplete="off"
            value={form.bootstrapToken}
            onChange={set('bootstrapToken')}
          />
        </Field>

        <Field label={t('auth.name')}>
          <Input required minLength={2} maxLength={120} autoComplete="name" value={form.name} onChange={set('name')} />
        </Field>

        <Field label={t('auth.email')}>
          <Input
            type="email"
            required
            autoComplete="email"
            placeholder="owner@cityplus.ps"
            value={form.email}
            onChange={set('email')}
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('auth.password')}>
            <Input
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={MAX_PASSWORD_LENGTH}
              autoComplete="new-password"
              aria-describedby="setup-password-policy"
              value={form.password}
              onChange={set('password')}
            />
          </Field>
          <Field label={t('auth.confirmPassword')}>
            <Input
              type="password"
              required
              autoComplete="new-password"
              value={form.confirm}
              onChange={set('confirm')}
            />
          </Field>
        </div>

        <PasswordChecklist id="setup-password-policy" password={form.password} />

        <Button type="submit" size="lg" className="w-full" loading={setup.isPending || setup.isSuccess}>
          {t('auth.setup.submit')}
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
