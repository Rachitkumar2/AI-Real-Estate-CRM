import type { ReactNode } from 'react';

export function MetricCard({ label, value, hint, icon, tone = 'teal' }: { label: string; value: number | string | null; hint: string; icon: ReactNode; tone?: 'teal' | 'amber' | 'blue' | 'rose' }) {
  const tones = {
    teal: 'bg-teal-50 text-teal-700',
    amber: 'bg-amber-50 text-amber-700',
    blue: 'bg-blue-50 text-blue-700',
    rose: 'bg-rose-50 text-rose-700',
  };
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm shadow-slate-200/40">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-slate-500">{label}</p>
          <p className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">{value ?? '—'}</p>
        </div>
        <div className={`rounded-xl p-3 ${tones[tone]}`}>{icon}</div>
      </div>
      <p className="mt-4 text-xs text-slate-400">{hint}</p>
    </article>
  );
}
