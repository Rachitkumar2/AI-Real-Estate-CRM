import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import { crmApi } from '../../services/api/client';
import type { SiteVisit, TaskAssignee, UpdateSiteVisitInput } from '../../types/api';
import { LoadingState } from '../ui/LoadingState';
import { isOpenVisit, localVisitDateTime, VisitRecordPicker, visitDate, visitStatusLabels, visitTime, type VisitChoice } from './VisitFields';

type Mode = 'create' | 'details' | 'edit' | 'confirm-edit' | 'complete' | 'no-show' | 'cancel';
const headings: Record<Mode, string> = {
  create: 'Schedule a site visit', details: 'Site visit details', edit: 'Edit site visit',
  'confirm-edit': 'Confirm visit changes', complete: 'Complete site visit', 'no-show': 'Record no show', cancel: 'Cancel site visit',
};

export function SiteVisitDialog({ visitId, isManager, assignees, onClose, onChanged }: {
  visitId?: string;
  isManager: boolean;
  assignees: TaskAssignee[];
  onClose: () => void;
  onChanged: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>(visitId ? 'details' : 'create');
  const [visit, setVisit] = useState<SiteVisit>();
  const [loading, setLoading] = useState(Boolean(visitId));
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [lead, setLead] = useState<VisitChoice | null>(null);
  const [property, setProperty] = useState<VisitChoice | null>(null);
  const [assigneeId, setAssigneeId] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [followUp, setFollowUp] = useState(true);
  const [pendingEdit, setPendingEdit] = useState<UpdateSiteVisitInput>();
  const canManageSchedule = isManager && (mode === 'create' || Boolean(visit && isOpenVisit(visit.status)));

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!visitId) return;
    let current = true;
    setLoading(true); setLoadError('');
    void crmApi.getSiteVisit(visitId).then((item) => { if (current) setVisit(item); })
      .catch((cause: unknown) => { if (current) setLoadError(cause instanceof Error ? cause.message : 'Unable to load this visit.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [visitId, revision]);

  const changeMode = (next: Mode) => { setMode(next); setError(''); };
  const run = async (action: () => Promise<void>) => {
    if (saving) return;
    setError(''); setSaving(true);
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save the visit.'); }
    finally { setSaving(false); }
  };

  const showSaved = (item: SiteVisit, message: string) => {
    setVisit(item); changeMode('details'); setRevision((value) => value + 1); onChanged(message);
  };
  const update = (changes: UpdateSiteVisitInput, message: string) => {
    if (visit) void run(async () => showSaved(await crmApi.updateSiteVisit(visit.id, changes), message));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const customerFeedback = notes.trim() || null;
    if (mode === 'create') {
      const date = new Date(scheduledAt);
      if (!lead || !property || !Number.isFinite(date.getTime())) {
        setError('Select a lead, a property, and a valid date and time.'); return;
      }
      void run(async () => {
        const result = await crmApi.scheduleSiteVisit({
          leadId: lead.id, propertyId: property.id, scheduledAt: date.toISOString(),
          assignedToId: assigneeId || undefined, customerFeedback, createFollowUpTask: followUp,
        });
        onChanged(result.followUpTask ? 'Visit scheduled and a follow-up task created.' : 'Visit scheduled.');
        onClose();
      });
      return;
    }
    if (!visit) return;
    const changes: UpdateSiteVisitInput = {};
    if (customerFeedback !== (visit.customerFeedback?.trim() || null)) changes.customerFeedback = customerFeedback;
    if (canManageSchedule && scheduledAt !== localVisitDateTime(visit.scheduledAt)) {
      const date = new Date(scheduledAt);
      if (!Number.isFinite(date.getTime())) { setError('Enter a valid date and time.'); return; }
      changes.scheduledAt = date.toISOString();
    }
    if (canManageSchedule && assigneeId && assigneeId !== visit.assignedToId) changes.assignedToId = assigneeId;
    if (!Object.keys(changes).length) { changeMode('details'); return; }
    if (changes.scheduledAt || changes.assignedToId) {
      setPendingEdit(changes); changeMode('confirm-edit');
    } else {
      update(changes, 'Visit notes updated.');
    }
  };

  const edit = (item: SiteVisit) => {
    setScheduledAt(localVisitDateTime(item.scheduledAt));
    setNotes(item.customerFeedback ?? '');
    setAssigneeId(item.assignedToId ?? '');
    changeMode('edit');
  };

  return <dialog ref={dialog} aria-labelledby="visit-dialog-title"
    onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}
    className="visit-workspace fixed inset-0 m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/45">
    <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
      <h2 id="visit-dialog-title" className="section-title">{headings[mode]}</h2>
      <button type="button" className="button-secondary" disabled={saving} aria-label="Close visit dialog" onClick={onClose}><X size={17} /></button>
    </header>
    <div className="space-y-4 p-5">
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {loading ? <LoadingState label="Loading visit details" /> : loadError ? (
        <div role="alert" className="space-y-3 text-sm text-red-700">
          <p>{loadError}</p><button type="button" className="button-secondary" onClick={() => setRevision((value) => value + 1)}>Retry</button>
        </div>
      ) : mode === 'create' || mode === 'edit' ? (
        <form className="space-y-4" onSubmit={submit}>
          <fieldset className="space-y-4" disabled={saving}>
            {mode === 'create' && <div className="grid gap-4 sm:grid-cols-2">
              <VisitRecordPicker kind="lead" required value={lead} onChange={setLead} />
              <VisitRecordPicker kind="property" required value={property} onChange={setProperty} />
            </div>}
            {canManageSchedule && <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium">Visit date and time
                <input className="field mt-1" type="datetime-local" required value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} />
                <span className="mt-1 block text-xs text-slate-500">Times are shown in your local time zone.</span>
              </label>
              <label className="block text-sm font-medium">Assigned agent
                <select className="field mt-1" value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
                  <option value="">{mode === 'create' ? 'Assign to me' : 'Keep current assignee'}</option>
                  {assigneeId && !assignees.some((person) => person.id === assigneeId) &&
                    <option value={assigneeId}>{visit?.assignedTo?.name ?? 'Current assignee'}</option>}
                  {assignees.map((person) => <option key={person.id} value={person.id}>{person.name}{person.role === 'MANAGER' ? ' (Manager)' : ''}</option>)}
                </select>
              </label>
            </div>}
            <label className="block text-sm font-medium">Notes
              <textarea className="field mt-1 min-h-24" maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />
            </label>
            {mode === 'create' && <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={followUp} onChange={(event) => setFollowUp(event.target.checked)} /> Create a follow-up task after the visit
            </label>}
          </fieldset>
          <div className="flex justify-end gap-2">
            <button type="button" className="button-secondary" disabled={saving} onClick={mode === 'create' ? onClose : () => changeMode('details')}>Back</button>
            <button type="submit" className="button-primary disabled:opacity-50" disabled={saving}>{saving ? 'Saving…' : mode === 'create' ? 'Schedule visit' : 'Save changes'}</button>
          </div>
        </form>
      ) : visit && mode !== 'details' ? (
        <>
          <p className="text-sm text-slate-700">
            {mode === 'confirm-edit' ? 'Review the schedule or assignment change before saving.'
              : mode === 'complete' ? 'Mark this site visit as completed?'
              : mode === 'no-show' ? 'Record that the customer did not attend?'
              : 'Cancel this visit? It will remain in the visit history.'}
          </p>
          {mode === 'confirm-edit' && pendingEdit && <ul className="space-y-1 text-sm">
            {pendingEdit.scheduledAt && <li>New time: {visitDate(pendingEdit.scheduledAt)} at {visitTime(pendingEdit.scheduledAt)}</li>}
            {pendingEdit.assignedToId && <li>New assignee: {assignees.find((person) => person.id === pendingEdit.assignedToId)?.name}</li>}
          </ul>}
          {mode === 'cancel' && <label className="block text-sm font-medium">Reason (optional)
            <textarea className="field mt-1" maxLength={500} value={reason} disabled={saving} onChange={(event) => setReason(event.target.value)} />
          </label>}
          <div className="flex justify-end gap-2">
            <button type="button" className="button-secondary" disabled={saving} onClick={() => changeMode(mode === 'confirm-edit' ? 'edit' : 'details')}>Back</button>
            <button type="button" disabled={saving}
              className={`button-primary disabled:opacity-50 ${mode === 'cancel' ? 'bg-red-700 hover:bg-red-800' : ''}`}
              onClick={() => {
                if (mode === 'cancel') {
                  void run(async () => showSaved(await crmApi.cancelSiteVisit(visit.id, reason.trim() || undefined), 'Visit cancelled.'));
                } else if (mode === 'complete') update({ status: 'COMPLETED' }, 'Visit marked completed.');
                else if (mode === 'no-show') update({ status: 'NO_SHOW' }, 'No show recorded.');
                else if (pendingEdit) update(pendingEdit, pendingEdit.scheduledAt ? 'Visit rescheduled.' : 'Visit assignment updated.');
              }}>{saving ? 'Saving…' : mode === 'cancel' ? 'Confirm cancellation' : 'Confirm'}</button>
          </div>
        </>
      ) : visit && (
        <>
          <dl className="grid gap-4 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
            <div><dt className="text-slate-500">Lead</dt><dd>{visit.lead ? <Link className="text-teal-700 hover:underline" to={`/leads/${visit.lead.id}`}>{visit.lead.fullName}</Link> : '—'}</dd></div>
            <div><dt className="text-slate-500">Property</dt><dd>{visit.property ? <Link className="text-teal-700 hover:underline" to={`/properties/${visit.property.id}`}>{visit.property.title}</Link> : '—'}</dd></div>
            <div><dt className="text-slate-500">Date and time</dt><dd>{visitDate(visit.scheduledAt)} at {visitTime(visit.scheduledAt)}</dd></div>
            <div><dt className="text-slate-500">Status</dt><dd>{visitStatusLabels[visit.status]}</dd></div>
            <div><dt className="text-slate-500">Assigned agent</dt><dd>{visit.assignedTo?.name ?? 'Unassigned'}</dd></div>
            <div><dt className="text-slate-500">Last updated</dt><dd>{visitDate(visit.updatedAt)} at {visitTime(visit.updatedAt)}</dd></div>
          </dl>
          <section className="space-y-1"><h3 className="text-sm font-semibold">Notes</h3>
            <p className="whitespace-pre-wrap break-words text-sm text-slate-600">{visit.customerFeedback || 'No notes yet.'}</p>
          </section>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="button-secondary" onClick={() => edit(visit)}>{isManager && isOpenVisit(visit.status) ? 'Edit or reschedule' : 'Edit notes'}</button>
            {isOpenVisit(visit.status) && <>
              <button type="button" className="button-primary" onClick={() => changeMode('complete')}>Mark completed</button>
              <button type="button" className="button-secondary" onClick={() => changeMode('no-show')}>Record no show</button>
              {isManager && <button type="button" className="button-secondary" onClick={() => { setReason(''); changeMode('cancel'); }}>Cancel visit</button>}
            </>}
          </div>
          {isManager && <section className="space-y-2 border-t border-slate-100 pt-4">
            <h3 className="text-sm font-semibold">Visit history</h3>
            {visit.history?.length ? <ul className="space-y-2">{visit.history.map((entry) => (
              <li key={entry.id} className="rounded-xl border border-slate-100 px-3 py-2 text-sm">
                <p className="font-medium">{entry.title}</p>
                {entry.description && <p className="break-words text-slate-600">{entry.description}</p>}
                <p className="mt-1 text-xs text-slate-500">{visitDate(entry.createdAt)} at {visitTime(entry.createdAt)}{entry.user ? ` · ${entry.user.name}` : ''}</p>
              </li>
            ))}</ul> : <p className="text-sm text-slate-500">No visit-specific activity is available for this record.</p>}
          </section>}
        </>
      )}
    </div>
  </dialog>;
}
