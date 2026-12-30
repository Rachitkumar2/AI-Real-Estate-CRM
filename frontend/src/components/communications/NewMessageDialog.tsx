import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Search, X } from 'lucide-react';
import { ApiError, crmApi } from '../../services/api/client';
import type { CommunicationCapabilities, Lead } from '../../types/api';
import { LoadingState } from '../ui/LoadingState';
import { InboxComposer, messageChannels, messageUnavailableReason, type MessageChannel } from './InboxComposer';

type LeadSearchResult = { query: string; leads: Lead[]; pages: number } | { query: string; error: string };

export function NewMessageDialog({ initialChannel, capabilities, capabilitiesError, onClose, onSent, onAttempt, onRefresh }: {
  initialChannel?: MessageChannel;
  capabilities?: CommunicationCapabilities;
  capabilitiesError?: string;
  onClose: () => void;
  onSent: (leadId: string, channel: MessageChannel, notice: string) => void;
  onAttempt: () => void;
  onRefresh: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const channelField = useRef<HTMLSelectElement>(null);
  const headingId = useId();
  const channelId = useId();
  const [lead, setLead] = useState<Lead>();
  const [channel, setChannel] = useState<MessageChannel | undefined>(initialChannel);
  const [sending, setSending] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<LeadSearchResult>();
  const query = new URLSearchParams({ search: search.trim(), page: String(page), limit: '10', sortBy: 'fullName', sortOrder: 'asc' }).toString();
  const resultKey = `${retry}:${query}`;
  const current = result?.query === resultKey ? result : undefined;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => { if (lead) channelField.current?.focus(); }, [lead]);

  useEffect(() => {
    if (lead) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void crmApi.listLeads(query, controller.signal).then(({ data, pagination }) => {
        if (!controller.signal.aborted) setResult({ query: resultKey, leads: data, pages: pagination?.totalPages ?? 1 });
      }).catch((cause: unknown) => {
        if (!controller.signal.aborted) setResult({ query: resultKey, error: cause instanceof ApiError ? cause.message : 'Unable to search leads.' });
      });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [lead, query, resultKey]);

  return <dialog ref={dialog} aria-labelledby={headingId} onCancel={(event) => {
    event.preventDefault();
    if (!sending) onClose();
  }} className="fixed inset-0 m-auto max-h-[92dvh] w-[min(36rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/45">
    <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
      <h2 id={headingId} className="text-lg font-semibold">New Message</h2>
      <button type="button" aria-label="Close new message" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-50" disabled={sending} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="space-y-4 p-4 sm:p-5">
      {!lead ? <>
        <label className="block text-sm font-medium">Search leads
          <span className="relative mt-1 block">
            <Search className="pointer-events-none absolute left-3 top-3.5 text-slate-500" size={16} />
            <input type="search" autoFocus className="field pl-9!" placeholder="Name, phone, or email" maxLength={150}
              value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
          </span>
        </label>
        {!current ? <LoadingState label="Searching leads" /> : 'error' in current ? (
          <p role="alert" className="text-sm text-red-700">{current.error} <button type="button" className="underline" onClick={() => setRetry(retry + 1)}>Retry</button></p>
        ) : current.leads.length ? <>
          <ul aria-label="Matching leads" className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {current.leads.map((match) => <li key={match.id}>
              <button type="button" className="w-full space-y-1 rounded-lg px-3 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-teal-600"
                onClick={() => setLead(match)}>
                <span className="block break-words text-sm font-semibold">{match.fullName}</span>
                <span className="flex flex-wrap gap-x-3 gap-y-1 break-all text-xs text-slate-600">
                  <span>{match.phone?.trim() || 'No phone'}</span><span>{match.email?.trim() || 'No email'}</span>
                </span>
                <span className="block break-words text-xs text-slate-600">{match.owner?.name ? `Assigned to ${match.owner.name}` : 'Unassigned'}</span>
              </button>
            </li>)}
          </ul>
          {current.pages > 1 && <div className="flex items-center justify-between gap-2 text-xs">
            <button type="button" className="button-secondary px-2! py-1! text-xs!" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous leads</button>
            <span>Page {page} of {current.pages}</span>
            <button type="button" className="button-secondary px-2! py-1! text-xs!" disabled={page >= current.pages} onClick={() => setPage(page + 1)}>Next leads</button>
          </div>}
        </> : <p className="text-sm text-slate-600">No matching leads.</p>}
      </> : <>
        <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-slate-50 p-3">
          <div className="min-w-0 space-y-1">
            <p className="break-words font-semibold">{lead.fullName}</p>
            <p className="break-words text-xs text-slate-600">{lead.owner?.name ? `Assigned to ${lead.owner.name}` : 'Unassigned'}</p>
          </div>
          <button type="button" className="button-secondary px-2! py-1! text-xs!" disabled={sending} onClick={() => setLead(undefined)}><ArrowLeft size={14} /> Change lead</button>
        </div>
        <div>
          <label htmlFor={channelId} className="block text-sm font-medium">Channel</label>
          <select id={channelId} ref={channelField} className="field mt-1" value={channel ?? ''} disabled={sending}
            onChange={(event) => setChannel(event.target.value ? event.target.value as MessageChannel : undefined)}>
            <option value="" disabled>Choose a channel</option>
            {Object.entries(messageChannels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </div>
        {channel && <>
          {channel !== 'EMAIL' && <p className="break-words text-sm text-slate-700">Recipient phone · {lead.phone?.trim() || 'Unavailable'}</p>}
          <InboxComposer key={`${lead.id}:${channel}`} lead={lead} channel={channel} newMessage
            unavailableReason={messageUnavailableReason(channel, capabilities, capabilitiesError)}
            onSendingChange={setSending} onSent={(notice) => {
              if (dialog.current?.open) {
                if (notice) onSent(lead.id, channel, notice);
                else onAttempt();
              }
            }} />
          {(capabilitiesError || (channel === 'EMAIL' && capabilities?.gmailStatusUnavailable)) &&
            <button type="button" className="text-sm font-medium text-teal-800 underline" onClick={onRefresh}>Retry provider check</button>}
        </>}
      </>}
    </div>
  </dialog>;
}
