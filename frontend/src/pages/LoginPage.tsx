import { useState, type FormEvent } from 'react';
import { ArrowRight, Building2, LockKeyhole, Mail, ShieldCheck, UserRound } from 'lucide-react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { ApiError } from '../services/api/client';

export function LoginPage() {
  const { login, register, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [fullName, setFullName] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (isAuthenticated) return <Navigate to="/" replace />;

  const switchMode = (nextMode: 'login' | 'signup') => {
    setMode(nextMode);
    setError('');
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');

    if (mode === 'signup') {
      if (fullName.trim().length < 2) {
        setError('Full name must be at least 2 characters.');
        return;
      }
      if (organizationName.trim().length < 2) {
        setError('Organization / company name must be at least 2 characters.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email.trim(), password);
      } else {
        await register({
          organizationName: organizationName.trim(),
          name: fullName.trim(),
          email: email.trim(),
          password,
        });
      }
      const from = (location.state as { from?: string } | null)?.from ?? '/';
      navigate(from, { replace: true });
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : mode === 'login'
          ? 'Unable to sign in. Please try again.'
          : 'Unable to create your workspace. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen overflow-x-hidden bg-slate-950 lg:grid-cols-[1.05fr_0.95fr]">
      <section className="relative hidden overflow-hidden px-12 py-14 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-teal-700/30 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-teal-500 text-sm font-bold">EF</div>
          <span className="font-semibold tracking-tight">EstateFlow</span>
        </div>
        <div className="relative max-w-xl">
          <p className="mb-5 text-sm font-medium uppercase tracking-[0.2em] text-teal-300">
            Real estate, in focus
          </p>
          <h1 className="text-5xl font-semibold leading-[1.08] tracking-tight">
            Move every relationship forward.
          </h1>
          <p className="mt-6 max-w-md text-base leading-7 text-slate-300">
            A focused workspace for property teams to understand demand, stay on top of follow-ups, and turn conversations into site visits.
          </p>
          <div className="mt-10 grid max-w-md grid-cols-2 gap-3">
            <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
              <p className="text-2xl font-semibold">360°</p>
              <p className="mt-1 text-xs text-slate-400">customer context</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
              <p className="text-2xl font-semibold">1 place</p>
              <p className="mt-1 text-xs text-slate-400">for your pipeline</p>
            </div>
          </div>
        </div>
        <p className="relative text-xs text-slate-500">Secure access for your organization</p>
      </section>

      <main className="flex min-h-screen items-center justify-center overflow-y-auto bg-slate-50 px-4 py-8 sm:px-10 sm:py-12">
        <div className="w-full max-w-md min-w-0">
          <div className="mb-8 lg:hidden">
            <div className="mb-6 grid h-10 w-10 place-items-center rounded-xl bg-teal-700 text-sm font-bold text-white">EF</div>
            <p className="text-sm font-medium uppercase tracking-[0.18em] text-teal-700">EstateFlow CRM</p>
          </div>

          {/* Login / Sign Up Toggle */}
          <div className="mb-6 grid w-full grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`w-full whitespace-nowrap rounded-lg px-3 py-2.5 text-center text-sm font-semibold transition ${
                mode === 'login'
                  ? 'bg-teal-700 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => switchMode('signup')}
              className={`w-full whitespace-nowrap rounded-lg px-3 py-2.5 text-center text-sm font-semibold transition ${
                mode === 'signup'
                  ? 'bg-teal-700 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              Sign up
            </button>
          </div>

          <div className="mb-6">
            <h2 className="text-3xl font-semibold tracking-tight text-slate-900">
              {mode === 'login' ? 'Welcome back' : 'Create your workspace'}
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              {mode === 'login'
                ? 'Sign in to continue to your property workspace.'
                : 'Register your organization and start as workspace manager.'}
            </p>
          </div>

          <form onSubmit={(event) => void submit(event)} className="space-y-4">
            {mode === 'signup' && (
              <>
                <label className="block">
                  <span className="mb-1.5 block text-sm font-medium text-slate-700">Full name</span>
                  <div className="relative">
                    <UserRound className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                    <input
                      required
                      minLength={2}
                      type="text"
                      autoComplete="name"
                      value={fullName}
                      onChange={(event) => setFullName(event.target.value)}
                      placeholder="Priya Sharma"
                      className="field !pl-11"
                    />
                  </div>
                </label>

                <label className="block">
                  <span className="mb-1.5 block text-sm font-medium text-slate-700">
                    Organization / Company name
                  </span>
                  <div className="relative">
                    <Building2 className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                    <input
                      required
                      minLength={2}
                      type="text"
                      autoComplete="organization"
                      value={organizationName}
                      onChange={(event) => setOrganizationName(event.target.value)}
                      placeholder="Skyline Realty"
                      className="field !pl-11"
                    />
                  </div>
                </label>

                <div className="block">
                  <span className="mb-1.5 block text-sm font-medium text-slate-700">
                    Position / Workspace Role
                  </span>
                  <div className="relative">
                    <ShieldCheck className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-teal-700" size={18} />
                    <input
                      type="text"
                      readOnly
                      aria-readonly="true"
                      value="Manager"
                      className="field !pl-11 cursor-default bg-slate-100 font-medium text-slate-700"
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-slate-500">
                    The first person registering this workspace becomes its Manager.
                  </p>
                </div>
              </>
            )}

            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-700">Work email</span>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input
                  required
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@company.com"
                  className="field !pl-11"
                />
              </div>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-700">Password</span>
              <div className="relative">
                <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input
                  required
                  minLength={8}
                  type="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={mode === 'login' ? 'Enter your password' : 'Minimum 8 characters'}
                  className="field !pl-11"
                />
              </div>
            </label>

            {mode === 'signup' && (
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-700">Confirm password</span>
                <div className="relative">
                  <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                  <input
                    required
                    minLength={8}
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="Re-enter your password"
                    className="field !pl-11"
                  />
                </div>
              </label>
            )}

            {error ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm leading-5 text-rose-700" role="alert">
                {error}
              </div>
            ) : null}

            <button
              disabled={isSubmitting}
              className="button-primary w-full disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting
                ? mode === 'login'
                  ? 'Signing in…'
                  : 'Creating workspace…'
                : mode === 'login'
                ? 'Sign in'
                : 'Create workspace'}
              <ArrowRight size={17} />
            </button>
          </form>

          <div className="mt-8 flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4">
            <ShieldCheck className="mt-0.5 shrink-0 text-teal-700" size={18} />
            <p className="text-xs leading-5 text-slate-500">
              Your session is secured by the existing CRM authentication service. Provider credentials never leave the backend.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
