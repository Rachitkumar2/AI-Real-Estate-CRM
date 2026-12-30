import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CallRecording } from '../communications/CallRecording';
import { ApiError, crmApi } from '../../services/api/client';
import type { LeadPropertyLink, TimelineEntry } from '../../types/api';
import { formatTaskDate } from '../tasks/TaskDialog';
import { LoadingState } from '../ui/LoadingState';

const filters = ['All activity', 'Communications', 'Tasks', 'Properties', 'Site visits', 'Meetings'] as const;
const pageSize = 5;
type Filter = (typeof filters)[number];
export type WorkRecord = { kind: 'TASK' | 'SITE_VISIT'; id: string };
const label = (value: string) => value.toLowerCase().replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase());

function matchesFilter(item: TimelineEntry, filter: Filter) {
  switch (filter) {
    case 'Communications': return item.kind === 'COMMUNICATION' || item.kind === 'CALL';
    case 'Tasks': return item.kind === 'TASK' || (item.kind === 'ACTIVITY' && item.data.type === 'TASK');
    case 'Site visits': return item.kind === 'SITE_VISIT' || (item.kind === 'ACTIVITY' && item.data.type === 'SITE_VISIT');
    case 'Meetings': return item.kind === 'ACTIVITY' && item.data.metadata?.activityKind === 'MEETING';
    default: return true;
  }
}

export function LeadTimeline({ leadId, entries, properties, loading, error, propertyError, onRefresh, onOpenWork }: {
  leadId: string;
  entries: TimelineEntry[];
  properties: LeadPropertyLink[];
  loading: boolean;
  error: string;
  propertyError: string;
  onRefresh: () => void;
  onOpenWork: (record: WorkRecord) => void;
}) {
  const [filter, setFilter] = useState<Filter>('All activity');
  const [limit, setLimit] = useState(pageSize);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState('');
  const [saving, setSaving] = useState(false);
  const [meetingAt, setMeetingAt] = useState('');
  const [meetingNotes, setMeetingNotes] = useState('');
  const [meetingError, setMeetingError] = useState('');
  const visible = entries.filter((entry) => matchesFilter(entry, filter));
  const activeError = filter === 'Properties' ? propertyError : error;

  const addNote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!note.trim() || saving) return;
    setSaving(true);
    setNoteError('');
    try {
      await crmApi.addLeadNote(leadId, note.trim());
      setNote('');
      setFilter('All activity');
      setLimit(pageSize);
      onRefresh();
    } catch (cause) {
      setNoteError(cause instanceof ApiError ? cause.message : 'Unable to add note.');
    } finally {
      setSaving(false);
    }
  };

  const logMeeting = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!meetingAt || !meetingNotes.trim() || saving) return;
    setSaving(true);
    setMeetingError('');
    try {
      await crmApi.logLeadMeeting(leadId, meetingNotes.trim(), new Date(meetingAt).toISOString());
      setMeetingAt('');
      setMeetingNotes('');
      setFilter('Meetings');
      setLimit(pageSize);
      onRefresh();
    } catch (cause) {
      setMeetingError(cause instanceof ApiError ? cause.message : 'Unable to log the meeting.');
    } finally { setSaving(false); }
  };

  return <section id="lead-activity" className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4" aria-labelledby="lead-timeline-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="lead-timeline-title" className="section-title">Activity timeline</h2>
      <button type="button" className="text-sm font-medium text-teal-800 underline" onClick={onRefresh} disabled={loading}>Refresh activity</button>
    </div>
    <div role="group" aria-label="Filter lead activity" className="flex flex-wrap gap-2">
      {filters.map((value) => <button type="button" key={value} aria-pressed={filter === value}
        className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${filter === value ? 'bg-teal-100 text-teal-900' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
        onClick={() => { setFilter(value); setLimit(pageSize); }}>{value}</button>)}
    </div>
    {activeError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{activeError}</p>}
    {loading && <LoadingState label="Loading lead activity" />}
    {filter === 'Properties' ? (
      properties.length ? <ul className="space-y-2">
        {properties.map(({ id, property, status }) => <li className="rounded-lg border border-slate-200 p-3 text-sm" key={id}>
          <Link className="break-words font-semibold text-teal-800 underline" to={`/properties/${property.id}`}>{property.title || property.projectName}</Link>
          <p className="mt-1 break-words text-slate-600">{[property.location, `${property.currency} ${Number(property.price).toLocaleString()}`, status && label(status)].filter(Boolean).join(' · ')}</p>
        </li>)}
      </ul> : !loading && !activeError && <p className="text-sm text-slate-500">No properties are associated with this lead.</p>
    ) : (
      visible.length ? <>
        <ol className="space-y-2" aria-label="Lead activity, newest first">
          {visible.slice(0, limit).map((item) => <TimelineRow key={`${item.kind}:${item.data.id}`} entry={item} onOpenWork={onOpenWork} />)}
        </ol>
        <div className="flex flex-wrap gap-3 text-sm font-medium text-teal-800">
          {visible.length > limit && <button type="button" className="underline" onClick={() => setLimit(limit + pageSize)}>Show more activity</button>}
          {limit > pageSize && <button type="button" className="underline" onClick={() => setLimit(pageSize)}>Show less</button>}
        </div>
      </> : !loading && !activeError && <p className="text-sm text-slate-500">No activity in this view.</p>
    )}
    <details className="border-t border-slate-100 pt-3">
      <summary className="cursor-pointer text-sm font-semibold text-teal-800">Write a note</summary>
      <form className="mt-2 space-y-2" onSubmit={addNote}>
        <label className="block text-sm font-medium">Agent note
          <textarea className="field mt-1 min-h-20" value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} required />
        </label>
        {noteError && <p role="alert" className="text-sm text-red-700">{noteError}</p>}
        <button className="button-primary" type="submit" disabled={saving || !note.trim()}>{saving ? 'Adding…' : 'Add note'}</button>
      </form>
    </details>
    <details className="border-t border-slate-100 pt-3">
      <summary className="cursor-pointer text-sm font-semibold text-teal-800">Log a meeting</summary>
      <form className="mt-2 space-y-2" onSubmit={logMeeting}>
        <label className="block text-sm font-medium">Meeting date and time (device time)
          <input className="field mt-1" type="datetime-local" value={meetingAt} onChange={(event) => setMeetingAt(event.target.value)} required />
        </label>
        <label className="block text-sm font-medium">Meeting notes
          <textarea className="field mt-1 min-h-20" value={meetingNotes} onChange={(event) => setMeetingNotes(event.target.value)} maxLength={2000} required />
        </label>
        {meetingError && <p role="alert" className="text-sm text-rose-700">{meetingError}</p>}
        <button className="button-primary" type="submit" disabled={saving || !meetingAt || !meetingNotes.trim()}>Log meeting</button>
      </form>
    </details>
  </section>;
}

function TimelineRow({ entry, onOpenWork }: { entry: TimelineEntry; onOpenWork: (record: WorkRecord) => void }) {
  const { kind, timestamp } = entry;
  let title: string;
  let type: string;
  let body: string | null | undefined;
  let person: string | undefined;
  let details: Array<string | null | undefined> = [];

  switch (kind) {
    case 'COMMUNICATION':
      type = entry.data.channel === 'SMS' ? 'SMS' : entry.data.channel === 'WHATSAPP' ? 'WhatsApp' : label(entry.data.channel);
      title = entry.data.subject || type;
      body = entry.data.body;
      person = entry.data.user?.name;
      details = [entry.data.status && label(entry.data.status)];
      break;
    case 'CALL':
      type = title = 'Phone call';
      body = entry.data.notes;
      person = entry.data.user?.name;
      details = [entry.data.status && label(entry.data.status), entry.data.durationSeconds != null ? `${entry.data.durationSeconds} s` : undefined, entry.data.outcome];
      break;
    case 'TASK':
      type = 'Task';
      title = entry.data.title;
      body = entry.data.description;
      person = entry.data.assignedTo?.name;
      details = [label(entry.data.status), `Due ${formatTaskDate(entry.data.dueAt)}`];
      break;
    case 'SITE_VISIT':
      type = 'Site visit';
      title = entry.data.property?.title || type;
      body = entry.data.customerFeedback;
      person = entry.data.assignedTo?.name;
      details = [label(entry.data.status)];
      break;
    case 'STAGE_HISTORY':
      type = 'Stage history';
      title = entry.data.fromStage ? `${label(entry.data.fromStage)} → ${label(entry.data.toStage)}` : label(entry.data.toStage);
      body = entry.data.reason;
      person = entry.data.changedBy?.name;
      break;
    default:
      type = entry.data.metadata?.activityKind === 'MEETING' ? 'Meeting' : label(entry.data.type);
      title = entry.data.title || type;
      body = entry.data.description;
      person = entry.data.user?.name;
  }

  const direction = kind === 'COMMUNICATION' || kind === 'CALL' ? entry.data.direction : undefined;
  const duplicates = kind === 'ACTIVITY' ? entry.data.metadata?.possibleDuplicateLeadIds : undefined;
  const matches = Array.isArray(duplicates) ? duplicates.filter((id): id is string => typeof id === 'string') : [];
  const related = kind === 'ACTIVITY' ? entry.data.metadata?.relatedLeadId : undefined;
  return <li className="space-y-1 rounded-lg border border-slate-200 p-2.5">
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-slate-600">
      <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{type}</span>
        {direction && <span className={`rounded-full px-2 py-0.5 font-medium ${direction === 'INBOUND' ? 'bg-sky-100 text-sky-900' : 'bg-teal-100 text-teal-900'}`}>
          {direction === 'INBOUND' ? 'Incoming' : direction === 'OUTBOUND' ? 'Outgoing' : label(direction)}
        </span>}
      </div>
      <time dateTime={timestamp}>{formatTaskDate(timestamp)}</time>
    </div>
    {(title !== type || !body) && <p className="break-words text-sm font-semibold text-slate-900">{title}</p>}
    {body && <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{body}</p>}
    {matches.length > 0 && <ul className="flex flex-wrap gap-2 text-xs">
      {matches.map((id, index) => <li key={id}><Link className="text-teal-700 underline" to={`/leads/${encodeURIComponent(id)}`}>
        Review possible match {index + 1}
      </Link></li>)}
    </ul>}
    {typeof related === 'string' && <Link className="text-xs text-teal-800 underline" to={`/leads/${encodeURIComponent(related)}`}>Open related lead</Link>}
    {(person || details.some(Boolean)) && <p className="break-words text-xs text-slate-600">{[...details, person].filter(Boolean).join(' · ')}</p>}
    {kind === 'CALL' && entry.data.recording?.status === 'AVAILABLE' && <CallRecording callId={entry.data.id} />}
    {kind === 'TASK' || kind === 'SITE_VISIT' ? <button type="button" className="text-sm font-medium text-teal-800 underline"
      onClick={() => onOpenWork({ kind, id: entry.data.id })}>{kind === 'TASK' ? 'Open task' : 'Open site visit'}</button> : null}
  </li>;
}
