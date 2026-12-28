import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CalendarClock, CheckCircle2, ChevronRight, CircleDollarSign, Clock3, UsersRound } from 'lucide-react';
import { crmApi } from '../services/api/client';
import type { Lead, SiteVisit, Task } from '../types/api';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { MetricCard } from '../components/ui/MetricCard';

const funnelStages = ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPERTY_SHORTLISTED', 'SITE_VISIT_SCHEDULED', 'NEGOTIATION', 'BOOKED'];
const formatDate = (value: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
const displayStage = (value: string) => value.replaceAll('_', ' ').toLowerCase().replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());

export function DashboardPage() {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [visits, setVisits] = useState<SiteVisit[] | null>(null);
  const [overdueCount, setOverdueCount] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      const results = await Promise.allSettled([
        crmApi.getLeads(),
        crmApi.getTasks('filter=upcoming&limit=5&sortOrder=asc'),
        crmApi.getSiteVisits('upcoming=true&limit=100&sortOrder=asc'),
        crmApi.getTasks('filter=overdue&limit=100&sortOrder=asc'),
      ]);
      const nextErrors: string[] = [];
      if (results[0].status === 'fulfilled') setLeads(results[0].value); else nextErrors.push('Leads');
      if (results[1].status === 'fulfilled') setTasks(results[1].value); else nextErrors.push('tasks');
      if (results[2].status === 'fulfilled') setVisits(results[2].value); else nextErrors.push('site visits');
      if (results[3].status === 'fulfilled') setOverdueCount(results[3].value.length); else nextErrors.push('overdue follow-ups');
      setErrors(nextErrors);
      setIsLoading(false);
    };
    void load();
  }, []);

  const funnel = useMemo(() => funnelStages.map((stage) => ({ stage, count: leads?.filter((lead) => lead.stage === stage).length ?? null })), [leads]);
  const highPriority = leads?.filter((lead) => lead.priority === 'HIGH').length ?? null;
  const maxFunnel = Math.max(...funnel.map((item) => item.count ?? 0), 1);

  return <div className="space-y-8"><div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><p className="eyebrow">Overview</p><h1 className="page-title">Good morning, let’s make it count.</h1><p className="mt-2 text-sm text-slate-500">A clear view of the work moving your pipeline forward.</p></div><div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-500">{new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(new Date())}</div></div>{errors.length > 0 ? <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"><AlertCircle className="mt-0.5 shrink-0" size={18} /><p>Some live dashboard data is unavailable: {errors.join(', ')}. Values shown as dashes are not estimated.</p></div> : null}{isLoading ? <LoadingState label="Loading live workspace data" /> : <><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><MetricCard label="Total leads" value={leads?.length ?? null} hint="Visible in your organization" icon={<UsersRound size={20} />} tone="teal" /><MetricCard label="High-priority leads" value={highPriority} hint="Needs focused attention" icon={<CircleDollarSign size={20} />} tone="amber" /><MetricCard label="Upcoming site visits" value={visits?.length ?? null} hint="Scheduled in the workspace" icon={<CalendarClock size={20} />} tone="blue" /><MetricCard label="Overdue follow-ups" value={overdueCount} hint="From the task queue" icon={<Clock3 size={20} />} tone="rose" /></div><div className="grid gap-6 xl:grid-cols-[1.35fr_0.65fr]"><section className="card"><div className="mb-6 flex items-center justify-between"><div><p className="section-kicker">Pipeline health</p><h2 className="section-title">Lead funnel</h2></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-500">Live data</span></div><div className="space-y-4">{funnel.map((item) => <div key={item.stage} className="grid grid-cols-[minmax(132px,0.7fr)_1fr_36px] items-center gap-3 text-sm"><span className="truncate text-slate-500">{displayStage(item.stage)}</span><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-teal-600 transition-all" style={{ width: item.count === null ? '0%' : `${Math.max((item.count / maxFunnel) * 100, item.count > 0 ? 8 : 0)}%` }} /></div><span className="text-right font-semibold text-slate-800">{item.count ?? '—'}</span></div>)}</div></section><section className="card"><div className="mb-6 flex items-center justify-between"><div><p className="section-kicker">Next up</p><h2 className="section-title">Upcoming tasks</h2></div><CheckCircle2 className="text-teal-600" size={20} /></div>{tasks === null ? <EmptyState title="Tasks unavailable" description="The task endpoint did not return data." /> : tasks.length === 0 ? <EmptyState title="You’re all caught up" description="No upcoming tasks are currently scheduled." icon={<CheckCircle2 size={28} />} /> : <div className="space-y-3">{tasks.slice(0, 5).map((task) => <div key={task.id} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate text-sm font-medium text-slate-800">{task.title}</p><p className="mt-1 truncate text-xs text-slate-500">{task.lead?.fullName ?? 'Lead not linked'}</p></div><ChevronRight size={16} className="shrink-0 text-slate-400" /></div><p className="mt-3 text-xs font-medium text-teal-700">{formatDate(task.dueAt)}</p></div>)}</div>}</section></div><div className="grid gap-6 xl:grid-cols-2"><section className="card"><div className="mb-5"><p className="section-kicker">Engagement</p><h2 className="section-title">Recent activities</h2></div><EmptyState title="Activity feed unavailable" description="The backend currently exposes activity history per lead, but not a global activity feed." /></section><section className="card"><div className="mb-5"><p className="section-kicker">Calendar</p><h2 className="section-title">Upcoming site visits</h2></div>{visits === null ? <EmptyState title="Site visits unavailable" description="The site visit endpoint did not return data." /> : visits.length === 0 ? <EmptyState title="No upcoming visits" description="Scheduled visits will appear here when they are available." icon={<CalendarClock size={28} />} /> : <div className="space-y-3">{visits.slice(0, 5).map((visit) => <div key={visit.id} className="flex items-center justify-between gap-4 rounded-xl border border-slate-100 p-3"><div><p className="text-sm font-medium text-slate-800">{visit.lead?.fullName ?? 'Lead not linked'}</p><p className="mt-1 text-xs text-slate-500">{visit.property?.title ?? 'Property not linked'}</p></div><p className="shrink-0 text-right text-xs font-medium text-teal-700">{formatDate(visit.scheduledAt)}</p></div>)}</div>}</section></div></>}</div>;
}
