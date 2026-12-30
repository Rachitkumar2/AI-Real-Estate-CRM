import { useEffect, useId, useState, type FormEvent } from 'react';
import { ApiError, crmApi } from '../../services/api/client';
import type { Lead, LeadConsentChannel, LeadConsentSettings, LeadConsentSource } from '../../types/api';

const channels = { EMAIL: 'Email', WHATSAPP: 'WhatsApp', SMS: 'SMS', CALL: 'Phone calls' } satisfies Record<LeadConsentChannel, string>;
const manualSources = {
  EMAIL_REPLY: 'Email reply',
  PHONE_CONVERSATION: 'Phone conversation',
  MESSAGING_CONVERSATION: 'Messaging conversation',
  WRITTEN_FORM: 'Written or online form',
  IN_PERSON: 'In person',
  OTHER: 'Other',
} satisfies Record<LeadConsentSource, string>;
const sources: Record<string, string> = {
  ...manualSources,
  PUBLIC_ENQUIRY: 'Public enquiry form',
  CONTACT_CHANGED: 'Contact details changed',
  INBOUND_OPT_OUT: 'Incoming opt-out message',
};
const sourceLabel = (source?: string | null) => source ? sources[source] ?? 'Source unavailable' : 'Source not recorded';

export function LeadConsentPanel({ lead, format, initialChannel = 'EMAIL', onChanged }: {
  lead: Pick<Lead, 'id' | 'email'> & { phone?: string | null };
  format: Intl.DateTimeFormat;
  initialChannel?: LeadConsentChannel;
  onChanged?: (channel: LeadConsentChannel, allowed: boolean) => void;
}) {
  const headingId = useId();
  const [settings, setSettings] = useState<LeadConsentSettings>();
  const [channel, setChannel] = useState<LeadConsentChannel>(initialChannel);
  const [source, setSource] = useState<LeadConsentSource | ''>('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void crmApi.getLeadConsent(lead.id, controller.signal).then((result) => {
      if (!controller.signal.aborted) setSettings(result);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setLoadError(cause instanceof ApiError ? cause.message : 'Unable to load consent.');
    });
    return () => controller.abort();
  }, [lead.id, revision]);

  const reload = () => {
    setSettings(undefined);
    setLoadError('');
    setRevision((value) => value + 1);
  };
  const current = settings?.[channel];
  const contact = (channel === 'EMAIL' ? lead.email : lead.phone)?.trim() || null;
  const consentLabel = channel === 'CALL' ? 'call' : channel === 'EMAIL' ? 'email' : channels[channel];
  const action = current?.allowed ? 'Revoke' : 'Grant';
  const history = settings?.history ?? [];

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!current || !source || saving || (!current.allowed && (!contact || !confirmed))) return;
    setSaving(true);
    setSaveError('');
    setNotice('');
    try {
      await crmApi.updateLeadConsent(lead.id, { [channel]: !current.allowed, source, expectedContact: contact });
      setNotice(`${channels[channel]} consent ${current.allowed ? 'revoked' : 'granted'}.`);
      setSource('');
      setConfirmed(false);
      reload();
      onChanged?.(channel, !current.allowed);
    } catch (cause) {
      setSaveError(cause instanceof ApiError ? cause.message : 'Unable to save consent.');
    } finally {
      setSaving(false);
    }
  };

  return <section aria-labelledby={headingId} className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
    <h2 id={headingId} className="text-base font-semibold text-slate-900">Communication consent</h2>
    {notice && <p role="status" className="text-sm text-teal-800">{notice}</p>}
    {loadError ? <div className="space-y-2">
      <p role="alert" className="text-sm text-rose-700">{loadError}</p>
      <button type="button" className="button-secondary" onClick={reload}>Retry loading consent</button>
    </div> : !settings && <p role="status" className="text-sm text-slate-600">Loading consent…</p>}
    {current && <form onSubmit={save} className="space-y-2">
      <fieldset disabled={saving} className="min-w-0 space-y-2">
        <label className="block text-sm font-medium text-slate-700">Consent channel
          <select className="field mt-1" value={channel} onChange={(event) => {
            setChannel(event.target.value as LeadConsentChannel);
            setSource('');
            setConfirmed(false);
            setSaveError('');
            setNotice('');
          }}>
            {Object.entries(channels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <div className="space-y-1 rounded-lg bg-slate-50 p-2 text-sm text-slate-700">
          {contact && <p className="break-words">{contact}</p>}
          <p className={current.allowed ? 'font-medium text-teal-800' : 'font-medium text-slate-900'}>
            {current.allowed ? 'Consent granted' : current.source === 'CONTACT_CHANGED' ? 'Fresh consent required after contact change' : 'No current consent'}
          </p>
          {current.updatedAt && <p className="text-xs">
            <time dateTime={current.updatedAt}>{format.format(new Date(current.updatedAt))}</time> · {sourceLabel(current.source)}
          </p>}
        </div>
        {!contact && !current.allowed ? <p className="text-sm text-slate-700">Add {channel === 'EMAIL' ? 'an email address' : 'a phone number'} in Edit lead before recording consent.</p> : <>
          <label className="block text-sm font-medium text-slate-700">Consent source
            <select className="field mt-1" required value={source} onChange={(event) => setSource(event.target.value as LeadConsentSource | '')}>
              <option value="">Select how consent was communicated</option>
              {Object.entries(manualSources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {!current.allowed && <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-1 accent-teal-700" required checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            The lead gave consent for this contact and channel.
          </label>}
          <button type="submit" className={current.allowed ? 'button-secondary' : 'button-primary'} disabled={!source || (!current.allowed && !confirmed)}>
            {saving ? 'Saving consent…' : `${action} ${consentLabel} consent`}
          </button>
        </>}
      </fieldset>
      {saveError && <p role="alert" className="text-sm text-rose-700">{saveError}</p>}
    </form>}
    <details className="border-t border-slate-200 pt-2" hidden={!settings}>
      <summary className="cursor-pointer text-sm font-medium text-teal-800">Consent history</summary>
      {history.length ? <ol aria-label="Consent history, newest first" className="mt-2 max-h-80 space-y-2 overflow-y-auto">
        {history.map((entry) => <li key={entry.id} className="space-y-1 rounded-lg border border-slate-200 p-2 text-sm">
          <p className="font-medium text-slate-900">{channels[entry.channel] ?? entry.channel} · {entry.allowed ? 'Granted' : entry.source === 'CONTACT_CHANGED' ? 'Invalidated' : 'Revoked'}</p>
          <p className="break-words text-slate-700">{sourceLabel(entry.source)}{entry.actorName && ` · ${entry.actorName}`}</p>
          <time className="block text-xs text-slate-600" dateTime={entry.createdAt}>{format.format(new Date(entry.createdAt))}</time>
        </li>)}
      </ol> : <p className="mt-2 text-sm text-slate-600">No consent changes recorded.</p>}
    </details>
  </section>;
}
