'use client';

import { cn } from '@/lib/cn';

/** Tab-like switch between a few options, with an optional count bubble. */
export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: React.ReactNode; count?: number }[] }) {
  return (
    <div role="tablist" className="inline-flex max-w-full overflow-x-auto rounded-lg bg-ink-100 p-1 scrollbar-thin">
      {options.map((o) => {
        const selected = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(o.value)}
            className={cn(
              'flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1 sm:min-h-[36px]',
              selected ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-600 hover:text-ink-900',
            )}
          >
            {o.label}
            {o.count != null && o.count > 0 && (
              <span className="rounded-full bg-accent-600 px-1.5 text-[11px] leading-5 text-white">{o.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
