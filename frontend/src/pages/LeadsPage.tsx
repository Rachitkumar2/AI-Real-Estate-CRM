import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Plus, Search, UsersRound } from 'lucide-react';
import { ApiError, crmApi, settingsApi } from '../services/api/client';
import { useAuth } from '../contexts/AuthContext';
import type { Lead, TeamMember } from '../types/api';
import { LoadingState } from '../components/ui/LoadingState';
import { EmptyState } from '../components/ui/EmptyState';
import { LeadFormModal } from '../components/leads/LeadFormModal';
import { EnquiryLinkActions } from '../components/leads/EnquiryLinkActions';

const stages = ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPERTY_SHORTLISTED', 'SITE_VISIT_SCHEDULED', 'SITE_VISIT_COMPLETED', 'NEGOTIATION', 'BOOKED', 'ON_HOLD', 'FUTURE_PROSPECT', 'NOT_INTERESTED', 'LOST'];
const priorities = ['LOW', 'MEDIUM', 'HIGH'];
const relatedFilters = ['source', 'location', 'locationExact', 'locationMissing', 'propertyId', 'startDate', 'endDate', 'dueBefore', 'dueAfter'];
const queryFilters = ['search', 'stage', 'priority', 'ownerId', ...relatedFilters];
const paginationDefault = { page: 1, limit: 20, total: 0, totalPages: 1 };

const label = (value?: string | null) => {
  if (!value) return '—';
  if (value === 'WHATSAPP') return 'WhatsApp';
  if (value === 'SMS') return value;
  return value.toLowerCase().replaceAll('_', ' ').replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());
};

export function LeadsPage() {
  const { user, organization } = useAuth();
  const [params, setParams] = useSearchParams();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [pagination, setPagination] = useState(paginationDefault);
  const committedSearch = params.get('search') ?? '';
  const [search, setSearch] = useState(committedSearch);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [addingLead, setAddingLead] = useState(false);
  const [agents, setAgents] = useState<TeamMember[]>([]);
  const [agentsError, setAgentsError] = useState(false);
  const requestId = useRef(0);
  const isManager = user?.role === 'MANAGER';
  const owner = params.get('ownerId') ?? '';
  const hasRelatedFilters = ['locationExact', 'locationMissing', 'propertyId', 'startDate', 'endDate'].some((key) => params.has(key))
    || (!params.has('due') && (params.has('dueBefore') || params.has('dueAfter'))) || (!isManager && Boolean(owner && owner !== user?.id));
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: organization?.timezone });

  useEffect(() => {
    setSearch(committedSearch);
  }, [committedSearch]);

  useEffect(() => {
    if (!isManager) return;
    let active = true;
    setAgentsError(false);
    void settingsApi.listUsers().then((members) => {
      if (active) setAgents(members.filter((member) => member.isActive));
    }).catch(() => {
      if (active) setAgentsError(true);
    });
    return () => { active = false; };
  }, [isManager, organization?.id]);

  const load = useCallback(async (signal?: AbortSignal) => {
    const request = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ limit: '20', page: params.get('page') || '1', sortBy: 'createdAt', sortOrder: 'desc' });
      for (const key of queryFilters) {
        const value = params.get(key);
        if (value) query.set(key, value);
      }
      const result = await crmApi.listLeads(query.toString(), signal);
      if (request !== requestId.current || signal?.aborted) return;
      setLeads(result.data);
      setPagination(result.pagination ?? { ...paginationDefault, total: result.data.length });
    } catch (cause) {
      if (request !== requestId.current || signal?.aborted) return;
      const message = cause instanceof ApiError ? cause.message : '';
      setError(/column .* does not exist in the current database/i.test(message)
        ? 'Leads are temporarily unavailable because the database is missing a required CRM update. Please try again after the database update is applied.'
        : cause instanceof ApiError && cause.status >= 500
          ? 'The CRM could not load leads right now. Please try again.'
          : message || 'Unable to load leads.');
    } finally {
      if (request === requestId.current && !signal?.aborted) setLoading(false);
    }
  }, [params]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      requestId.current += 1;
      controller.abort();
    };
  }, [load]);

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('page');
    setParams(next);
  };
  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilter('search', search.trim());
  };
  const clearRelatedFilters = () => {
    const next = new URLSearchParams(params);
    for (const key of [...relatedFilters, 'due', 'page']) next.delete(key);
    if (!isManager && owner !== user?.id) next.delete('ownerId');
    setParams(next);
  };
  const changeDue = (value: string) => {
    const next = new URLSearchParams(params);
    for (const key of ['due', 'dueBefore', 'dueAfter', 'page']) next.delete(key);
    const now = new Date();
    if (value) next.set('due', value);
    if (value === 'overdue') next.set('dueBefore', now.toISOString());
    if (value === 'upcoming') next.set('dueAfter', now.toISOString());
    if (value === 'today') {
      const start = new Date(now); start.setHours(0, 0, 0, 0);
      const end = new Date(now); end.setHours(23, 59, 59, 999);
      next.set('dueAfter', start.toISOString()); next.set('dueBefore', end.toISOString());
    }
    setParams(next);
  };

  return <div className="leads-workspace space-y-5">
    <header className="workspace-heading">
      <h1 className="page-title">Leads</h1>
      <div className="flex flex-wrap items-start gap-2">
        <EnquiryLinkActions key={organization?.id} canEnable={isManager} />
        <button className="button-primary" type="button" onClick={() => setAddingLead(true)}><Plus size={17} aria-hidden /> New lead</button>
      </div>
    </header>

    <section className="card space-y-3 p-3! sm:p-4!" aria-label="Lead filters">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
        <form onSubmit={submitSearch} className="flex min-w-0 grow items-stretch gap-2">
          <div className="relative min-w-0 grow">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} aria-hidden />
            <input className="field pl-9" aria-label="Search leads" placeholder="Name, phone, or email" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <button className="button-secondary" type="submit">Search</button>
        </form>
        <div className="grid min-w-0 gap-2 min-[360px]:grid-cols-2 sm:grid-cols-3 xl:flex xl:flex-wrap">
          <select className="field xl:w-40" aria-label="Filter by stage" value={params.get('stage') ?? ''} onChange={(event) => setFilter('stage', event.target.value)}>
            <option value="">All stages</option>
            {stages.map((item) => <option key={item} value={item}>{label(item)}</option>)}
          </select>
          <select className="field xl:w-36" aria-label="Filter by priority" value={params.get('priority') ?? ''} onChange={(event) => setFilter('priority', event.target.value)}>
            <option value="">All priorities</option>
            {priorities.map((item) => <option key={item} value={item}>{label(item)}</option>)}
          </select>
          {isManager ? <select className="field xl:w-44" aria-label="Filter by assigned agent" value={owner} onChange={(event) => setFilter('ownerId', event.target.value)}>
            <option value="">All assignees</option>
            {user && <option value={user.id}>Assigned to me</option>}
            {agents.filter((agent) => agent.id !== user?.id).map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
            {owner && owner !== user?.id && !agents.some((agent) => agent.id === owner) && <option value={owner}>Selected assignee</option>}
          </select> : user && <label className="flex items-center gap-2 px-1 text-sm font-medium text-slate-700">
            <input type="checkbox" checked={owner === user.id} onChange={(event) => setFilter('ownerId', event.target.checked ? user.id : '')} /> Assigned to me
          </label>}
        </div>
      </div>
      <details className="border-t border-slate-100 pt-2" open={Boolean(params.get('source') || params.get('location') || params.get('due')) || undefined}>
        <summary className="cursor-pointer text-xs font-semibold text-teal-800">More lead filters</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <select className="field" aria-label="Filter by source" value={params.get('source') ?? ''} onChange={(event) => setFilter('source', event.target.value)}>
            <option value="">All sources</option>{['PUBLIC_ENQUIRY', 'PORTAL', 'WEBSITE', 'REFERRAL', 'SOCIAL', 'WHATSAPP', 'EMAIL', 'SMS', 'CALL', 'OTHER'].map((source) => <option key={source} value={source}>{label(source)}</option>)}
          </select>
          <form onSubmit={(event) => {
            event.preventDefault();
            const value = String(new FormData(event.currentTarget).get('location') ?? '').trim();
            const next = new URLSearchParams(params);
            for (const key of ['location', 'locationExact', 'locationMissing', 'page']) next.delete(key);
            if (value) next.set('location', value);
            setParams(next);
          }} className="flex gap-2"><input key={params.get('location')} className="field" name="location" aria-label="Filter by location" placeholder="Location" defaultValue={params.get('location') ?? ''} /><button type="submit" className="button-secondary">Apply</button></form>
          <select className="field" aria-label="Filter by due date" value={params.get('due') ?? ''} onChange={(event) => changeDue(event.target.value)}>
            <option value="">All follow-ups</option><option value="overdue">Overdue</option><option value="today">Due today (device time)</option><option value="upcoming">Upcoming</option>
          </select>
        </div>
      </details>
      {hasRelatedFilters && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-xs text-slate-600">
        <span>Showing a filtered view from a link.</span>
        <button type="button" onClick={clearRelatedFilters} className="font-semibold text-teal-800 hover:underline">Clear link filters</button>
      </div>}
      {agentsError && <p className="text-xs text-amber-800" role="status">Team assignees couldn’t be loaded.</p>}
    </section>

    {loading ? <div className="card"><LoadingState label="Loading leads" /></div> :
      error ? <div className="card border-rose-200 bg-rose-50 text-sm text-rose-800" role="alert">
        <p className="font-semibold">Leads couldn’t be loaded</p><p className="mt-1">{error}</p>
        <button type="button" className="button-secondary mt-3" onClick={() => void load()}>Try again</button>
      </div> : leads.length === 0 ? <div className="card"><EmptyState title="No leads found" description="Adjust your search or filters, or create a lead." icon={<UsersRound size={24} />} /></div> :
      <section className="card overflow-hidden p-0" aria-label="Lead results">
        <div className="min-w-0 md:overflow-x-auto">
          <table className="lead-table crm-table w-full text-left text-sm md:min-w-[740px]">
            <thead><tr>{['Lead', 'Stage', 'Source', 'Priority', 'Assigned agent', 'Last activity'].map((field) => <th key={field} scope="col" className="px-4 py-3">{field}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">{leads.map((lead) => <tr key={lead.id}>
              <td className="md:px-4 md:py-3.5">
                <div className="flex min-w-0 items-start gap-3">
                  <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-teal-50 text-xs font-semibold text-teal-800">{lead.fullName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>
                  <div className="min-w-0 break-words">
                    <Link className="font-semibold text-slate-950 hover:text-teal-800 hover:underline" to={`/leads/${lead.id}`}>{lead.fullName}</Link>
                    {Boolean(lead.phone || lead.email) && <div className="mt-0.5 text-xs text-slate-600">{[lead.phone, lead.email].filter(Boolean).join(' · ')}</div>}
                  </div>
                </div>
              </td>
              <td className="md:px-4 md:py-3.5"><span className="lead-cell-label">Stage</span><span className={`badge ${lead.stage === 'BOOKED' || lead.stage === 'QUALIFIED' ? 'badge-green' : ''}`}>{label(lead.stage)}</span></td>
              <td className="md:px-4 md:py-3.5"><span className="lead-cell-label">Source</span>{label(lead.source)}</td>
              <td className="md:px-4 md:py-3.5"><span className="lead-cell-label">Priority</span><span className={`badge ${lead.priority === 'HIGH' ? 'badge-red' : lead.priority === 'MEDIUM' ? 'badge-amber' : ''}`}>{label(lead.priority)}</span></td>
              <td className="md:px-4 md:py-3.5"><span className="lead-cell-label">Assigned agent</span>{lead.owner?.name ?? 'Unassigned'}</td>
              <td className="md:px-4 md:py-3.5"><span className="lead-cell-label">Last activity</span>{lead.lastContactAt ? <time dateTime={lead.lastContactAt}>{date.format(new Date(lead.lastContactAt))}</time> : '—'}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/60 px-4 py-3 text-xs text-slate-600">
          <span>{pagination.total} {pagination.total === 1 ? 'lead' : 'leads'} · Page {pagination.page} of {pagination.totalPages}</span>
          <div className="flex gap-2">
            <button type="button" className="button-secondary px-2.5! py-1.5! text-xs!" disabled={pagination.page <= 1} onClick={() => { const next = new URLSearchParams(params); next.set('page', String(pagination.page - 1)); setParams(next); }}><ChevronLeft size={14} aria-hidden /> Previous</button>
            <button type="button" className="button-secondary px-2.5! py-1.5! text-xs!" disabled={pagination.page >= pagination.totalPages} onClick={() => { const next = new URLSearchParams(params); next.set('page', String(pagination.page + 1)); setParams(next); }}>Next <ChevronRight size={14} aria-hidden /></button>
          </div>
        </div>
      </section>}
    {addingLead && <LeadFormModal lead={null} onClose={() => setAddingLead(false)} onSaved={async () => { setAddingLead(false); await load(); }} />}
  </div>;
}
