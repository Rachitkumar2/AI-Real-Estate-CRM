import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarCheck, CalendarClock, CalendarDays, CalendarRange, CalendarX, MapPin, Plus, RefreshCw, Search } from 'lucide-react';
import { EmptyState } from '../components/ui/EmptyState';
import { MetricCard } from '../components/ui/MetricCard';
import { SiteVisitDialog } from '../components/siteVisits/SiteVisitDialog';
import { VisitRecordPicker, visitDate, visitStatusLabels, visitTime, type VisitChoice } from '../components/siteVisits/VisitFields';
import { useAuth } from '../contexts/AuthContext';
import { crmApi } from '../services/api/client';
import type { Pagination, SiteVisit, SiteVisitSummary, TaskAssignee } from '../types/api';

const metrics = [
  { key: 'total', label: 'Total visits', hint: 'All visit statuses', icon: CalendarRange, tone: 'teal' },
  { key: 'scheduled', label: 'Scheduled', hint: 'Scheduled and rescheduled', icon: CalendarClock, tone: 'blue' },
  { key: 'completed', label: 'Completed', hint: 'Visits marked complete', icon: CalendarCheck, tone: 'teal' },
  { key: 'cancelled', label: 'Cancelled', hint: 'Visits cancelled', icon: CalendarX, tone: 'rose' },
  { key: 'upcoming', label: 'Upcoming', hint: 'Open visits from now onward', icon: MapPin, tone: 'amber' },
  { key: 'today', label: 'Today’s visits', hint: 'All visits on your local date', icon: CalendarDays, tone: 'blue' },
] as const;

const dateBoundary = (day: string, offset = 0) => {
  const local = new Date(`${day}T00:00:00`);
  local.setDate(local.getDate() + offset);
  return local.toISOString();
};

export function SiteVisitsPage() {
  const { user } = useAuth();
  const isManager = user?.role === 'MANAGER';
  const [visits, setVisits] = useState<SiteVisit[]>([]);
  const [assignees, setAssignees] = useState<TaskAssignee[]>([]);
  const [summary, setSummary] = useState<SiteVisitSummary>();
  const [pagination, setPagination] = useState<Pagination>();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [status, setStatus] = useState('');
  const [assignee, setAssignee] = useState('');
  const [property, setProperty] = useState<VisitChoice | null>(null);
  const [from, setFrom] = useState('');
  const [through, setThrough] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [directoryError, setDirectoryError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [pickerRevision, setPickerRevision] = useState(0);
  const [visitParams, setVisitParams] = useSearchParams();
  const visitId = visitParams.get('visitId');
  const [selectedVisit, setDialog] = useState<{ id?: string }>();
  const dialog = selectedVisit ?? (visitId ? { id: visitId } : undefined);
  const closeDialog = () => { setDialog(undefined); if (visitId) setVisitParams({}, { replace: true }); };
  const validRange = !from || !through || from <= through;
  const hasFilters = Boolean(submittedSearch || status || assignee || property || from || through);
  const refresh = () => setRevision((value) => value + 1);

  useEffect(() => {
    if (!validRange) return;
    let current = true;
    setLoading(true);
    setError('');
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const query = new URLSearchParams({
      page: String(page), limit: '20', todayFrom: dayStart.toISOString(), todayBefore: dayEnd.toISOString(),
    });
    if (submittedSearch) query.set('search', submittedSearch);
    if (status) query.set('status', status);
    if (isManager && assignee) query.set('assignedToId', assignee);
    if (property) query.set('propertyId', property.id);
    if (from) query.set('from', dateBoundary(from));
    if (through) query.set('before', dateBoundary(through, 1));
    void crmApi.listSiteVisits(query.toString()).then((result) => {
      if (!current) return;
      setSummary(result.summary);
      if (result.pagination && page > Math.max(1, result.pagination.totalPages)) {
        setPage(Math.max(1, result.pagination.totalPages));
        return;
      }
      setVisits(result.data);
      setPagination(result.pagination);
    }).catch((cause: unknown) => {
      if (current) setError(cause instanceof Error ? cause.message : 'Unable to load site visits.');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [page, submittedSearch, status, assignee, property, from, through, validRange, isManager, revision]);

  useEffect(() => {
    if (!isManager) return;
    let current = true;
    setDirectoryError('');
    void crmApi.listTaskAssignees().then((items) => { if (current) setAssignees(items); })
      .catch((cause: unknown) => {
        if (current) setDirectoryError(cause instanceof Error ? cause.message : 'Unable to load the assignee directory.');
      });
    return () => { current = false; };
  }, [isManager, revision]);

  const clear = () => {
    setSearch(''); setSubmittedSearch(''); setStatus(''); setAssignee(''); setProperty(null);
    setFrom(''); setThrough(''); setPage(1); setPickerRevision((value) => value + 1);
  };

  return <div className="visit-workspace space-y-6">
    <header className="workspace-heading">
      <div>
        <h1 className="page-title">Site Visits</h1>
        <p className="mt-2 text-sm text-slate-500">{isManager ? 'Schedule property visits and track their outcomes.' : 'Review your assigned visits and record outcomes.'}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="button-secondary" onClick={refresh}><RefreshCw size={16} /> Refresh</button>
        {isManager && <button type="button" className="button-primary" onClick={() => setDialog({})}><Plus size={17} /> Schedule visit</button>}
      </div>
    </header>

    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Site visit summary">
      {metrics.map(({ key, label, hint, tone, icon: Icon }) =>
        <MetricCard key={key} label={label} value={summary?.[key] ?? null} hint={hint} tone={tone} icon={<Icon size={20} />} />)}
    </section>
    {directoryError && <div className="card flex flex-wrap items-center justify-between gap-3 text-sm text-red-700" role="alert">
      <p>Assignees could not be loaded. {directoryError}</p><button type="button" className="button-secondary" onClick={refresh}>Retry</button>
    </div>}
    {notice && <p role="status" className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-800">{notice}</p>}

    <section className="card space-y-4" aria-label="Visit filters">
      <form className="flex flex-wrap gap-2" onSubmit={(event) => {
        event.preventDefault(); setSubmittedSearch(search.trim()); setPage(1);
      }}>
        <label className="relative min-w-48 flex-1">
          <span className="sr-only">Search visits</span>
          <Search size={17} className="absolute left-3 top-3.5 text-slate-400" />
          <input className="field pl-10" value={search} maxLength={200} placeholder="Search by lead, property, or notes" onChange={(event) => setSearch(event.target.value)} />
        </label>
        <button type="submit" className="button-secondary">Search</button>
        {(hasFilters || search) && <button type="button" className="button-secondary" onClick={clear}>Clear filters</button>}
      </form>
      <div className="grid items-start gap-4 md:grid-cols-3">
        <div className="space-y-2">
          <label className="block text-sm font-medium">Status
            <select className="field mt-1" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
              <option value="">All statuses</option>
              {Object.entries(visitStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {isManager && <label className="block text-sm font-medium">Assigned agent
            <select className="field mt-1" value={assignee} onChange={(event) => { setAssignee(event.target.value); setPage(1); }}>
              <option value="">All assignees</option>
              {assignees.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>}
        </div>
        <div className="space-y-2">
          <label className="block text-sm font-medium">From date
            <input className="field mt-1" type="date" value={from} max={through || undefined} onChange={(event) => { setFrom(event.target.value); setPage(1); }} />
          </label>
          <label className="block text-sm font-medium">Through date
            <input className="field mt-1" type="date" value={through} min={from || undefined} onChange={(event) => { setThrough(event.target.value); setPage(1); }} />
          </label>
        </div>
        <VisitRecordPicker key={pickerRevision} kind="property" value={property} onChange={(choice) => { setProperty(choice); setPage(1); }} />
      </div>
    </section>

    {!validRange ? <p role="alert" className="card text-sm text-red-700">Choose an end date on or after the start date.</p> : loading ? (
      <section className="card space-y-4" aria-busy="true" aria-label="Loading site visits">
        <p role="status" className="sr-only">Loading site visits</p>
        {[0, 1, 2, 3].map((row) => <div key={row} aria-hidden="true" className="h-10 animate-pulse rounded-lg bg-slate-100" />)}
      </section>
    ) : error ? (
      <div role="alert" className="card flex flex-wrap items-center justify-between gap-3 text-sm text-red-700">
        <p>{error}</p><button type="button" className="button-secondary" onClick={refresh}>Retry</button>
      </div>
    ) : !visits.length ? (
      <div className="card"><EmptyState title={hasFilters ? 'No matching visits' : 'No site visits yet'}
        description={hasFilters ? 'Try a different date range or clear the filters.' : isManager ? 'Schedule a visit for a lead and property.' : 'Visits assigned to you will appear here.'}
        icon={<CalendarDays size={26} />} /></div>
    ) : (
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label="Site visits">
        <div className="overflow-x-auto">
          <table className="crm-table w-full min-w-[1000px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>
              {['Lead', 'Property', 'Assigned agent', 'Date', 'Time', 'Status', 'Reminder', 'Notes', 'Actions'].map((label) => <th scope="col" className="px-4 py-3" key={label}>{label}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">{visits.map((visit) => <tr key={visit.id} className="align-top hover:bg-slate-50">
              <td className="px-4 py-4">{visit.lead ? <Link className="font-medium text-teal-700 hover:underline" to={`/leads/${visit.lead.id}`}>{visit.lead.fullName}</Link> : '—'}</td>
              <td className="px-4 py-4">{visit.property ? <Link className="font-medium text-teal-700 hover:underline" to={`/properties/${visit.property.id}`}>{visit.property.title}</Link> : '—'}</td>
              <td className="px-4 py-4">{visit.assignedTo?.name ?? 'Unassigned'}</td>
              <td className="whitespace-nowrap px-4 py-4"><time dateTime={visit.scheduledAt}>{visitDate(visit.scheduledAt)}</time></td>
              <td className="whitespace-nowrap px-4 py-4"><time dateTime={visit.scheduledAt}>{visitTime(visit.scheduledAt)}</time></td>
              <td className="px-4 py-4"><span className={visit.status === 'CANCELLED' || visit.status === 'NO_SHOW' ? 'badge badge-red' : 'badge'}>{visitStatusLabels[visit.status]}</span></td>
              <td className="px-4 py-4">{visit.reminders?.length ? visit.reminders.map((reminder) => {
                const timestamp = reminder.deliveredAt ?? (reminder.failureReason ? reminder.failedAt : reminder.sentAt);
                return <div key={reminder.id} className="mb-2">
                  <span className={reminder.status === 'FAILED' || reminder.status === 'BLOCKED' ? 'badge badge-red' : 'badge'}>
                    {reminder.status === 'SENT' && !reminder.sentAt ? 'ACCEPTED' : reminder.status}
                  </span>
                  <p className="mt-1 text-xs text-slate-500">{reminder.channel}{timestamp && <> · <time dateTime={timestamp}>{visitDate(timestamp)} {visitTime(timestamp)}</time></>}</p>
                  {reminder.failureReason && <p className="mt-1 max-w-48 text-xs text-slate-500">{reminder.failureReason}</p>}
                </div>;
              }) : <span className="text-slate-400">Not due</span>}</td>
              <td className="max-w-56 px-4 py-4 text-slate-600"><p className="line-clamp-2 whitespace-pre-wrap break-words">{visit.customerFeedback || '—'}</p></td>
              <td className="px-4 py-4"><button type="button" className="button-secondary" onClick={() => setDialog({ id: visit.id })}>View details</button></td>
            </tr>)}</tbody>
          </table>
        </div>
        {pagination && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
          <span>Page {pagination.page} of {pagination.totalPages} · {pagination.total} matching</span>
          <div className="flex gap-2">
            <button type="button" className="button-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <button type="button" className="button-secondary" disabled={page >= pagination.totalPages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </div>}
      </section>
    )}

    {dialog && <SiteVisitDialog key={dialog.id ?? 'new'} visitId={dialog.id} isManager={isManager}
      assignees={assignees} onClose={closeDialog} onChanged={(message) => { setNotice(message); refresh(); }} />}
  </div>;
}
