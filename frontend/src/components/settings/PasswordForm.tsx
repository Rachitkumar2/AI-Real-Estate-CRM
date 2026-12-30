import { useState, type FormEvent } from 'react';
import { LockKeyhole } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { ApiError } from '../../services/api/client';

const fields = [
  { name: 'currentPassword', label: 'Current password', autoComplete: 'current-password' },
  { name: 'newPassword', label: 'New password', autoComplete: 'new-password' },
  { name: 'confirmation', label: 'Confirm new password', autoComplete: 'new-password' },
] as const;

type PasswordField = (typeof fields)[number]['name'];

export function PasswordForm() {
  const { changePassword } = useAuth();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<PasswordField, string>>>({});

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;

    const form = new FormData(event.currentTarget);
    const currentPassword = String(form.get('currentPassword') ?? '');
    const newPassword = String(form.get('newPassword') ?? '');
    const confirmation = String(form.get('confirmation') ?? '');
    const errors: typeof fieldErrors = {};

    if (!currentPassword) errors.currentPassword = 'Enter your current password.';
    if (newPassword.length < 8) errors.newPassword = 'Enter at least 8 characters.';
    else if (new TextEncoder().encode(newPassword).length > 72) errors.newPassword = 'Use at most 72 bytes.';
    else if (newPassword === currentPassword) errors.newPassword = 'Choose a different password.';
    if (confirmation !== newPassword) errors.confirmation = 'The new passwords do not match.';

    setError('');
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setSaving(true);
    try {
      await changePassword(currentPassword, newPassword);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'INCORRECT_CURRENT_PASSWORD') {
        setFieldErrors({ currentPassword: cause.message });
      } else {
        setError(cause instanceof ApiError ? cause.message : 'Unable to change your password. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  return <section className="card space-y-4" aria-labelledby="settings-security">
    <div className="flex items-center gap-2 text-teal-700"><LockKeyhole size={21} /><h2 id="settings-security" className="section-title">Security</h2></div>
    <p className="text-sm text-slate-500">After changing your password, sign in again with your new password.</p>
    <form className="max-w-md space-y-4" onSubmit={save}>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <fieldset disabled={saving} className="grid gap-4">
        {fields.map(({ name, label, autoComplete }) => (
          <div key={name}>
            <label className="block text-sm font-medium">{label}
              <input className="field mt-1" name={name} type="password" required autoComplete={autoComplete}
                aria-invalid={Boolean(fieldErrors[name])} aria-describedby={fieldErrors[name] ? `settings-${name}-error` : undefined} />
            </label>
            {fieldErrors[name] && <p id={`settings-${name}-error`} role="alert" className="mt-1 text-sm text-red-700">{fieldErrors[name]}</p>}
          </div>
        ))}
      </fieldset>
      <button type="submit" className="button-primary disabled:opacity-50" disabled={saving}>{saving ? 'Changing password…' : 'Change password'}</button>
    </form>
  </section>;
}
