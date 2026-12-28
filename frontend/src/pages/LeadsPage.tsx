import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Filter, Plus, Search } from 'lucide-react';
import { ApiError, crmApi } from '../services/api/client';
import { useAuth } from '../contexts/AuthContext';
import type { Lead, LeadInput } from '../types/api';
import { LoadingState } from '../components/ui/LoadingState';
import { EmptyState } from '../components/ui/EmptyState';
import { LeadFormModal } from '../components/leads/LeadFormModal';

const stages = ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPERTY_SHORTLISTED', 'SITE_VISIT_SCHEDULED', 'SITE_VISIT_COMPLETED', 'NEGOTIATION', 'BOOKED', 'ON_HOLD', 'FUTURE_PROSPECT', 'NOT_INTERESTED', 'LOST'];
const priorities = ['LOW', 'MEDIUM', 'HIGH'];
const sources = ['PORTAL', 'WHATSAPP', 'SMS', 'CALL', 'EMAIL', 'WEBSITE', 'REFERRAL', 'SOCIAL', 'OTHER'];
const label = (value?: string | null) => value ? value.replaceAll('_', ' ') : '—';

export function LeadsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [search, setSearch] = useState(params.get('search') || '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalLead, setModalLead] = useState<Lead | null | undefined>(undefined);
  const [assignedToMe, setAssignedToMe] = useState(false);

  const load = async () => {
    setLoading(true); setError('');
    try {
      const query = new URLSearchParams({ limit: '20', page: params.get('page') || '1', sortBy: 'createdAt', sortOrder: 'desc' });
      ['search', 'stage', 'source', 'priority', 'location'].forEach((key) => { const value = params.get(key); if (value) query.set(key, value); });
      if (assignedToMe && user) query.set('ownerId', user.id);
      const result = await crmApi.listLeads(query.toString());
      setLeads(result.data); setPagination(result.pagination || { page: 1, limit: 20, total: result.data.length, totalPages: 1 });
    } catch (cause) { setError(cause instanceof ApiError ? cause.message : 'Unable to load leads.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [params, assignedToMe, user?.id]);

  const submitSearch = (event: React.FormEvent) => { event.preventDefault(); const next = new URLSearchParams(params); search ? next.set('search', search) : next.delete('search'); next.delete('page'); setParams(next); };
  const setFilter = (key: string, value: string) => { const next = new URLSearchParams(params); value ? next.set(key, value) : next.delete(key); next.delete('page'); setParams(next); };
  const saved = async (_lead: Lead, _input: LeadInput) => { setModalLead(undefined); await load(); };

  return <div className="space-y-6">
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><p className="eyebrow">Pipeline</p><h1 className="page-title">Leads</h1><p className="mt-2 text-sm text-slate-500">Search, qualify, and manage your organization’s customer relationships.</p></div><button className="button-primary" onClick={() => setModalLead(null)}><Plus size={17} /> New lead</button></div>
    <div className="card space-y-4"><form onSubmit={submitSearch} className="flex flex-col gap-3 md:flex-row"><div className="relative flex-1"><Search className="absolute left-3 top-3 text-slate-400" size={17} /><input className="field pl-10" placeholder="Search name, phone, or email" value={search} onChange={(event) => setSearch(event.target.value)} /></div><button className="button-secondary" type="submit">Search</button><label className="flex items-center gap-2 px-2 text-sm text-slate-600"><input type="checkbox" checked={assignedToMe} onChange={(event) => setAssignedToMe(event.target.checked)} /> Assigned to me</label></form><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><select className="field" value={params.get('stage') || ''} onChange={(e) => setFilter('stage', e.target.value)}><option value="">All stages</option>{stages.map((item) => <option key={item}>{item}</option>)}</select><select className="field" value={params.get('source') || ''} onChange={(e) => setFilter('source', e.target.value)}><option value="">All sources</option>{sources.map((item) => <option key={item}>{item}</option>)}</select><select className="field" value={params.get('priority') || ''} onChange={(e) => setFilter('priority', e.target.value)}><option value="">All priorities</option>{priorities.map((item) => <option key={item}>{item}</option>)}</select><input className="field" placeholder="Filter location" value={params.get('location') || ''} onChange={(e) => setFilter('location', e.target.value)} /></div></div>
    {loading ? <div className="card"><LoadingState label="Loading leads" /></div> : error ? <div className="card border-red-200 bg-red-50 text-sm text-red-700">{error}</div> : leads.length === 0 ? <div className="card"><EmptyState title="No leads found" description="Try changing the search or filters, or create your first lead." icon={<Filter size={26} />} /></div> : <div className="card overflow-hidden p-0"><div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-3">Lead</th><th className="px-5 py-3">Stage</th><th className="px-5 py-3">Source</th><th className="px-5 py-3">Priority</th><th className="px-5 py-3">Assigned agent</th><th className="px-5 py-3">Last activity</th></tr></thead><tbody className="divide-y divide-slate-100">{leads.map((lead) => <tr key={lead.id} className="hover:bg-slate-50"><td className="px-5 py-4"><Link className="font-semibold text-slate-900 hover:text-teal-700" to={`/leads/${lead.id}`}>{lead.fullName}</Link><div className="mt-1 text-xs text-slate-500">{lead.phone}{lead.email ? ` · ${lead.email}` : ''}</div></td><td className="px-5 py-4"><span className="badge">{label(lead.stage)}</span></td><td className="px-5 py-4 text-slate-600">{label(lead.source)}</td><td className="px-5 py-4"><span className={lead.priority === 'HIGH' ? 'badge badge-red' : 'badge'}>{lead.priority}</span></td><td className="px-5 py-4 text-slate-600">{lead.owner?.name || 'Unassigned'}</td><td className="px-5 py-4 text-slate-500">{lead.lastContactAt ? new Date(lead.lastContactAt).toLocaleDateString() : 'No activity yet'}</td></tr>)}</tbody></table></div><div className="flex items-center justify-between border-t border-slate-100 px-5 py-4 text-sm text-slate-500"><span>{pagination.total} lead{pagination.total === 1 ? '' : 's'}</span><div className="flex gap-2"><button className="button-secondary" disabled={pagination.page <= 1} onClick={() => { const next = new URLSearchParams(params); next.set('page', String(pagination.page - 1)); setParams(next); }}>Previous</button><button className="button-secondary" disabled={pagination.page >= pagination.totalPages} onClick={() => { const next = new URLSearchParams(params); next.set('page', String(pagination.page + 1)); setParams(next); }}>Next</button></div></div></div>}
    {modalLead !== undefined && <LeadFormModal lead={modalLead} onClose={() => setModalLead(undefined)} onSaved={saved} />}
  </div>;
}
