import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Mail, Pencil, Plus } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { LeadAIPanel } from '../components/ai/LeadAIPanel';
import { LeadContactActions } from '../components/leads/LeadContactActions';
import { LeadFormModal } from '../components/leads/LeadFormModal';
import { LeadTimeline, type WorkRecord } from '../components/leads/LeadTimeline';
import { LeadManagementControls } from '../components/leads/LeadManagementControls';
import { SiteVisitDialog } from '../components/siteVisits/SiteVisitDialog';
import { TaskDialog } from '../components/tasks/TaskDialog';
import { LoadingState } from '../components/ui/LoadingState';
import { useAuth } from '../contexts/AuthContext';
import { ApiError, crmApi } from '../services/api/client';
import type { Lead, LeadPropertyLink, Property, PropertyMatch, TaskAssignee, TimelineEntry } from '../types/api';
import { inboxLink } from '../utils/inboxLink';

const stages = ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPERTY_SHORTLISTED', 'SITE_VISIT_SCHEDULED', 'SITE_VISIT_COMPLETED', 'NEGOTIATION', 'BOOKED', 'ON_HOLD', 'FUTURE_PROSPECT', 'NOT_INTERESTED', 'LOST'];
const label = (value?: string | null) => value ? value.toLowerCase().replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase()) : '—';
const errorMessage = (cause: unknown, fallback: string) => cause instanceof ApiError ? cause.message : fallback;

export function LeadDetailPage() {
  const { id = '' } = useParams();
  return <LeadWorkspace key={id} id={id} />;
}

function LeadWorkspace({ id }: { id: string }) {
  const { user, organization } = useAuth();
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: organization?.timezone });
  const isManager = user?.role === 'MANAGER';
  const [lead, setLead] = useState<Lead>();
  const [profileError, setProfileError] = useState('');
  const [profileLoading, setProfileLoading] = useState(true);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [properties, setProperties] = useState<LeadPropertyLink[]>([]);
  const [matches, setMatches] = useState<PropertyMatch[]>([]);
  const [timelineError, setTimelineError] = useState('');
  const [propertyError, setPropertyError] = useState('');
  const [matchError, setMatchError] = useState('');
  const [activityLoading, setActivityLoading] = useState(true);
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [workRecord, setWorkRecord] = useState<WorkRecord>();
  const [addingTask, setAddingTask] = useState(false);
  const [assignees, setAssignees] = useState<TaskAssignee[]>([]);
  const activityRequest = useRef(0);
  const matchRequest = useRef(0);

  const loadProfile = useCallback(async () => {
    setProfileError('');
    try {
      setLead(await crmApi.getLead(id));
      return true;
    } catch (cause) {
      const fallback = 'Unable to load this lead.';
      setProfileError(cause instanceof ApiError && cause.status === 404 ? 'This lead is unavailable in your workspace.' : errorMessage(cause, fallback));
      return false;
    } finally {
      setProfileLoading(false);
    }
  }, [id]);

  const loadActivity = useCallback(async (quiet = false) => {
    const request = ++activityRequest.current;
    if (!quiet) {
      setActivityLoading(true);
      setTimelineError('');
      setPropertyError('');
    }
    const [activities, links] = await Promise.allSettled([crmApi.getLeadTimeline(id), crmApi.getLeadProperties(id)]);
    if (request !== activityRequest.current) return;
    if (activities.status === 'fulfilled') { setTimeline(activities.value); setTimelineError(''); }
    else if (!quiet) setTimelineError(errorMessage(activities.reason, 'Unable to load lead activity.'));
    if (links.status === 'fulfilled') { setProperties(links.value); setPropertyError(''); }
    else if (!quiet) setPropertyError(errorMessage(links.reason, 'Unable to load associated properties.'));
    setActivityLoading(false);
  }, [id]);

  const loadMatches = useCallback(async () => {
    const request = ++matchRequest.current;
    setMatchesLoading(true);
    setMatchError('');
    try {
      const result = await crmApi.matchLeadProperties(id, true);
      if (request === matchRequest.current) setMatches(result.matches);
    } catch (cause) {
      if (request === matchRequest.current) {
        setMatches([]);
        setMatchError(errorMessage(cause, 'Unable to load property recommendations.'));
      }
    } finally {
      if (request === matchRequest.current) setMatchesLoading(false);
    }
  }, [id]);

  const refresh = useCallback(async () => {
    if (await loadProfile()) await Promise.all([loadActivity(), loadMatches()]);
  }, [loadActivity, loadMatches, loadProfile]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') void loadActivity(true); };
    const timer = window.setInterval(tick, 15_000);
    window.addEventListener('focus', tick);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick); };
  }, [loadActivity]);

  useEffect(() => {
    if (!isManager || (!workRecord && !addingTask) || assignees.length) return;
    let current = true;
    void crmApi.listTaskAssignees()
      .then((result) => { if (current) setAssignees(result); })
      .catch(() => { if (current) setNotice('Unable to load the assignee list.'); });
    return () => { current = false; };
  }, [isManager, workRecord, addingTask, assignees.length]);

  if (profileLoading) return <LoadingState label="Loading customer profile" />;
  if (!lead) return <div className="lead-detail space-y-4">
    <Link to="/leads" className="button-secondary"><ArrowLeft size={16} /> Back to leads</Link>
    <p role="alert" className="card text-sm text-red-700">{profileError || 'Lead not found.'}</p>
    <button type="button" className="button-secondary" onClick={() => { setProfileLoading(true); void refresh(); }}>Retry</button>
  </div>;

  const closeWork = () => setWorkRecord(undefined);
  const workChanged = (message: string) => { setNotice(message); void loadActivity(); };
  const refreshActivity = () => { void loadActivity(); };
  const now = Date.now();
  const latestEvent = timeline.find((entry) => Date.parse(entry.timestamp) <= now);
  const lastActivity = Math.max(Date.parse(latestEvent?.timestamp ?? lead.createdAt), Date.parse(lead.lastContactAt ?? lead.createdAt));
  const leadCreatedAt = Date.parse(lead.createdAt);
  const firstResponse = [...timeline].reverse().find((entry) => Date.parse(entry.timestamp) >= leadCreatedAt && (
    entry.kind === 'COMMUNICATION' && entry.data.direction === 'OUTBOUND' && entry.data.providerMessageId && ['SENT', 'DELIVERED', 'READ'].includes(entry.data.status ?? '')
    || entry.kind === 'CALL' && entry.data.direction === 'OUTBOUND' && entry.data.providerCallId && ['ANSWERED', 'COMPLETED'].includes(entry.data.status ?? '')
  ));
  const updateProfile = (updated: Lead) => setLead((current) => current ? { ...current, ...updated } : updated);

  return <div className="lead-detail space-y-4">
    <header className="card space-y-3">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs text-slate-500">
        <Link className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-teal-800 hover:underline" to="/leads"><ArrowLeft size={16} /> Back to leads</Link>
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">Lead details</h1>
        <div className="flex flex-wrap items-center gap-2"><LeadContactActions leadId={lead.id} />
          {isManager && <button type="button" className="button-primary px-3! py-2! text-xs!" onClick={() => setAddingTask(true)}><Plus size={15} /> Add task</button>}
        </div>
      </div>
      <LeadLifecycle key={lead.stage} lead={lead} onChanged={(updated) => { updateProfile(updated); setNotice('Lead stage updated.'); refreshActivity(); }} />
    </header>
    <nav aria-label="Customer sections" className="flex flex-wrap gap-x-4 gap-y-2 px-1 text-xs font-semibold text-teal-800 xl:hidden">
      <a href="#lead-overview" className="hover:underline">Overview</a>
      <a href="#lead-activity" className="hover:underline">Activity</a>
      <a href="#lead-lifecycle" className="hover:underline">Lifecycle</a>
      <a href="#lead-ai" className="hover:underline">AI assistance</a>
      <a href="#lead-properties" className="hover:underline">Properties</a>
    </nav>
    {profileError && <p role="alert" className="card text-sm text-red-700">{profileError}</p>}
    {notice && <p role="status" className="rounded-lg bg-teal-50 p-3 text-sm text-teal-800">{notice}</p>}
    <div className="grid items-start gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:grid-cols-[minmax(220px,.8fr)_minmax(0,1.45fr)_minmax(260px,1fr)]">
      <div className="min-w-0 space-y-3">
        <CustomerProfile lead={lead} format={dateFormat} lastActivity={lastActivity} firstResponse={firstResponse?.timestamp} onEdit={() => setEditOpen(true)} />
        {isManager && lead.isDuplicateFlagged && <DuplicateReview lead={lead} onChanged={(updated) => { updateProfile(updated); refreshActivity(); }} />}
        <LeadManagementControls lead={lead} isManager={isManager} onChanged={(updated) => {
          updateProfile(updated);
          refreshActivity();
        }} />
      </div>
      <LeadTimeline leadId={lead.id} entries={timeline} properties={properties} loading={activityLoading}
        error={timelineError} propertyError={propertyError} onRefresh={refreshActivity} onOpenWork={setWorkRecord} />
      <aside className="min-w-0 space-y-3 md:col-span-2 xl:col-span-1">
        <FollowUp lead={lead} format={dateFormat} onChanged={updateProfile} />
        <LeadAIPanel leadId={id} onLeadUpdated={refresh} matchingPropertyIds={new Set(matches.map(({ property }) => property.id))} />
        <RecommendedProperties lead={lead} matches={matches} loading={matchesLoading} error={matchError} onRetry={loadMatches} />
      </aside>
    </div>
    {editOpen && <LeadFormModal lead={lead} onClose={() => setEditOpen(false)} onSaved={async () => {
      setEditOpen(false);
      await refresh();
    }} />}
    {workRecord?.kind === 'TASK' && <TaskDialog key={workRecord.id} taskId={workRecord.id} isManager={isManager}
      userId={user?.id} assignees={assignees} onClose={closeWork} onChanged={workChanged} />}
    {workRecord?.kind === 'SITE_VISIT' && <SiteVisitDialog key={workRecord.id} visitId={workRecord.id} isManager={isManager}
      assignees={assignees} onClose={closeWork} onChanged={workChanged} />}
    {addingTask && <TaskDialog initialLead={lead} isManager={isManager} userId={user?.id} assignees={assignees}
      onClose={() => setAddingTask(false)} onChanged={workChanged} />}
  </div>;
}

function RecommendedProperties({ lead, matches, loading, error, onRetry }: {
  lead: Lead; matches: PropertyMatch[]; loading: boolean; error: string; onRetry: () => Promise<void>;
}) {
  return <details id="lead-properties" className="group rounded-2xl border border-slate-200 bg-white p-4">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-slate-900 [&::-webkit-details-marker]:hidden">
      <span>Recommended properties {!loading && !error && <span className="ml-1 font-normal text-slate-500">({Math.min(5, matches.length)})</span>}</span>
      <ChevronDown size={16} className="shrink-0 text-slate-500 group-open:rotate-180" />
    </summary>
    <div className="mt-3 space-y-2">
      {loading ? <LoadingState label="Checking inventory" /> : error ? (
        <div role="alert" className="text-sm text-red-700">{error} <button type="button" className="underline" onClick={() => void onRetry()}>Retry</button></div>
      ) : matches.length === 0 ? <p className="text-sm text-slate-500">No available properties match the recorded requirements.</p> :
        matches.slice(0, 5).map(({ property, reasons }) => <div className="space-y-1.5 rounded-lg border border-slate-200 p-2.5 text-sm" key={property.id}>
          <Link className="break-words font-semibold text-teal-800 underline" to={`/properties/${property.id}`}>{property.title || property.projectName}</Link>
          <p className="break-words text-slate-700">{[property.location, label(property.propertyType), `${property.currency} ${Number(property.price).toLocaleString()}`, label(property.availability)].join(' · ')}</p>
          <p className="text-xs text-slate-500">{reasons.join(' · ')}</p>
          {lead.email && <Link className="button-secondary px-2! py-1.5! text-xs!" to={inboxLink(lead.id, 'EMAIL')} state={{ draft: propertyEmailDraft(property) }}><Mail size={14} /> Email property</Link>}
        </div>)}
    </div>
  </details>;
}

function propertyEmailDraft(property: Property) {
  const title = property.title || property.projectName;
  return {
    subject: title.slice(0, 250),
    body: `${title}\n${property.location}\n${property.currency} ${property.price}`,
    propertyId: property.brochureUrl ? property.id : undefined,
  };
}

function CustomerProfile({ lead, format, lastActivity, firstResponse, onEdit }: { lead: Lead; format: Intl.DateTimeFormat; lastActivity: number; firstResponse?: string; onEdit: () => void }) {
  const amounts = [lead.minBudget, lead.maxBudget].map((value) => value == null ? undefined : Number(value).toLocaleString());
  const budget = amounts[0] && amounts[1] ? `${amounts[0]} – ${amounts[1]}` : amounts[0] ? `From ${amounts[0]}` : amounts[1] ? `Up to ${amounts[1]}` : undefined;
  const preferences = Object.entries(lead.preferences ?? {}).filter(([, value]) => value != null && value !== '');
  const score = Math.min(100, Math.max(0, lead.leadScore));
  return <section id="lead-overview" className="space-y-3 rounded-xl border border-slate-200 bg-white p-3" aria-labelledby="lead-profile-heading">
    <div className="flex items-center gap-2">
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-teal-100 text-xs font-semibold text-teal-800">{lead.fullName.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase()}</span>
      <h2 id="lead-profile-heading" className="min-w-0 flex-1 break-words text-base font-semibold">{lead.fullName}</h2>
      <button type="button" className="button-secondary px-2! py-1.5!" aria-label="Edit lead" onClick={onEdit}><Pencil size={15} /></button>
    </div>
    <div className="space-y-1"><p className="flex justify-between text-xs font-medium">Lead score <strong className="text-teal-700">{score}/100</strong></p>
      <progress aria-label="Lead score" className="h-1.5 w-full accent-teal-700" value={score} max={100} /></div>
    {lead.isDuplicateFlagged && <p className="rounded-md bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">Possible duplicate · Review contact match</p>}
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
      {lead.phone && <ProfileField label="Phone">{lead.phone}</ProfileField>}
      {lead.email && <ProfileField label="Email">{lead.email}</ProfileField>}
      <ProfileField label="Source">{label(lead.source)}</ProfileField>
      <ProfileField label="Assigned agent">{lead.owner?.name ?? 'Unassigned'}</ProfileField>
      <ProfileField label="Last activity">{Number.isFinite(lastActivity) ? format.format(lastActivity) : '—'}</ProfileField>
      <ProfileField label="First confirmed response">{firstResponse ? format.format(new Date(firstResponse)) : 'Pending'}</ProfileField>
      {firstResponse && <ProfileField label="Time to first response">
        {new Intl.NumberFormat(undefined, { style: 'unit', unit: 'minute', maximumFractionDigits: 1 })
          .format((Date.parse(firstResponse) - Date.parse(lead.createdAt)) / 60_000)}
      </ProfileField>}
      {lead.lastContactAt && <ProfileField label="Last contact">{format.format(new Date(lead.lastContactAt))}</ProfileField>}
      {budget && <ProfileField label="Budget">{[lead.currency, budget].filter(Boolean).join(' ')}</ProfileField>}
      {lead.location && <ProfileField label="Preferred location">{lead.location}</ProfileField>}
      {lead.propertyType && <ProfileField label="Property type">{label(lead.propertyType)}</ProfileField>}
      {lead.intent && <ProfileField label="Intent">{label(lead.intent)}</ProfileField>}
      {lead.timeframe && <ProfileField label="Purchase timeline">{lead.timeframe}</ProfileField>}
      <ProfileField label="Priority">{label(lead.priority)}</ProfileField>
    </dl>
    {preferences.length > 0 && <details className="border-t border-slate-100 pt-2 text-sm">
      <summary className="cursor-pointer font-medium text-slate-800">Preferences ({preferences.length})</summary>
      <dl className="mt-2 space-y-1.5">{preferences.map(([key, value]) => <ProfileField key={key}
        label={key.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ')}>{typeof value === 'boolean' ? (value ? 'Yes' : 'No') : typeof value === 'object' ? JSON.stringify(value) : String(value)}</ProfileField>)}</dl>
    </details>}
    {Boolean(lead.tags?.length) && <ul aria-label="Lead tags" className="flex flex-wrap gap-1.5">
      {lead.tags?.map((tag, index) => <li key={`${index}:${tag}`} className="max-w-full break-words rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{tag}</li>)}
    </ul>}
  </section>;
}

function DuplicateReview({ lead, onChanged }: { lead: Lead; onChanged: (lead: Lead) => void }) {
  const [candidates, setCandidates] = useState<Lead[]>();
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const openReview = async () => {
    if (candidates || busy) return;
    setBusy(true);
    setError('');
    try {
      const terms = [...new Set([lead.phone, lead.email].filter((term): term is string => Boolean(term)))];
      const results = await Promise.all(terms.map((term) => crmApi.getLeads(new URLSearchParams({ search: term, limit: '50' }).toString())));
      setCandidates([...new Map(results.flat().filter((candidate) => candidate.id !== lead.id && (
        Boolean(lead.phone) && candidate.phone === lead.phone || Boolean(lead.email) && candidate.email?.toLowerCase() === lead.email?.toLowerCase()
      )).map((candidate) => [candidate.id, candidate])).values()]);
    } catch (cause) { setError(errorMessage(cause, 'Unable to load possible matches.')); }
    finally { setBusy(false); }
  };
  const resolve = async (relatedLeadId?: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      onChanged(await crmApi.resolveLeadDuplicate(lead.id, relatedLeadId ? { decision: 'LINK_EXISTING', relatedLeadId } : { decision: 'KEEP_SEPARATE' }));
    } catch (cause) { setError(errorMessage(cause, 'Unable to save the duplicate review.')); }
    finally { setBusy(false); }
  };

  return <section className="card space-y-2" aria-label="Duplicate review">
    <h2 className="section-title">Duplicate review</h2>
    {!candidates && <button type="button" className="button-secondary" disabled={busy} onClick={() => void openReview()}>Find matching leads</button>}
    {candidates && <>
      {candidates.length ? <label className="block text-sm">Matching lead<select className="field mt-1" value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Select a lead</option>{candidates.map(({ id, fullName }) => <option key={id} value={id}>{fullName}</option>)}
      </select></label> : <p className="text-sm text-slate-600">No exact contact matches are currently available.</p>}
      {selected && <Link className="text-sm text-teal-800 underline" to={`/leads/${selected}`}>Review selected lead</Link>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="button-secondary" disabled={busy} onClick={() => void resolve()}>Keep separate</button>
        <button type="button" className="button-primary" disabled={busy || !selected} onClick={() => void resolve(selected)}>Link as related leads</button>
      </div>
    </>}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
  </section>;
}

function ProfileField({ label: title, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0"><dt className="text-slate-500">{title}</dt><dd className="break-words font-medium text-slate-900">{children}</dd></div>;
}

function LeadLifecycle({ lead, onChanged }: { lead: Lead; onChanged: (lead: Lead) => void }) {
  const [stage, setStage] = useState(lead.stage);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  return <section id="lead-lifecycle" className="border-t border-slate-100 pt-2" aria-label="Lead lifecycle">
    {lead.stage === 'LOST' && lead.lostReason && <p className="break-words text-sm text-slate-600">Lost reason · {lead.lostReason}</p>}
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (event) => {
      event.preventDefault();
      if (saving || stage === lead.stage || (stage === 'LOST' && !reason.trim())) return;
      setSaving(true);
      setError('');
      try {
        onChanged(await crmApi.updateLeadStage(lead.id, stage, stage === 'LOST' ? reason.trim() : undefined));
      } catch (cause) {
        setError(errorMessage(cause, 'Unable to update the lead stage.'));
      } finally {
        setSaving(false);
      }
    }}>
      <fieldset className="flex flex-wrap items-end gap-2" disabled={saving}>
        <label className="block text-xs font-medium">Lead stage
          <select className="field mt-1 px-2! py-1.5!" value={stage} onChange={(event) => { setStage(event.target.value); setError(''); }}>
            {stages.map((option) => <option key={option} value={option}>{label(option)}</option>)}
          </select>
        </label>
        {['BOOKED', 'LOST'].map((option) => <button type="button" className="button-secondary px-2! py-1.5! text-xs!" disabled={lead.stage === option}
          key={option} onClick={() => { setStage(option); setError(''); }}>Mark {label(option).toLowerCase()}</button>)}
        {stage === 'LOST' && stage !== lead.stage && <label className="block text-sm font-medium">Reason for marking lost
          <textarea className="field mt-1" required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>}
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="submit" className="button-primary px-2! py-1.5! text-xs! disabled:opacity-50" disabled={saving || stage === lead.stage || (stage === 'LOST' && !reason.trim())}>
        {saving ? 'Saving stage…' : 'Save stage'}
      </button>
    </form>
  </section>;
}

function FollowUp({ lead, format, onChanged }: { lead: Lead; format: Intl.DateTimeFormat; onChanged: (lead: Lead) => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const current = lead.nextFollowUpAt ? new Date(lead.nextFollowUpAt) : null;
  const local = current ? new Date(current.getTime() - current.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '';
  return <section className="rounded-xl border border-slate-200 bg-white p-3">
    <h2 className="text-sm font-semibold">Follow-up</h2>
    <p className="mt-1 text-sm text-slate-700">{current ? format.format(current) : 'No follow-up scheduled'}</p>
    <details className="mt-1">
      <summary className="cursor-pointer text-xs font-semibold text-teal-700">Edit follow-up</summary>
      <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={async (event) => {
        event.preventDefault();
        const value = String(new FormData(event.currentTarget).get('followUp') ?? '');
        setSaving(true); setError(''); setNotice('');
        try {
          onChanged(await crmApi.updateLead(lead.id, { nextFollowUpAt: value ? new Date(value).toISOString() : null }));
          setNotice('Follow-up saved.');
        } catch (cause) { setError(errorMessage(cause, 'Unable to save follow-up.')); }
        finally { setSaving(false); }
      }}>
        <label className="min-w-0 flex-1 text-xs font-medium">Date and time (device time)<input key={local} name="followUp" type="datetime-local" defaultValue={local} className="field mt-1 px-2! py-1.5!" /></label>
        <button type="submit" className="button-primary px-2! py-1.5! text-xs!" disabled={saving}>Save</button>
      </form>
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
      {notice && <p role="status" className="text-xs text-teal-700">{notice}</p>}
    </details>
  </section>;
}
