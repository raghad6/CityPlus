'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { ApiError } from '@/lib/http';
import { useErrorMessage } from '@/lib/query';
import { Button, Field, Input, buttonClasses } from '@/components/ui';
import { PasswordChecklist } from '@/features/auth/components/PasswordChecklist';
import { useConfirmPasswordReset } from '@/features/auth/hooks';
import { isStrongPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@/features/auth/password';
import { AuthLayout } from '../../_components/AuthLayout';

const TOKEN_ERROR_CODES = new Set(['INVALID_TOKEN', 'TOKEN_EXPIRED', 'TOKEN_USED']);

export default function ResetPasswordPage({ params }: { params: { token: string } }) {
  const { t } = useI18n();
  const router = useRouter();
  const errMsg = useErrorMessage();
  const reset = useConfirmPasswordReset();

  const token = (() => {
    try {
      return decodeURIComponent(params.token ?? '').trim();
    } catch {
      return (params.token ?? '').trim();
    }
  })();

  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [tokenInvalid, setTokenInvalid] = useState(!token);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setTokenInvalid(false);

    if (!token) {
      setTokenInvalid(true);
      setError(t('auth.reset.invalidToken'));
      return;
    }
    if (!isStrongPassword(newPassword)) {
      return setError(t('auth.passwordPolicy.invalid'));
    }
    if (newPassword !== confirm) {
      return setError(t('auth.passwordMismatch'));
    }

    try {
      await reset.mutateAsync({ token, newPassword });
      toast.success(t('auth.reset.doneTitle'));
      router.replace('/login');
    } catch (err) {
      const isBadToken =
        err instanceof ApiError &&
        ((err.code && TOKEN_ERROR_CODES.has(err.code)) || err.status === 400 || err.status === 404 || err.status === 410);
      if (isBadToken) {
        setTokenInvalid(true);
        const mapped = err instanceof ApiError && err.code && TOKEN_ERROR_CODES.has(err.code)
          ? errMsg(err, ['auth'])
          : t('auth.reset.invalidToken');
        setError(mapped);
      } else {
        setError(errMsg(err, ['auth']));
      }
    }
  }

  return (
    <AuthLayout>
      <h1 className="text-3xl font-bold text-ink-900">{t('auth.reset.title')}</h1>
      <p className="mt-2 text-ink-600">{t('auth.reset.subtitle')}</p>

      <form onSubmit={submit} className="mt-8 space-y-4">
        {(error || !token) && (
          <div role="alert" className="space-y-2 rounded-lg border border-red-200 bg-red-50 px-3 py-3 text-sm text-red-700">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error || t('auth.reset.invalidToken')}</span>
            </div>
            {tokenInvalid && (
              <div className="pt-1">
                <Link href="/forgot-password" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
                  {t('auth.reset.requestNew')}
                </Link>
              </div>
            )}
          </div>
        )}

        <Field label={t('auth.reset.newPassword')}>
          <Input
            type="password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={MAX_PASSWORD_LENGTH}
            autoComplete="new-password"
            aria-describedby="reset-password-policy"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </Field>

        <Field label={t('auth.confirmPassword')}>
          <Input
            type="password"
            required
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </Field>

        <PasswordChecklist id="reset-password-policy" password={newPassword} />

        <Button type="submit" size="lg" className="w-full" disabled={!token} loading={reset.isPending || reset.isSuccess}>
          {t('auth.reset.submit')}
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
