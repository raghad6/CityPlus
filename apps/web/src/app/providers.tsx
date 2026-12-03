'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { Toaster } from 'sonner';
import { I18nProvider, useI18n, type Lang } from '@/i18n';

function I18nToaster() {
  const { dir } = useI18n();
  return <Toaster position="top-center" richColors closeButton dir={dir} />;
}

export function Providers({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  const [qc] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }),
  );
  return (
    <I18nProvider initialLang={lang}>
      <QueryClientProvider client={qc}>
        {children}
        <I18nToaster />
      </QueryClientProvider>
    </I18nProvider>
  );
}
