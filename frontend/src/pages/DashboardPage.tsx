import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowUpRight, CalendarClock, CalendarDays, CheckCircle2, Clock3, Flag, RefreshCw, Target, Timer, UsersRound } from 'lucide-react';
import { CommunicationMix, CommunicationTrend, LeadActivityChart } from '../components/dashboard/DashboardCharts';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { useAuth } from '../contexts/AuthContext';
import { ApiError, crmApi } from '../services/api/client';
import type { DashboardAnalytics } from '../types/api';

const number = new Intl.NumberFormat();
const focusRefreshInterval = 60_000;
const displayStage = (value: string) => value.replaceAll('_', ' ').toLowerCase().replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());

function responseTime(minutes: number | null) {
  if (minutes === null) return '—';
  if (minutes < 60) return `${number.format(minutes)} min`;
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const remainder = rounded % 60;
  return `${number.format(hours)}h${remainder ? ` ${remainder}m` : ''}`;
}

export function DashboardPage() {
  const { user, organization } = useAuth();
  const [filters, setFilters] = useSearchParams();
  const cohort = new URLSearchParams();
  for (const key of ['ownerId', 'location', 'propertyId']) {
    const value = filters.get(key);
    if (value && (key !== 'ownerId' || user?.role === 'MANAGER')) cohort.set(key, value);
  }
  const startDate = filters.get('startDate') ?? '';
  const endDate = filters.get('endDate') ?? '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(startDate)) cohort.set('startDate', `${startDate}T00:00:00.000Z`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) cohort.set('endDate', `${endDate}T23:59:59.999Z`);
  const query = cohort.toString();
  const [now, setNow] = useState(() => new Date());
  const latestRequest = useRef(0);
  const lastRequestedAt = useRef(0);
  const retryAt = useRef(0);
  const [analytics, setAnalytics] = useState<DashboardAnalytics | null>(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const timeZone = organization?.timezone;
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone }).format(now));
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const firstName = user?.name.trim().split(/\s+/)[0];
  const reportDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeZone }).format(now);
  const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone });

  const leadLink = (overrides: Record<string, string> = {}) => {
    const params = new URLSearchParams(query);
    for (const [key, value] of Object.entries(overrides)) params.set(key, value);
    if (params.has('locationMissing')) params.delete('location');
    if (user?.role === 'AGENT') params.set('ownerId', user.id);
    const search = params.toString();
    return search ? `/leads?${search}` : '/leads';
  };

  const load = useCallback(async () => {
    const requestedAt = Date.now();
    if (requestedAt < retryAt.current) return;
    lastRequestedAt.current = requestedAt;
    const request = ++latestRequest.current;
    setIsLoading(true);
    setError('');
    try {
      const result = await crmApi.getDashboardAnalytics(query);
      if (request === latestRequest.current) setAnalytics(result);
    } catch (cause) {
      if (request === latestRequest.current) {
        if (cause instanceof ApiError && cause.status === 429) {
          retryAt.current = Date.now() + (cause.retryAfterSeconds ?? focusRefreshInterval / 1_000) * 1_000;
        }
        setError(cause instanceof ApiError ? cause.message : 'Unable to load dashboard analytics.');
      }
    } finally {
      if (request === latestRequest.current) setIsLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
    const updateClock = () => setNow(new Date());
    const onFocus = () => {
      updateClock();
      if (Date.now() - lastRequestedAt.current >= focusRefreshInterval) void load();
    };
    const timer = window.setInterval(updateClock, 15_000);
    window.addEventListener('focus', onFocus);
    return () => {
      latestRequest.current += 1;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  const kpis = analytics?.kpis;
  const taskList = analytics?.followUps;
  const neglectedLeads = analytics?.aiInsights?.neglectedLeads ?? [];
  const changeFilter = (key: string, value: string) => setFilters((previous) => {
    const next = new URLSearchParams(previous);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  });
  const metricCards = kpis ? [
    { label: 'Total leads', value: number.format(kpis.totalLeads), hint: `${number.format(kpis.newLeads)} new · ${number.format(kpis.activeLeads)} active`, icon: UsersRound, tone: 'bg-teal-50 text-teal-800', to: leadLink() },
    { label: 'High-priority leads', value: number.format(kpis.highPriorityLeads), hint: 'Marked high priority', icon: Flag, tone: 'bg-amber-50 text-amber-800', to: leadLink({ priority: 'HIGH' }) },
    { label: 'Upcoming site visits', value: number.format(kpis.upcomingSiteVisits), hint: `${number.format(kpis.completedSiteVisits)} completed`, icon: CalendarClock, tone: 'bg-sky-50 text-sky-800', to: '/site-visits' },
    { label: 'Overdue follow-ups', value: number.format(kpis.overdueTasks), hint: `${number.format(kpis.pendingTasks)} pending tasks`, icon: Clock3, tone: 'bg-rose-50 text-rose-800', to: '/tasks' },
    { label: 'Avg. first response', value: responseTime(kpis.avgFirstResponseMinutes), hint: `${number.format(kpis.respondedLeadCount)} leads with a reply`, icon: Timer, tone: 'bg-violet-50 text-violet-800' },
    { label: 'Conversion rate', value: `${number.format(kpis.conversionRate)}%`, hint: `${number.format(kpis.bookedLeads)} booked`, icon: Target, tone: 'bg-indigo-50 text-indigo-800', to: leadLink({ stage: 'BOOKED' }) },
  ] : [];

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="relative isolate overflow-hidden rounded-2xl bg-slate-950 px-5 py-6 text-white sm:px-8 sm:py-8">
        <div aria-hidden className="dashboard-header-art pointer-events-none absolute inset-0 -z-10" />
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="break-words text-3xl font-semibold tracking-tight sm:text-4xl">{greeting}{firstName ? `, ${firstName}` : ''}.</h1>
            <p className="mt-2 text-sm text-teal-50/85">Your pipeline, follow-ups, and team activity.</p>
          </div>
          <span className="inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white/10 px-3 py-2 text-sm font-medium text-white">
            <CalendarDays size={16} aria-hidden /> {reportDate}
          </span>
        </div>
      </header>

      <details className="card" open={Boolean(query) || undefined}>
        <summary className="cursor-pointer text-sm font-semibold text-slate-800">Dashboard filters {query && '· Active'}</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <label className="text-xs font-medium">Start date (UTC)<input type="date" className="field mt-1" max={endDate || undefined} value={startDate} onChange={(event) => changeFilter('startDate', event.target.value)} /></label>
          <label className="text-xs font-medium">End date (UTC)<input type="date" className="field mt-1" min={startDate || undefined} value={endDate} onChange={(event) => changeFilter('endDate', event.target.value)} /></label>
          {user?.role === 'MANAGER' && <label className="text-xs font-medium">Lead owner<select className="field mt-1" value={filters.get('ownerId') ?? ''} onChange={(event) => changeFilter('ownerId', event.target.value)}><option value="">All owners</option>{analytics?.filterOptions?.agents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>}
          <label className="text-xs font-medium">Location<select className="field mt-1" value={filters.get('location') ?? ''} onChange={(event) => changeFilter('location', event.target.value)}><option value="">All locations</option>{analytics?.filterOptions?.locations.map((location) => <option key={location}>{location}</option>)}</select></label>
          <label className="text-xs font-medium">Project or property<select className="field mt-1" value={filters.get('propertyId') ?? ''} onChange={(event) => changeFilter('propertyId', event.target.value)}><option value="">All properties</option>{analytics?.filterOptions?.properties.map(({ id, title, projectName }) => <option key={id} value={id}>{projectName} · {title}</option>)}</select></label>
        </div>
        {query && <button type="button" className="button-secondary mt-3" onClick={() => setFilters({})}>Clear dashboard filters</button>}
      </details>

      {error && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
        <p className="flex items-start gap-2"><AlertCircle size={18} className="shrink-0" aria-hidden />{error}{analytics ? ' Showing the last loaded data.' : ''}</p>
        <button type="button" disabled={now.getTime() < retryAt.current} onClick={() => void load()} className="button-secondary border-amber-300 text-amber-900 hover:bg-amber-100">
          <RefreshCw size={14} aria-hidden /> {now.getTime() < retryAt.current ? 'Retry available shortly' : 'Retry'}
        </button>
      </div>}
      {isLoading && !analytics && <LoadingState label="Loading dashboard" />}

      {analytics && taskList && <>
        <section aria-label="Key metrics" className="grid gap-3 min-[380px]:grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6">
          {metricCards.map(({ label, value, hint, icon: Icon, tone, to }) => {
            const body = <>
              <div className="flex items-start justify-between gap-2">
                <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${tone}`}><Icon size={17} aria-hidden /></span>
                {to && <ArrowUpRight size={15} aria-hidden className="text-slate-500 transition group-hover:text-teal-800" />}
              </div>
              <p className="mt-3 text-xs font-medium text-slate-600">{label}</p>
              <p className="mt-1 text-[1.65rem] leading-tight font-semibold tracking-tight text-slate-950 tabular-nums">{value}</p>
              <p className="mt-1 text-xs text-slate-500">{hint}</p>
            </>;
            const style = 'group block min-w-0 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm shadow-slate-200/40';
            return to ? <Link key={label} to={to} className={`${style} transition hover:border-teal-500 focus-visible:outline-2 focus-visible:outline-teal-700`}>{body}</Link>
              : <article key={label} className={style}>{body}</article>;
          })}
        </section>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <LeadActivityChart trends={analytics.conversion.trends} today={now} startDate={startDate} endDate={endDate} />
          <CommunicationMix totals={analytics.communications.totals} />
        </div>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <CommunicationTrend trends={analytics.communications.trends ?? []} today={now} startDate={startDate} endDate={endDate} />
          <section className="card" aria-label="Leads needing attention">
            <h2 className="font-semibold text-slate-950">Leads needing attention</h2>
            <p className="mt-1 text-xs text-slate-600">Suggested follow-ups based on CRM activity.</p>
            {neglectedLeads.length ? <ul className="mt-3 divide-y divide-slate-200">
              {neglectedLeads.map((lead) => <li key={lead.leadId} className="py-2 text-sm">
                <Link className="font-semibold text-teal-800 hover:underline" to={`/leads/${lead.leadId}`}>{lead.fullName}</Link>
                <p className="text-slate-600">{lead.reason}. Review the timeline and plan a follow-up.</p>
              </li>)}
            </ul> : <p className="mt-3 text-sm text-slate-600">No leads need a follow-up in this cohort.</p>}
          </section>
        </div>

        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <BarBreakdown title="Lead pipeline" description="Current leads by stage" rows={analytics.funnel.map(({ stage, count }) => ({
            label: displayStage(stage), count, to: leadLink({ stage }),
          }))} />
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
            <WorkList title="Overdue follow-ups" icon={<Clock3 size={18} />} empty="No overdue follow-ups." action={{ label: 'Tasks', to: '/tasks' }}>
              {taskList.overdueTasks.map((task) => <WorkItem key={task.id} title={task.title} to={`/tasks?taskId=${task.id}`} detail={[task.lead?.fullName, task.assignedTo?.name].filter(Boolean).join(' · ')} date={task.dueAt} format={dateFormat} />)}
            </WorkList>
            <WorkList title="Upcoming tasks" icon={<CheckCircle2 size={18} />} empty="No upcoming tasks." action={{ label: 'Tasks', to: '/tasks' }}>
              {taskList.upcomingTasks.slice(0, 5).map((task) => <WorkItem key={task.id} title={task.title} to={`/tasks?taskId=${task.id}`} detail={task.lead?.fullName} date={task.dueAt} format={dateFormat} />)}
            </WorkList>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <BarBreakdown title="Lead sources" rows={analytics.leadsBySource.map(({ source, count }) => ({ label: displayStage(source), count, to: leadLink({ source }) }))} />
          <BarBreakdown title="Lead locations" rows={analytics.leadsByLocation.map(({ location, count }) => ({
            label: location, count, to: leadLink(location === 'Unspecified' ? { locationMissing: 'true' } : { location, locationExact: 'true' }),
          }))} />
        </div>

        <section className="card min-w-0" aria-labelledby="dashboard-team">
          <h2 id="dashboard-team" className="font-semibold tracking-tight text-slate-950">Agent performance</h2>
          {analytics.agentPerformance.length ? <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Agent performance table">
            <table className="crm-table w-full min-w-[590px] text-left text-sm">
              <thead className="bg-slate-50 text-slate-600"><tr>{['Owner', 'Leads', 'Contacted', 'Completed visits', 'Bookings', 'Overdue tasks'].map((label) => <th key={label} scope="col" className="p-3 font-medium">{label}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">{analytics.agentPerformance.map((agent) => <tr key={agent.agentId}>
                <th scope="row" className="p-3 font-medium"><Link className="text-teal-800 hover:underline" to={leadLink({ ownerId: agent.agentId })}>{agent.name}</Link></th>
                {[agent.leadsAssigned, agent.leadsContacted, agent.completedSiteVisits, agent.bookingsAchieved, agent.overdueTasks].map((count, index) => <td key={index} className="p-3 tabular-nums">{number.format(count)}</td>)}
              </tr>)}</tbody>
            </table>
          </div> : <p className="mt-3 text-sm text-slate-600">No agent performance data available.</p>}
        </section>

        <div className="grid gap-4 md:grid-cols-2">
          <WorkList title="Recent activity" empty="No recent activities.">
            {taskList.recentActivities.slice(0, 5).map((activity) => <WorkItem key={activity.id} title={activity.title}
              detail={[activity.lead?.fullName, activity.description || displayStage(activity.type)].filter(Boolean).join(' · ')} date={activity.createdAt} format={dateFormat} />)}
          </WorkList>
          <WorkList title="Upcoming site visits" icon={<CalendarClock size={18} />} empty="No upcoming visits." action={{ label: 'Site visits', to: '/site-visits' }}>
            {taskList.upcomingSiteVisits.slice(0, 5).map((visit) => <WorkItem key={visit.id} title={visit.lead?.fullName ?? 'View visit'} to={`/site-visits?visitId=${visit.id}`}
              detail={visit.property?.title ?? 'Property not linked'} date={visit.scheduledAt} format={dateFormat} />)}
          </WorkList>
        </div>
      </>}
    </div>
  );
}

function BarBreakdown({ title, description, rows }: { title: string; description?: string; rows: Array<{ label: string; count: number; to: string }> }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return <section className="card min-w-0" aria-label={title}>
    <h2 className="font-semibold tracking-tight text-slate-950">{title}</h2>
    {description && <p className="mt-1 text-xs text-slate-500">{description}</p>}
    {rows.some(({ count }) => count > 0) ? <ul className="mt-4 space-y-1">
      {rows.map(({ label, count, to }) => <li key={to}>
        <Link to={to} className="group grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-1 py-1.5 text-sm text-slate-700 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700 sm:gap-3">
          <span className="break-words group-hover:text-teal-800">{label}</span>
          <span className="h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden><span className="block h-full rounded-full bg-teal-700" style={{ width: `${count / max * 100}%` }} /></span>
          <strong className="min-w-6 text-right font-semibold tabular-nums text-slate-950">{number.format(count)}</strong>
        </Link>
      </li>)}
    </ul> : <p className="mt-4 text-sm text-slate-600">No leads to show.</p>}
  </section>;
}

function WorkList({ title, icon, empty, action, children }: { title: string; icon?: ReactNode; empty: string; action?: { label: string; to: string }; children: ReactNode[] }) {
  return <section className="card min-w-0" aria-label={title}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h2 className="flex items-center gap-2 font-semibold tracking-tight text-slate-950">{icon && <span aria-hidden className="text-teal-700">{icon}</span>}{title}</h2>
      {action && <Link className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline" to={action.to}>{action.label}<ArrowUpRight size={13} aria-hidden /></Link>}
    </div>
    {children.length ? <ul className="divide-y divide-slate-100">{children}</ul> : <EmptyState title={empty} description="" />}
  </section>;
}

function WorkItem({ title, to, detail, date, format }: { title: string; to?: string; detail?: string; date: string; format: Intl.DateTimeFormat }) {
  return <li className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2.5 text-sm">
    <div className="min-w-0 flex-1 basis-32 break-words">
      {to ? <Link to={to} className="font-medium text-teal-800 hover:underline">{title}</Link> : <p className="font-medium text-slate-900">{title}</p>}
      {detail && <p className="mt-0.5 line-clamp-2 text-xs text-slate-600">{detail}</p>}
    </div>
    <time className="shrink-0 text-xs text-slate-600" dateTime={date}>{format.format(new Date(date))}</time>
  </li>;
}
