import { useEffect, useState, type FormEvent } from 'react';
import { Building2, Plus, ShieldCheck, UsersRound } from 'lucide-react';
import { AgentDialog, type AgentAction } from '../components/settings/AgentDialog';
import { PasswordForm } from '../components/settings/PasswordForm';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { useAuth } from '../contexts/AuthContext';
import { ApiError, settingsApi } from '../services/api/client';
import type { Organization, TeamMember, User, WorkspaceSettingsInput } from '../types/api';

export function SettingsPage() {
  const { user, organization, setWorkspace } = useAuth();
  if (!user) return null;
  const isManager = user.role === 'MANAGER';

  return <div className="settings-workspace space-y-6">
    <header className="workspace-heading">
      <div>
        <h1 className="page-title">Settings</h1>
        {isManager && <p className="mt-2 text-sm text-slate-500">Manage your workspace and agent accounts.</p>}
      </div>
    </header>
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      {!isManager && <AccountDetails user={user} />}
      {organization ? (
        isManager ? <WorkspaceForm key={organization.id} workspace={organization} onSaved={setWorkspace} /> :
          <WorkspaceInformation workspace={organization} />
      ) : (
        <div className="card"><EmptyState title="Workspace unavailable" description="Reload the page to restore your workspace information." /></div>
      )}
      {isManager && <AccountDetails user={user} />}
    </div>
    <PasswordForm />
    {isManager && <TeamManagement />}
  </div>;
}

function AccountDetails({ user }: { user: User }) {
  const isManager = user.role === 'MANAGER';
  return <section className="card space-y-4" aria-labelledby="current-account">
    <div className="flex items-center gap-2 text-teal-700"><ShieldCheck size={21} /><h2 id="current-account" className="section-title">{isManager ? 'Your account' : 'My profile'}</h2></div>
    <dl className="grid gap-4 text-sm">
      <div><dt className="text-slate-500">Name</dt><dd className="break-words font-medium">{user.name}</dd></div>
      <div><dt className="text-slate-500">Work email</dt><dd className="break-words font-medium">{user.email}</dd></div>
      <div><dt className="text-slate-500">Role</dt><dd className="mt-1 inline-flex rounded-full bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800">{isManager ? 'Manager' : 'Agent'}</dd></div>
    </dl>
  </section>;
}

function WorkspaceInformation({ workspace }: { workspace: Organization }) {
  const details = [
    { label: 'Organization name', value: workspace.name },
    { label: 'Workspace slug', value: workspace.slug },
    { label: 'Time zone', value: workspace.timezone },
    { label: 'Currency', value: workspace.currency },
  ];

  return <section className="card space-y-4" aria-labelledby="workspace-information">
    <div className="flex items-center gap-2 text-teal-700"><Building2 size={21} /><h2 id="workspace-information" className="section-title">Workspace information</h2></div>
    <dl className="grid gap-4 text-sm">
      {details.map(({ label, value }) => <div key={label}>
        <dt className="text-slate-500">{label}</dt><dd className="break-words font-medium">{value}</dd>
      </div>)}
    </dl>
  </section>;
}

function WorkspaceForm({ workspace, onSaved }: { workspace: Organization; onSaved: (workspace: Organization) => void }) {
  const [form, setForm] = useState<WorkspaceSettingsInput>({
    name: workspace.name, timezone: workspace.timezone, currency: workspace.currency,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const changed = form.name.trim() !== workspace.name || form.timezone.trim() !== workspace.timezone
    || form.currency.trim().toUpperCase() !== workspace.currency;

  const change = (field: keyof WorkspaceSettingsInput, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setNotice('');
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true); setError(''); setNotice(''); setFieldErrors({});
    try {
      const saved = await settingsApi.updateWorkspace({
        name: form.name.trim(), timezone: form.timezone.trim(), currency: form.currency.trim().toUpperCase(),
      });
      setForm({ name: saved.name, timezone: saved.timezone, currency: saved.currency });
      onSaved(saved);
      setNotice('Workspace settings saved.');
    } catch (cause) {
      if (cause instanceof ApiError && cause.details && typeof cause.details === 'object') {
        setFieldErrors(cause.details as Record<string, string[]>);
      }
      setError(cause instanceof Error ? cause.message : 'Unable to save workspace settings.');
    } finally { setSaving(false); }
  };

  return <section className="card space-y-4" aria-labelledby="workspace-settings">
    <div className="flex items-center gap-2 text-teal-700"><Building2 size={21} /><h2 id="workspace-settings" className="section-title">Workspace</h2></div>
    <div className="rounded-xl bg-slate-50 px-4 py-3">
      <p className="text-xs font-medium text-slate-500">Workspace slug</p>
      <p className="mt-1 break-all font-mono text-sm text-slate-700">{workspace.slug}</p>
    </div>
    <form className="space-y-4" onSubmit={save}>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-teal-50 p-3 text-sm text-teal-800">{notice}</p>}
      <fieldset disabled={saving} className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium sm:col-span-2">Organization name
          <input className="field mt-1" required minLength={2} maxLength={100} value={form.name}
            onChange={(event) => change('name', event.target.value)} aria-invalid={Boolean(fieldErrors.name)} />
          {fieldErrors.name?.[0] && <span className="mt-1 block text-red-700" role="alert">{fieldErrors.name[0]}</span>}
        </label>
        <label className="block text-sm font-medium">Time zone
          <input className="field mt-1" placeholder="Asia/Kolkata" required maxLength={100} value={form.timezone}
            onChange={(event) => change('timezone', event.target.value)} aria-invalid={Boolean(fieldErrors.timezone)} />
          {fieldErrors.timezone?.[0] && <span className="mt-1 block text-red-700" role="alert">{fieldErrors.timezone[0]}</span>}
        </label>
        <label className="block text-sm font-medium">Currency code
          <input className="field mt-1" placeholder="INR" required maxLength={3} pattern="[A-Za-z]{3}" value={form.currency}
            onChange={(event) => change('currency', event.target.value.toUpperCase())} aria-invalid={Boolean(fieldErrors.currency)} />
          {fieldErrors.currency?.[0] && <span className="mt-1 block text-red-700" role="alert">{fieldErrors.currency[0]}</span>}
        </label>
      </fieldset>
      <button type="submit" className="button-primary disabled:opacity-50" disabled={saving || !changed}>{saving ? 'Saving…' : 'Save workspace'}</button>
    </form>
  </section>;
}

function TeamManagement() {
  const [agents, setAgents] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<AgentAction>();

  useEffect(() => {
    let current = true;
    setLoading(true); setError('');
    void settingsApi.listUsers()
      .then((users) => { if (current) setAgents(users.filter(({ role }) => role === 'AGENT')); })
      .catch((cause: unknown) => { if (current) setError(cause instanceof Error ? cause.message : 'Unable to load agents.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [revision]);

  return <section className="card space-y-4" aria-labelledby="team-management">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="flex items-center gap-2 text-teal-700"><UsersRound size={21} /><h2 id="team-management" className="section-title">Team management</h2></div>
        {!loading && !error && <p className="mt-1 text-sm text-slate-500">{agents.filter((agent) => agent.isActive).length} active · {agents.length} total agents</p>}
      </div>
      <button type="button" className="button-primary" onClick={() => { setNotice(''); setDialog({ kind: 'create' }); }}>
        <Plus size={17} /> Add agent
      </button>
    </header>
    {notice && <p role="status" className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-800">{notice}</p>}
    {loading ? <LoadingState label="Loading agents" /> : error ? (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-red-50 p-4 text-sm text-red-700">
        <p className="flex-1">{error}</p><button type="button" className="button-secondary" onClick={() => setRevision((value) => value + 1)}>Retry</button>
      </div>
    ) : !agents.length ? <EmptyState title="No agents yet" icon={<UsersRound size={24} />} description="Add an agent to give them access to this workspace." /> : (
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="crm-table w-full min-w-[640px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>
            {['Name', 'Work email', 'Role', 'Account status', 'Actions'].map((label) => <th scope="col" key={label} className="px-4 py-3">{label}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-slate-100">{agents.map((agent) => (
            <tr key={agent.id}>
              <td className="px-4 py-3 font-medium">{agent.name}</td>
              <td className="break-all px-4 py-3 text-slate-600">{agent.email}</td>
              <td className="px-4 py-3">Agent</td>
              <td className="px-4 py-3">
                <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${agent.isActive ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-700'}`}>
                  {agent.isActive ? 'Active' : 'Inactive'}
                </span>
              </td>
              <td className="px-4 py-3">
                <div className="flex flex-wrap gap-2">
                  <button type="button" aria-label={`Edit ${agent.name}`} className="button-secondary" onClick={() => setDialog({ kind: 'edit', agent })}>Edit</button>
                  <button type="button" aria-label={`Reset password for ${agent.name}`} className="button-secondary"
                    onClick={() => setDialog({ kind: 'resetPassword', agent })}>Reset password</button>
                  <button type="button" aria-label={`${agent.isActive ? 'Deactivate' : 'Activate'} ${agent.name}`} className="button-secondary"
                    onClick={() => setDialog({ kind: agent.isActive ? 'deactivate' : 'activate', agent })}>{agent.isActive ? 'Deactivate' : 'Activate'}</button>
                </div>
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    )}
    {dialog && <AgentDialog action={dialog} onClose={() => setDialog(undefined)}
      onSaved={(message) => { setDialog(undefined); setNotice(message); setRevision((value) => value + 1); }} />}
  </section>;
}
