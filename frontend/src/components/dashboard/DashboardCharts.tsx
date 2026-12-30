import { ArrowUpRight, BarChart3, MessagesSquare } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { DashboardAnalytics } from '../../types/api';

const dayMs = 86_400_000;
const chartDays = 14;
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeZone: 'UTC' });
const number = new Intl.NumberFormat();
const channels = [
  { key: 'whatsapp', channel: 'WHATSAPP', label: 'WhatsApp', color: '#0f766e' },
  { key: 'sms', channel: 'SMS', label: 'SMS', color: '#4f6fda' },
  { key: 'email', channel: 'EMAIL', label: 'Email', color: '#8251bd' },
  { key: 'calls', channel: 'CALL', label: 'Calls', color: '#c27721' },
] as const;

type ChartPeriod = { today: Date; startDate?: string; endDate?: string };

function periodDays({ today, startDate, endDate }: ChartPeriod) {
  const utcToday = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const start = startDate ? Date.parse(startDate) : NaN;
  const end = endDate ? Date.parse(endDate) : Math.max(utcToday, start || 0);
  const endDay = Number.isFinite(end) ? end : utcToday;
  const first = Math.max(endDay - (chartDays - 1) * dayMs, Number.isFinite(start) ? start : -Infinity);
  const count = Math.max(1, Math.floor((endDay - first) / dayMs) + 1);
  return Array.from({ length: count }, (_, index) => new Date(endDay - (count - 1 - index) * dayMs));
}

export function LeadActivityChart({ trends, ...period }: ChartPeriod & { trends: DashboardAnalytics['conversion']['trends'] }) {
  const byDay = new Map(trends.map((entry) => [entry.date, entry]));
  const days = periodDays(period).map((date) => {
    const entry = byDay.get(date.toISOString().slice(0, 10));
    return { date, created: entry?.leadsCreated ?? 0, booked: entry?.booked ?? 0 };
  });
  const created = days.reduce((sum, day) => sum + day.created, 0);
  const step = Math.max(1, Math.ceil(Math.max(...days.map((day) => Math.max(day.created, day.booked))) / 4));
  const axisMax = step * 4;
  const ticks = [4, 3, 2, 1, 0].map((tick) => tick * step);

  return <section className="card min-w-0" aria-labelledby="lead-activity-chart">
    <div className="flex items-start justify-between gap-3">
      <div>
        <h2 id="lead-activity-chart" className="font-semibold tracking-tight text-slate-950">Lead activity</h2>
        <p className="mt-1 text-xs text-slate-500">{shortDate.format(days[0].date)} to {shortDate.format(days.at(-1)!.date)} · by lead creation date (UTC)</p>
      </div>
      <BarChart3 size={20} aria-hidden className="shrink-0 text-teal-700" />
    </div>
    <div className="mt-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <p className="text-sm text-slate-600"><strong className="mr-1.5 text-3xl font-semibold tracking-tight text-slate-950">{number.format(created)}</strong> new {created === 1 ? 'lead' : 'leads'}</p>
      <div className="flex flex-wrap gap-3 text-xs text-slate-600">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-teal-700" aria-hidden />Created</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-indigo-500" aria-hidden />Now booked</span>
      </div>
    </div>
    {created === 0 ? <p className="mt-5 grid min-h-44 place-items-center rounded-xl bg-slate-50 p-4 text-center text-sm text-slate-600">No leads were created during this period.</p> : <div className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5">
      <div aria-hidden className="relative h-40 text-right text-[10px] tabular-nums text-slate-500 sm:h-44">
        <span className="invisible">{number.format(axisMax)}</span>
        {ticks.map((tick, index) => <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${index * 25}%` }}>{number.format(tick)}</span>)}
      </div>
      <div className="relative min-w-0">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 flex h-40 flex-col justify-between sm:h-44">
          {ticks.map((tick) => <span key={tick} className="border-t border-slate-200" />)}
        </div>
        <ol className="relative grid h-40 gap-1 px-0.5 sm:h-44 sm:gap-2" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0,1fr))` }} aria-label="Daily created and booked lead counts">
          {days.map(({ date, created, booked }) => {
            const description = `${fullDate.format(date)} · ${number.format(created)} created · ${number.format(booked)} now booked`;
            return <li key={date.toISOString()} title={description} className="flex h-full items-end justify-center gap-px sm:gap-0.5">
              <span className="sr-only">{description}</span>
              <span aria-hidden className="w-[38%] max-w-5 rounded-t bg-teal-700" style={{ height: `${created / axisMax * 100}%` }} />
              <span aria-hidden className="w-[38%] max-w-5 rounded-t bg-indigo-500" style={{ height: `${booked / axisMax * 100}%` }} />
            </li>;
          })}
        </ol>
        <div aria-hidden className="relative mt-2 h-4 text-[10px] whitespace-nowrap text-slate-500 sm:text-xs">
          <span className="absolute left-0">{shortDate.format(days[0].date)}</span>
          {days.length > 1 && <span className="absolute right-0">{shortDate.format(days.at(-1)!.date)}</span>}
        </div>
      </div>
    </div>}
  </section>;
}

export function CommunicationTrend({ trends, ...period }: ChartPeriod & { trends: DashboardAnalytics['communications']['trends'] }) {
  const byDay = new Map(trends.map((entry) => [entry.date, entry]));
  const days = periodDays(period).map((date) => ({ date, counts: byDay.get(date.toISOString().slice(0, 10)) }));
  const max = Math.max(0, ...days.map(({ counts }) => counts?.total ?? 0));
  return <section className="card min-w-0" aria-label="Daily communication activity">
    <h2 className="font-semibold text-slate-950">Daily communication activity</h2>
    <p className="mt-1 text-xs text-slate-600">{shortDate.format(days[0].date)} to {shortDate.format(days.at(-1)!.date)} (UTC)</p>
    {max > 0 ? <>
      <ul className="mt-3 flex flex-wrap gap-3 text-xs text-slate-600" aria-label="Channel legend">
        {channels.map(({ key, label, color }) => <li key={key} className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: color }} />{label}</li>)}
      </ul>
      <ol className="mt-4 grid h-36 items-end gap-1 border-b border-slate-200 sm:gap-2" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0,1fr))` }}>
        {days.map(({ date, counts }) => {
          const description = `${fullDate.format(date)}: ${channels.map(({ key, label }) => `${counts?.[key] ?? 0} ${label}`).join(', ')}`;
          return <li key={date.toISOString()} title={description} className="flex h-full flex-col-reverse items-center">
            <span className="sr-only">{description}</span>
            {channels.map(({ key, color }) => <span key={key} aria-hidden className="w-full max-w-9" style={{ backgroundColor: color, height: `${(counts?.[key] ?? 0) / max * 100}%` }} />)}
          </li>;
        })}
      </ol>
      <details className="mt-2 text-xs text-slate-600"><summary className="cursor-pointer">Daily counts</summary>
        <table className="mt-2 w-full text-left"><thead><tr><th scope="col">Date</th>{channels.map(({ key, label }) => <th key={key} scope="col">{label}</th>)}</tr></thead>
          <tbody>{days.map(({ date, counts }) => <tr key={date.toISOString()}><th scope="row">{shortDate.format(date)}</th>{channels.map(({ key }) => <td key={key}>{counts?.[key] ?? 0}</td>)}</tr>)}</tbody>
        </table>
      </details>
    </> : <p className="mt-3 text-sm text-slate-600">No communication activity in this period.</p>}
  </section>;
}

export function CommunicationMix({ totals }: { totals: DashboardAnalytics['communications']['totals'] }) {
  const total = channels.reduce((sum, { key }) => sum + totals[key], 0);
  let start = 0;
  const segments = channels.filter(({ key }) => totals[key] > 0).map(({ key, color }) => {
    const end = start + totals[key];
    const segment = `${color} ${start / total * 100}% ${end / total * 100}%`;
    start = end;
    return segment;
  });
  const ring = segments.length > 1 ? `conic-gradient(${segments.join(', ')})` : channels.find(({ key }) => totals[key] > 0)?.color ?? '#e2e8f0';

  return <section className="card min-w-0" aria-labelledby="communication-mix">
    <div className="flex items-start justify-between gap-3">
      <div>
        <h2 id="communication-mix" className="font-semibold tracking-tight text-slate-950">Communication mix</h2>
        <p className="mt-1 text-xs text-slate-500">Recorded messages and calls</p>
      </div>
      <MessagesSquare size={20} aria-hidden className="shrink-0 text-teal-700" />
    </div>
    <div className="mx-auto mt-4 grid size-34 place-items-center rounded-full p-3" style={{ background: ring }}>
      <div className="grid size-full content-center justify-items-center rounded-full bg-white px-2">
        <strong className="max-w-full break-all text-center text-2xl leading-none font-semibold tracking-tight text-slate-950">{number.format(total)}</strong>
        <span className="mt-1 text-xs text-slate-500">Total</span>
      </div>
    </div>
    <ul className="mt-3 divide-y divide-slate-100 text-sm">
      {channels.map(({ key, channel, label, color }) => <li key={key}>
        <Link to={`/inbox?channel=${channel}`} className="group grid grid-cols-[auto_1fr_auto_auto] items-center gap-2 rounded-md py-1.5 text-slate-700 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700">
          <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
          <span className="group-hover:underline">{label}</span>
          <strong className="tabular-nums text-slate-950">{number.format(totals[key])}</strong>
          <ArrowUpRight size={13} aria-hidden className="text-slate-500" />
        </Link>
      </li>)}
    </ul>
  </section>;
}
