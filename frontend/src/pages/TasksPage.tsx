import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarClock, CheckCircle2, ClipboardList, Clock3, Plus, Search } from 'lucide-react';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { MetricCard } from '../components/ui/MetricCard';
import { TaskDialog, formatTaskDate } from '../components/tasks/TaskDialog';
import { useAuth } from '../contexts/AuthContext';
import { crmApi } from '../services/api/client';
import type { Pagination, Task, TaskAssignee, TaskPriority, TaskStatus } from '../types/api';

const priorities: TaskPriority[] = ['HIGH', 'MEDIUM', 'LOW'];
const statuses: TaskStatus[] = ['PENDING', 'COMPLETED', 'CANCELLED'];
const label = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();
const pageSize = 20;

export function TasksPage() {
  const { user } = useAuth();
  const isManager = user?.role === 'MANAGER';
  const [tasks, setTasks] = useState<Task[]>([]);
  const [assignees, setAssignees] = useState<TaskAssignee[]>([]);
  const [pagination, setPagination] = useState<Pagination>();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [assignee, setAssignee] = useState('');
  const [counts, setCounts] = useState({ total: null, pending: null, overdue: null, completed: null } as Record<'total' | 'pending' | 'overdue' | 'completed', number | null>);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [summaryError, setSummaryError] = useState('');
  const [assigneeError, setAssigneeError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [taskParams, setTaskParams] = useSearchParams();
  const taskId = taskParams.get('taskId');
  const [selectedTask, setDialog] = useState<{ id?: string }>();
  const dialog = selectedTask ?? (taskId ? { id: taskId } : undefined);
  const closeDialog = () => { setDialog(undefined); if (taskId) setTaskParams({}, { replace: true }); };

  useEffect(() => {
    let current = true;
    setLoading(true);
    setListError('');
    const query = new URLSearchParams({ page: String(page), limit: String(pageSize) });
    if (submittedSearch) query.set('search', submittedSearch);
    if (status === 'overdue') query.set('filter', 'overdue');
    else if (status) query.set('status', status);
    if (priority) query.set('priority', priority);
    if (assignee && isManager) query.set('assignedToId', assignee);
    void crmApi.listTasks(query.toString()).then(({ data, pagination: result }) => {
      if (!current) return;
      if (result && page > Math.max(1, result.totalPages)) {
        setPage(Math.max(1, result.totalPages));
        return;
      }
      setTasks(data);
      setPagination(result);
    }).catch((cause: unknown) => {
      if (current) setListError(cause instanceof Error ? cause.message : 'Unable to load tasks.');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [page, submittedSearch, status, priority, assignee, isManager, revision]);

  useEffect(() => {
    let current = true;
    setSummaryError('');
    const count = async (filter = '') => {
      const result = await crmApi.listTasks(`limit=1${filter}`);
      if (!result.pagination) throw new Error('Task counts are unavailable.');
      return result.pagination.total;
    };
    void Promise.all([count(), count('&status=PENDING'), count('&filter=overdue'), count('&status=COMPLETED')])
      .then(([total, pending, overdue, completed]) => { if (current) setCounts({ total, pending, overdue, completed }); })
      .catch((cause: unknown) => {
        if (current) setSummaryError(cause instanceof Error ? cause.message : 'Unable to load task counts.');
      });
    return () => { current = false; };
  }, [revision, user?.id]);

  useEffect(() => {
    if (!isManager) return;
    let current = true;
    setAssigneeError('');
    void crmApi.listTaskAssignees().then((data) => { if (current) setAssignees(data); })
      .catch((cause: unknown) => {
        if (current) setAssigneeError(cause instanceof Error ? cause.message : 'Unable to load assignees.');
      });
    return () => { current = false; };
  }, [isManager, revision]);

  const refresh = () => setRevision((value) => value + 1);
  const reset = () => {
    setSearch(''); setSubmittedSearch(''); setStatus(''); setPriority(''); setAssignee(''); setPage(1);
  };
  const hasFilters = Boolean(submittedSearch || status || priority || assignee);

  return (
    <div className="task-workspace space-y-6">
      <header className="workspace-heading">
        <div>
          <h1 className="page-title">Tasks</h1>
          <p className="mt-2 text-sm text-slate-500">{isManager ? 'Manage follow-ups across your workspace.' : 'Manage the follow-ups assigned to you.'}</p>
        </div>
        {isManager && <button className="button-primary" onClick={() => setDialog({})}><Plus size={17} /> New task</button>}
      </header>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Total tasks" value={counts.total} hint={isManager ? 'Workspace tasks' : 'Assigned to you'} icon={<ClipboardList size={20} />} />
        <MetricCard label="Pending" value={counts.pending} hint="Open tasks, including overdue" icon={<Clock3 size={20} />} tone="blue" />
        <MetricCard label="Overdue" value={counts.overdue} hint="Open tasks past their due time" icon={<CalendarClock size={20} />} tone="rose" />
        <MetricCard label="Completed" value={counts.completed} hint="Finished tasks" icon={<CheckCircle2 size={20} />} />
      </div>
      {(summaryError || assigneeError) && <div className="card flex flex-wrap items-center justify-between gap-3 text-sm text-red-700" role="alert">
        <div>{summaryError && <p>Task counts could not be loaded. {summaryError}</p>}{assigneeError && <p>Assignees could not be loaded. {assigneeError}</p>}</div>
        <button className="button-secondary" onClick={refresh}>Retry</button>
      </div>}
      {notice && <p className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-800" role="status">{notice}</p>}

      <section className="card space-y-4" aria-label="Task filters">
        <form className="flex flex-wrap gap-2" onSubmit={(event) => {
          event.preventDefault(); setSubmittedSearch(search.trim()); setPage(1);
        }}>
          <label className="relative min-w-52 flex-1">
            <span className="sr-only">Search tasks</span>
            <Search size={17} className="absolute left-3 top-3.5 text-slate-400" />
            <input className="field pl-10" maxLength={200} placeholder="Search title, description, or lead" value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <button type="submit" className="button-secondary">Search</button>
          {(hasFilters || search) && <button type="button" className="button-secondary" onClick={reset}>Clear filters</button>}
        </form>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium">Status
            <select className="field mt-1" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
              <option value="">All statuses</option>
              {statuses.map((item) => <option value={item} key={item}>{label(item)}</option>)}
              <option value="overdue">Overdue</option>
            </select>
          </label>
          <label className="text-sm font-medium">Priority
            <select className="field mt-1" value={priority} onChange={(event) => { setPriority(event.target.value); setPage(1); }}>
              <option value="">All priorities</option>
              {priorities.map((item) => <option value={item} key={item}>{label(item)}</option>)}
            </select>
          </label>
          {isManager && <label className="text-sm font-medium">Assigned agent
            <select className="field mt-1" value={assignee} onChange={(event) => { setAssignee(event.target.value); setPage(1); }}>
              <option value="">All assignees</option>
              {assignees.map((person) => <option key={person.id} value={person.id}>{person.name}{person.role === 'MANAGER' ? ' (Manager)' : ''}</option>)}
            </select>
          </label>}
        </div>
      </section>

      {loading ? <div className="card"><LoadingState label="Loading tasks" /></div> : listError ? (
        <div className="card flex flex-wrap items-center justify-between gap-3 text-sm text-red-700" role="alert">
          <p>{listError}</p><button className="button-secondary" onClick={refresh}>Retry</button>
        </div>
      ) : !tasks.length ? (
        <div className="card"><EmptyState title={hasFilters ? 'No matching tasks' : 'No tasks yet'}
          description={hasFilters ? 'Clear or change the filters to see more tasks.' : isManager ? 'Create a follow-up for an existing lead.' : 'Tasks assigned to you will appear here.'}
          icon={<ClipboardList size={26} />} /></div>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label="Tasks">
          <div className="overflow-x-auto">
            <table className="crm-table w-full min-w-[840px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>{['Task', 'Priority', 'Status', 'Due date', 'Assigned agent', 'Related lead'].map((name) => <th scope="col" key={name} className="px-4 py-3">{name}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tasks.map((task) => {
                  const overdue = task.status === 'PENDING' && Date.parse(task.dueAt) < Date.now();
                  return <tr key={task.id} className="align-top hover:bg-slate-50">
                    <td className="max-w-72 px-4 py-4">
                      <button className="text-left font-semibold text-slate-900 hover:text-teal-700 hover:underline" onClick={() => setDialog({ id: task.id })}>{task.title}</button>
                      {task.description && <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-slate-500">{task.description}</p>}
                    </td>
                    <td className="px-4 py-4"><span className={task.priority === 'HIGH' ? 'badge badge-red' : 'badge'}>{label(task.priority)}</span></td>
                    <td className="px-4 py-4"><span className={overdue ? 'badge badge-red' : 'badge'}>{overdue ? 'Overdue' : label(task.status)}</span></td>
                    <td className="whitespace-nowrap px-4 py-4 text-slate-600"><time dateTime={task.dueAt}>{formatTaskDate(task.dueAt)}</time></td>
                    <td className="px-4 py-4 text-slate-600">{task.assignedTo?.name ?? 'Unassigned'}</td>
                    <td className="px-4 py-4">{task.lead ? <Link className="font-medium text-teal-700 hover:underline" to={`/leads/${task.lead.id}`}>{task.lead.fullName}</Link> : '—'}</td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
          {pagination && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
            <span>Page {pagination.page} of {pagination.totalPages} · {pagination.total} matching</span>
            <div className="flex gap-2">
              <button className="button-secondary disabled:opacity-50" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="button-secondary disabled:opacity-50" disabled={page >= pagination.totalPages} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </div>}
        </section>
      )}

      {dialog && <TaskDialog key={dialog.id ?? 'new'} taskId={dialog.id} isManager={isManager} userId={user?.id}
        assignees={assignees} onClose={closeDialog}
        onChanged={(message) => { setNotice(message); refresh(); }} />}
    </div>
  );
}
