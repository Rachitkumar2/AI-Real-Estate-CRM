import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Building2, CheckCircle2, Send } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { ApiError, publicEnquiryApi } from '../services/api/client';

const propertyTypes = [
  ['APARTMENT', 'Apartment'], ['VILLA', 'Villa'], ['PLOT', 'Plot'],
  ['COMMERCIAL', 'Commercial'], ['PENTHOUSE', 'Penthouse'], ['OTHER', 'Other'],
] as const;

export function PublicEnquiryPage() {
  const { identifier = '' } = useParams();
  return <EnquiryForm key={identifier} identifier={identifier} />;
}

function EnquiryForm({ identifier }: { identifier: string }) {
  const [currency, setCurrency] = useState<string>();
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void publicEnquiryApi.getForm(identifier, controller.signal).then((form) => {
      if (!controller.signal.aborted) setCurrency(form.currency);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setLoadError(cause instanceof ApiError && (cause.status === 404 || cause.status === 400)
        ? 'This enquiry link is unavailable. Check the link or contact the property team.'
        : 'The enquiry form could not load. Please try again.');
    });
    return () => controller.abort();
  }, [identifier, reload]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current) return;
    setError('');
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? '').trim();
    const phone = value('phone');
    const minBudget = Number(value('minBudget'));
    const maxBudget = Number(value('maxBudget'));
    if (!/^\+[\d().\s-]+$/.test(phone) || !/^\+[1-9]\d{6,14}$/.test(phone.replace(/[^+\d]/g, ''))) {
      setError('Enter a valid phone number with its country code.');
      return;
    }
    if (maxBudget < minBudget) {
      setError('Maximum budget must be at least the minimum budget.');
      return;
    }
    if (!fields.has('consent')) {
      setError('Please agree to be contacted about your enquiry.');
      return;
    }

    inFlight.current = true;
    setSending(true);
    try {
      await publicEnquiryApi.submit(identifier, {
        fullName: value('fullName'), phone, email: value('email'), location: value('location'),
        propertyType: value('propertyType'), property: value('property') || undefined, minBudget, maxBudget, message: value('message'),
        consent: true, website: value('website'),
      });
      setSent(true);
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 400 ? 'Please check your contact details, budget and requirements.'
        : cause instanceof ApiError && cause.status === 429 ? 'Too many attempts. Please try again later.'
          : 'We could not confirm your submission. You can try again.');
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  return <main className="min-h-screen bg-slate-100 px-4 py-8 sm:py-12">
    <div className="mx-auto grid max-w-5xl items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)]">
      <header className="dashboard-header-art rounded-2xl bg-teal-950 p-6 text-white sm:p-8">
        <div className="mb-6 inline-flex rounded-xl bg-teal-800 p-2.5 text-teal-50"><Building2 size={22} aria-hidden /></div>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Property enquiry</h1>
        <p className="mt-3 max-w-xs text-sm leading-6 text-teal-100">Share what you’re looking for and how the property team can reach you.</p>
      </header>
      <section className="card min-w-0" aria-label="Enquiry form">
        {sent ? <div role="status" className="space-y-3 rounded-xl bg-teal-50 p-5 text-teal-950">
          <CheckCircle2 size={24} aria-hidden />
          <h2 className="text-xl font-semibold">Enquiry received</h2>
          <p className="text-sm">Thank you for sharing your requirements.</p>
        </div> : loadError ? <div className="space-y-3">
          <p role="alert" className="text-sm text-rose-800">{loadError}</p>
          <button type="button" className="button-primary" onClick={() => { setLoadError(''); setReload(reload + 1); }}>Try again</button>
        </div> : !currency ? <p role="status" className="text-sm text-slate-600">Loading enquiry form…</p> :
          <form className="space-y-5" onSubmit={submit}>
            <fieldset disabled={sending} className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-4 text-lg font-semibold">Contact and property details</legend>
              <label className="grid gap-1.5 text-sm font-medium">Full name
                <input className="field" name="fullName" autoComplete="name" minLength={2} maxLength={120} required />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">Phone number
                <input className="field" name="phone" type="tel" autoComplete="tel" placeholder="+91 98765 43210" maxLength={32} required />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">Email
                <input className="field" name="email" type="email" autoComplete="email" maxLength={254} required />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">Preferred location
                <input className="field" name="location" minLength={2} maxLength={150} required />
              </label>
              <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">Property type
                <select className="field" name="propertyType" aria-label="Property type" defaultValue="" required>
                  <option value="" disabled>Select property type</option>
                  {propertyTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">Property or project name (optional)
                <input className="field" name="property" maxLength={160} />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">Minimum budget ({currency})
                <input className="field" name="minBudget" type="number" inputMode="decimal" min={0} max={9999999999999} step="0.01" required />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">Maximum budget ({currency})
                <input className="field" name="maxBudget" type="number" inputMode="decimal" min={0} max={9999999999999} step="0.01" required />
              </label>
              <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">Requirements
                <textarea className="field min-h-24" name="message" minLength={2} maxLength={2000}
                  placeholder="Tell us about your preferred size, features, or timeline." required />
              </label>
              <div className="absolute -left-[9999px]" aria-hidden="true">
                <label>Website <input name="website" tabIndex={-1} autoComplete="off" /></label>
              </div>
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm leading-5 sm:col-span-2">
                <input type="checkbox" name="consent" className="mt-0.5 accent-teal-700" required />
                <span>I agree that the property team may use these details to contact me by phone or email about this enquiry.</span>
              </label>
            </fieldset>
            {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
            <button type="submit" className="button-primary w-full disabled:opacity-60 sm:w-auto" disabled={sending}>
              <Send size={15} aria-hidden /> {sending ? 'Submitting…' : 'Submit enquiry'}
            </button>
          </form>}
      </section>
    </div>
  </main>;
}
