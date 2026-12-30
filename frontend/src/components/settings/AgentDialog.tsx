import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { ApiError, settingsApi } from '../../services/api/client';
import type { TeamMember } from '../../types/api';

export type AgentAction =
  | { kind: 'create' }
  | { kind: 'edit' | 'activate' | 'deactivate'; agent: TeamMember };

export function AgentDialog({ action, onClose, onSaved }: {
  action: AgentAction;
  onClose: () => void;
  onSaved: (member: TeamMember, message: string) => void;
}) {
  const agent = action.kind === 'create' ? undefined : action.agent;
  const [name, setName] = useState(agent?.name ?? '');
  const [email, setEmail] = useState(agent?.email ?? '');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = { create: 'Add agent', edit: 'Edit agent', activate: 'Activate agent', deactivate: 'Deactivate agent' }[action.kind];

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setError('');
    const nextErrors: Record<string, string> = {};
    if (action.kind === 'create' || action.kind === 'edit') {
      if (name.trim().length < 2) nextErrors.name = 'Enter the agent’s full name.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) nextErrors.email = 'Enter a valid work email.';
      if (action.kind === 'create') {
        if (password.length < 8) nextErrors.password = 'Use at least 8 characters.';
        else if (new TextEncoder().encode(password).length > 72) nextErrors.password = 'Use a password of at most 72 bytes.';
        if (confirmation !== password) nextErrors.confirmation = 'Passwords must match.';
      }
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setSaving(true);
    try {
      const profile = { name: name.trim(), email: email.trim().toLowerCase() };
      if (action.kind === 'create') {
        const member = await settingsApi.createAgent({ ...profile, password });
        setPassword(''); setConfirmation('');
        onSaved(member, 'Agent account created.');
      } else if (action.kind === 'edit') {
        onSaved(await settingsApi.updateAgent(action.agent.id, profile), 'Agent details updated.');
      } else {
        const active = action.kind === 'activate';
        onSaved(await settingsApi.setAgentStatus(action.agent.id, active), active ? 'Agent activated.' : 'Agent deactivated.');
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'EMAIL_EXISTS') setErrors({ email: cause.message });
      else if (cause instanceof ApiError && cause.details && typeof cause.details === 'object') {
        const details = cause.details as Record<string, string[]>;
        const fieldErrors = Object.fromEntries(['name', 'email', 'password'].flatMap((field) =>
          details[field]?.[0] ? [[field, details[field][0]]] : [],
        ));
        setErrors(fieldErrors);
        if (!Object.keys(fieldErrors).length) setError(cause.message);
      } else setError(cause instanceof Error ? cause.message : 'Unable to save the agent account.');
    } finally {
      setSaving(false);
    }
  };

  const fields = action.kind === 'create' || action.kind === 'edit';
  return (
    <dialog ref={dialog} aria-labelledby="agent-dialog-title"
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}
      className="settings-workspace fixed inset-0 m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/45">
      <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <h2 id="agent-dialog-title" className="section-title">{title}</h2>
        <button type="button" className="button-secondary" disabled={saving} onClick={onClose} aria-label="Close agent form"><X size={17} /></button>
      </header>
      <form className="space-y-5 p-5" noValidate onSubmit={save}>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {fields ? <fieldset disabled={saving} className="space-y-4">
          <label className="block text-sm font-medium">Full name
            <input className="field mt-1" autoComplete="name" required maxLength={100} value={name}
              onChange={(event) => setName(event.target.value)} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'agent-name-error' : undefined} />
            {errors.name && <span id="agent-name-error" className="mt-1 block text-sm text-red-700" role="alert">{errors.name}</span>}
          </label>
          <label className="block text-sm font-medium">Work email
            <input className="field mt-1" type="email" autoComplete="email" required maxLength={254} value={email}
              onChange={(event) => setEmail(event.target.value)} aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'agent-email-error' : undefined} />
            {errors.email && <span id="agent-email-error" className="mt-1 block text-sm text-red-700" role="alert">{errors.email}</span>}
          </label>
          {action.kind === 'create' && <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">Password
              <input className="field mt-1" type="password" autoComplete="new-password" required minLength={8} maxLength={72} value={password}
                onChange={(event) => setPassword(event.target.value)} aria-invalid={Boolean(errors.password)} aria-describedby="agent-password-hint" />
              <span id="agent-password-hint" className={`mt-1 block text-xs ${errors.password ? 'text-red-700' : 'text-slate-500'}`} role={errors.password ? 'alert' : undefined}>
                {errors.password || 'At least 8 characters.'}
              </span>
            </label>
            <label className="text-sm font-medium">Confirm password
              <input className="field mt-1" type="password" autoComplete="new-password" required maxLength={72} value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)} aria-invalid={Boolean(errors.confirmation)} aria-describedby={errors.confirmation ? 'agent-confirmation-error' : undefined} />
              {errors.confirmation && <span id="agent-confirmation-error" className="mt-1 block text-sm text-red-700" role="alert">{errors.confirmation}</span>}
            </label>
          </div>}
          <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">Role <span className="ml-2 font-semibold">Agent</span></p>
        </fieldset> : (
          <p className="text-sm leading-6 text-slate-700">
            {action.kind === 'deactivate'
              ? <>Deactivate <strong>{agent?.name}</strong>? Their current access will be blocked. Their assigned leads, tasks and visits will stay in place.</>
              : <>Restore sign-in access for <strong>{agent?.name}</strong>?</>}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="button-secondary" disabled={saving} onClick={onClose}>Cancel</button>
          <button type="submit" className={`button-primary disabled:opacity-50 ${action.kind === 'deactivate' ? 'bg-rose-700 hover:bg-rose-800' : ''}`}
            disabled={saving}>{saving ? 'Saving…' : action.kind === 'edit' ? 'Save changes' : title}</button>
        </div>
      </form>
    </dialog>
  );
}
