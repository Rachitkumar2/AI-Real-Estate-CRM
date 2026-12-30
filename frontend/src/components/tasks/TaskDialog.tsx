import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import { crmApi } from '../../services/api/client';
import type { Lead, Task, TaskAssignee, TaskFields, TaskPriority, TaskStatus } from '../../types/api';
import { LoadingState } from '../ui/LoadingState';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const formatTaskDate = (value: string) => dateFormat.format(new Date(value));

const localDateTime = (value: string) => {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const label = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();
type Mode = 'detail' | 'create' | 'edit' | 'assign' | 'delete';

interface Props {
  taskId?: string;
  initialLead?: Lead;
  isManager: boolean;
  userId?: string;
  assignees: TaskAssignee[];
  onClose: () => void;
  onChanged: (message: string) => void;
}

export function TaskDialog({ taskId, initialLead, isManager, userId, assignees, onClose, onChanged }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>(taskId ? 'detail' : 'create');
  const [task, setTask] = useState<Task>();
  const [loading, setLoading] = useState(Boolean(taskId));
  const [retry, setRetry] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [working, setWorking] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('MEDIUM');
  const [status, setStatus] = useState<TaskStatus>('PENDING');
  const [assigneeId, setAssigneeId] = useState('');
  const [lead, setLead] = useState<Lead | undefined>(initialLead);
  const [leadSearch, setLeadSearch] = useState('');
  const [leads, setLeads] = useState<Lead[]>([]);
  const [leadLoading, setLeadLoading] = useState(false);
  const [leadError, setLeadError] = useState('');
  const [leadRetry, setLeadRetry] = useState(0);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!taskId) return;
    let current = true;
    setLoading(true);
    setLoadError('');
    void crmApi.getTask(taskId).then((data) => { if (current) setTask(data); })
      .catch((cause: unknown) => { if (current) setLoadError(cause instanceof Error ? cause.message : 'Unable to load task.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [taskId, retry]);

  useEffect(() => {
    if (mode !== 'create') return;
    let current = true;
    setLeads([]);
    setLeadLoading(true);
    setLeadError('');
    const timer = window.setTimeout(async () => {
      const query = new URLSearchParams({ limit: '25', sortBy: 'fullName', sortOrder: 'asc' });
      if (leadSearch.trim()) query.set('search', leadSearch.trim());
      try {
        const data = await crmApi.getLeads(query.toString());
        if (current) setLeads(data);
      } catch (cause) {
        if (current) setLeadError(cause instanceof Error ? cause.message : 'Unable to load leads.');
      } finally {
        if (current) setLeadLoading(false);
      }
    }, 200);
    return () => { current = false; window.clearTimeout(timer); };
  }, [mode, leadSearch, leadRetry]);

  const run = async (action: () => Promise<void>) => {
    if (working) return;
    setWorking(true);
    setActionError('');
    try { await action(); }
    catch (error) { setActionError(error instanceof Error ? error.message : 'Unable to save this task.'); }
    finally { setWorking(false); }
  };

  const beginEdit = (item: Task) => {
    setTitle(item.title); setDescription(item.description ?? ''); setPriority(item.priority);
    setDueAt(localDateTime(item.dueAt)); setStatus(item.status);
    setActionError(''); setMode('edit');
  };
  const back = () => { setActionError(''); setMode('detail'); };

  const saveFields = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const date = new Date(dueAt);
    if (title.trim().length < 2 || !Number.isFinite(date.getTime())) {
      setActionError('Enter a task title and a valid due date.'); return;
    }
    const fields: TaskFields = {
      title: title.trim(), description: description.trim() || null, dueAt: date.toISOString(), priority,
    };
    if (mode === 'create') {
      if (!lead) { setActionError('Choose a related lead.'); return; }
      void run(async () => {
        await crmApi.createTask({ ...fields, leadId: lead.id, assignedToId: assigneeId || undefined });
        onChanged('Task created.');
        onClose();
      });
    } else if (task) {
      void run(async () => {
        setTask(await crmApi.updateTask(task.id, { ...fields, status }));
        setMode('detail');
        onChanged('Task updated.');
      });
    }
  };

  const editable = Boolean(task && (isManager || task.assignedToId === userId));
  const heading = { detail: 'Task details', create: 'New task', edit: 'Edit task', assign: 'Assign task', delete: 'Delete task' }[mode];

  return <dialog ref={dialog} aria-labelledby="task-dialog-title"
    onCancel={(event) => { event.preventDefault(); if (!working) onClose(); }}
    className="task-workspace fixed inset-0 m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/45">
    <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
      <h2 id="task-dialog-title" className="section-title">{heading}</h2>
      <button type="button" className="button-secondary disabled:opacity-50" disabled={working} aria-label="Close task dialog" onClick={onClose}><X size={17} /></button>
    </div>
    <div className="space-y-4 p-5">
      {actionError && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{actionError}</p>}
      {loading ? <LoadingState label="Loading task details" /> : loadError ? (
        <div role="alert" className="space-y-3 text-sm text-red-700"><p>{loadError}</p>
          <button type="button" className="button-secondary" onClick={() => setRetry((value) => value + 1)}>Retry</button></div>
      ) : mode === 'edit' || mode === 'create' ? (
        <form className="space-y-4" onSubmit={saveFields}>
          <fieldset disabled={working} className="space-y-4">
            {mode === 'create' && <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">Find a lead
                <input className="field mt-1" type="search" placeholder="Name, phone, or email" value={leadSearch} onChange={(event) => setLeadSearch(event.target.value)} />
              </label>
              <label className="text-sm font-medium">Related lead
                <select className="field mt-1" required value={lead?.id ?? ''} onChange={(event) => setLead(leads.find((item) => item.id === event.target.value))}>
                  <option value="">{leadLoading ? 'Searching…' : leads.length ? 'Select a lead' : 'No matching leads'}</option>
                  {lead && !leads.some((item) => item.id === lead.id) && <option value={lead.id}>{lead.fullName}</option>}
                  {leads.map((item) => <option key={item.id} value={item.id}>{item.fullName} · {item.phone}</option>)}
                </select>
              </label>
              {leadError && <div className="sm:col-span-2 text-sm text-red-700" role="alert">
                {leadError} <button type="button" className="ml-1 underline" onClick={() => setLeadRetry((value) => value + 1)}>Retry lead search</button>
              </div>}
            </div>}
            <label className="block text-sm font-medium">Title
              <input className="field mt-1" required minLength={2} maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
            <label className="block text-sm font-medium">Description
              <textarea className="field mt-1 min-h-24" maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">Due date and time
                <input className="field mt-1" type="datetime-local" required value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
              </label>
              <label className="text-sm font-medium">Priority
                <select className="field mt-1" value={priority} onChange={(event) => setPriority(event.target.value as TaskPriority)}>
                  <option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option>
                </select>
              </label>
              {mode === 'edit' ? <label className="text-sm font-medium">Status
                <select className="field mt-1" value={status} onChange={(event) => setStatus(event.target.value as TaskStatus)}>
                  <option value="PENDING">Pending</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option>
                </select>
              </label> : <label className="text-sm font-medium">Assigned agent
                <select className="field mt-1" value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
                  <option value="">Assign to me</option>
                  {assignees.filter((item) => item.id !== userId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>}
            </div>
          </fieldset>
          <div className="flex justify-end gap-2">
            <button type="button" className="button-secondary" disabled={working} onClick={mode === 'create' ? onClose : back}>Cancel</button>
            <button type="submit" className="button-primary disabled:opacity-50" disabled={working}>{working ? 'Saving…' : mode === 'create' ? 'Create task' : 'Save changes'}</button>
          </div>
        </form>
      ) : task && mode === 'assign' ? (
        <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (!assigneeId || assigneeId === task.assignedToId) return;
          void run(async () => {
            setTask(await crmApi.assignTask(task.id, assigneeId));
            setMode('detail');
            onChanged('Task assignment updated.');
          });
        }}>
          <label className="block text-sm font-medium">Assign to
            <select className="field mt-1" required disabled={working} value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
              <option value="">Select an active user</option>
              {assignees.map((item) => <option key={item.id} value={item.id}>{item.name}{item.role === 'MANAGER' ? ' (Manager)' : ''}</option>)}
            </select>
          </label>
          {!assignees.length && <p className="text-sm text-slate-600">No assignees are available. Close this dialog and retry loading assignees.</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="button-secondary" disabled={working} onClick={back}>Cancel</button>
            <button type="submit" className="button-primary disabled:opacity-50" disabled={working || !assigneeId || assigneeId === task.assignedToId}>Save assignment</button>
          </div>
        </form>
      ) : task && mode === 'delete' ? (
        <>
          <p className="text-sm text-slate-700">Permanently delete “{task.title}”?</p>
          <div className="flex justify-end gap-2">
            <button type="button" className="button-secondary" disabled={working} onClick={back}>Cancel</button>
            <button type="button" className="button-primary bg-red-700 hover:bg-red-800 disabled:opacity-50" disabled={working} onClick={() => void run(async () => {
              await crmApi.deleteTask(task.id);
              onChanged('Task deleted.');
              onClose();
            })}>{working ? 'Deleting…' : 'Delete task'}</button>
          </div>
        </>
      ) : task && (
        <>
          <h3 className="break-words text-xl font-semibold">{task.title}</h3>
          <p className="whitespace-pre-wrap break-words text-sm text-slate-600">{task.description || 'No description.'}</p>
          <dl className="grid gap-4 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
            <div><dt className="text-slate-500">Status</dt><dd>{label(task.status)}</dd></div>
            <div><dt className="text-slate-500">Priority</dt><dd>{label(task.priority)}</dd></div>
            <div><dt className="text-slate-500">Due date</dt><dd><time dateTime={task.dueAt}>{formatTaskDate(task.dueAt)}</time></dd></div>
            <div><dt className="text-slate-500">Assigned agent</dt><dd>{task.assignedTo?.name ?? 'Unassigned'}</dd></div>
            <div><dt className="text-slate-500">Related lead</dt><dd>{task.lead ? <Link className="text-teal-700 hover:underline" to={`/leads/${task.lead.id}`}>{task.lead.fullName}</Link> : '—'}</dd></div>
            {task.completedAt && <div><dt className="text-slate-500">Completed at</dt><dd><time dateTime={task.completedAt}>{formatTaskDate(task.completedAt)}</time></dd></div>}
          </dl>
          <div className="flex flex-wrap gap-2">
            {editable && <button type="button" className="button-secondary" disabled={working} onClick={() => beginEdit(task)}>Edit task</button>}
            {isManager && <button type="button" className="button-secondary" disabled={working} onClick={() => {
              setAssigneeId(assignees.some((item) => item.id === task.assignedToId) ? task.assignedToId ?? '' : '');
              setActionError(''); setMode('assign');
            }}>Assign task</button>}
            {editable && task.status === 'PENDING' && <button type="button" className="button-primary disabled:opacity-50" disabled={working} onClick={() => void run(async () => {
              setTask(await crmApi.completeTask(task.id));
              onChanged('Task completed.');
            })}>Mark complete</button>}
            {isManager && <button type="button" className="button-secondary text-red-700" disabled={working} onClick={() => { setActionError(''); setMode('delete'); }}>Delete task</button>}
          </div>
        </>
      )}
    </div>
  </dialog>;
}
