import type { ReactNode } from 'react';

export function MetricCard({ label, value, hint, icon, tone = 'teal' }: { label: string; value: number | string | null; hint: string; icon: ReactNode; tone?: 'teal' | 'amber' | 'blue' | 'rose' }) {
  const tones = {
    teal: 'bg-teal-50 text-teal-700',
    amber: 'bg-amber-50 text-amber-700',
    blue: 'bg-blue-50 text-blue-700',
    rose: 'bg-rose-50 text-rose-700',
  };
  return (
    <article className="card min-w-0">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-slate-500">{label}</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-950 tabular-nums">{value ?? '—'}</p>
        </div>
        <div className={`grid size-9 shrink-0 place-items-center rounded-lg ${tones[tone]}`} aria-hidden>{icon}</div>
      </div>
      <p className="mt-2 text-xs text-slate-600">{hint}</p>
    </article>
  );
}
