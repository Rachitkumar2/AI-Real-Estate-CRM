import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Mail, MessageCircle, Phone, RefreshCw, Search, Send, ShieldAlert, Smartphone, Sparkles, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError, crmApi } from '../services/api/client';
import type { CommunicationCapabilities, CommunicationEvent, CommunicationChannel, Lead } from '../types/api';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { conversationHistory as messageHistory, retainSelectedConversation, shouldScrollToLatest } from '../utils/communicationHistory';

const tabs: Array<{ label: string; value: string; icon: typeof MessageCircle }> = [
  { label: 'All', value: 'ALL', icon: MessageCircle }, { label: 'WhatsApp', value: 'WHATSAPP', icon: MessageCircle },
  { label: 'SMS', value: 'SMS', icon: Smartphone }, { label: 'Email', value: 'EMAIL', icon: Mail },
  { label: 'Calls', value: 'CALL', icon: Phone }, { label: 'Activities', value: 'ACTIVITY', icon: Check },
];
const messageChannels = new Set(['WHATSAPP', 'SMS', 'EMAIL']);
const pretty = (value?: string | null) => value ? value.replaceAll('_', ' ') : '—';
const iconFor = (channel: string) => channel === 'EMAIL' ? <Mail size={16} /> : channel === 'SMS' ? <Smartphone size={16} /> : channel === 'CALL' ? <Phone size={16} /> : <MessageCircle size={16} />;

export function CommunicationInboxPage() {
  const [tab, setTab] = useState('ALL'); const [search, setSearch] = useState(''); const [events, setEvents] = useState<CommunicationEvent[]>([]); const [selected, setSelected] = useState<CommunicationEvent | null>(null); const [history, setHistory] = useState<CommunicationEvent[]>([]); const [capabilities, setCapabilities] = useState<CommunicationCapabilities | null>(null); const [loading, setLoading] = useState(true); const [historyLoading, setHistoryLoading] = useState(false); const [error, setError] = useState(''); const [composerError, setComposerError] = useState(''); const [notice, setNotice] = useState(''); const [body, setBody] = useState(''); const [subject, setSubject] = useState(''); const [recipient, setRecipient] = useState(''); const [composerChannel, setComposerChannel] = useState<CommunicationChannel>('WHATSAPP'); const [sending, setSending] = useState(false); const [recordingUrl] = useState<string | null>(null);
  const [emailLead, setEmailLead] = useState<Lead | null>(null);
  const [leadPickerOpen, setLeadPickerOpen] = useState(false);
  const [leadSearch, setLeadSearch] = useState('');
  const [leadOptions, setLeadOptions] = useState<Lead[]>([]);
  const [leadPickerLoading, setLeadPickerLoading] = useState(false);
  const [leadPickerError, setLeadPickerError] = useState('');
  const [historyVersion, setHistoryVersion] = useState(0);
  const [aiLanguage, setAiLanguage] = useState<'en' | 'hi' | 'hinglish'>('en');
  const [draftingAi, setDraftingAi] = useState(false);
  const activeLead = emailLead ?? selected?.lead;
  const activeLeadId = activeLead?.id;

  const messageListRef = useRef<HTMLDivElement>(null); const nearBottomRef = useRef(true); const forceBottomRef = useRef(false);
  const load = async () => { setLoading(true); setError(''); try { const query = new URLSearchParams({ channel: tab, page: '1', limit: '100' }); if (search.trim()) query.set('search', search.trim()); const [inbox, currentCapabilities] = await Promise.all([crmApi.getInbox(query.toString()), crmApi.getCommunicationCapabilities()]); setEvents(inbox.data); setCapabilities(currentCapabilities); if (!selected && inbox.data[0]) setSelected(inbox.data[0]); else if (selected) setSelected(retainSelectedConversation(inbox.data, selected)); } catch (cause) { setError(cause instanceof ApiError ? cause.message : 'Unable to load communications.'); } finally { setLoading(false); } };
  useEffect(() => { void load(); }, [tab]);
  useEffect(() => { const timer = window.setInterval(() => { void load(); }, 10000); return () => window.clearInterval(timer); }, [tab, search, selected?.conversationKey]);
  useEffect(() => {
    if (!leadPickerOpen) return;
    let current = true;
    setLeadOptions([]);
    setLeadPickerLoading(true);
    setLeadPickerError('');
    const timer = window.setTimeout(async () => {
      const query = new URLSearchParams({ limit: '25', sortBy: 'fullName', sortOrder: 'asc' });
      if (leadSearch.trim()) query.set('search', leadSearch.trim());
      try {
        const results = await crmApi.getLeads(query.toString());
        if (current) setLeadOptions(results);
      } catch (cause) {
        if (current) setLeadPickerError(cause instanceof ApiError ? cause.message : 'Unable to load leads.');
      } finally {
        if (current) setLeadPickerLoading(false);
      }
    }, 200);
    return () => { current = false; window.clearTimeout(timer); };
  }, [leadPickerOpen, leadSearch]);

  useEffect(() => {
    setRecipient(activeLead?.email ?? '');
    setSubject('');
    setBody('');
    setComposerError('');
    setNotice('');
  }, [activeLeadId, activeLead?.email]);

  useEffect(() => {
    setHistory([]);
    if (!activeLeadId) { setHistoryLoading(false); return; }
    let current = true;
    forceBottomRef.current = true;
    nearBottomRef.current = true;
    setHistoryLoading(true);
    void crmApi.getLeadCommunicationHistory(activeLeadId)
      .then((result) => { if (current) setHistory(result); })
      .catch(() => { if (current) setError('Unable to load communication history for this lead.'); })
      .finally(() => { if (current) setHistoryLoading(false); });
    return () => { current = false; };
  }, [activeLeadId, historyVersion]);

  const emailHistory = Boolean(emailLead && composerChannel === 'EMAIL') || tab === 'EMAIL';
  const visibleMessages = useMemo(
    () => messageHistory(history).filter((item) => emailHistory ? item.channel === 'EMAIL' : messageChannels.has(item.channel)),
    [history, emailHistory],
  );
  const scrollToBottom = useCallback(() => { const element = messageListRef.current; if (element) element.scrollTop = element.scrollHeight; }, []);
  useEffect(() => { if (!visibleMessages.length || !shouldScrollToLatest(forceBottomRef.current, nearBottomRef.current)) return; const frame = window.requestAnimationFrame(() => scrollToBottom()); forceBottomRef.current = false; return () => window.cancelAnimationFrame(frame); }, [visibleMessages, scrollToBottom]);
  const handleMessageScroll = () => { const element = messageListRef.current; if (element) nearBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80; };
  const availableChannels = useMemo(() => ({ WHATSAPP: capabilities?.whatsappConfigured ?? false, SMS: capabilities?.smsConfigured ?? false, EMAIL: Boolean(capabilities?.gmailConfigured && capabilities?.gmailConnected) }), [capabilities]);
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeLeadId || sending) return;
    setComposerError('');
    setNotice('');
    const message = body.trim();
    const channel = composerChannel as keyof typeof availableChannels;
    if (!message) { setComposerError('Message body is required.'); return; }
    if (!availableChannels[channel]) { setComposerError('This channel is not configured or connected.'); return; }
    if (channel === 'EMAIL' && (!recipient.trim() || !subject.trim())) {
      setComposerError('Email recipient and subject are required.');
      return;
    }
    setSending(true);
    try {
      if (channel === 'WHATSAPP') await crmApi.sendWhatsApp({ leadId: activeLeadId, body: message });
      else if (channel === 'SMS') await crmApi.sendSms({ leadId: activeLeadId, body: message });
      else await crmApi.sendEmail({ leadId: activeLeadId, to: recipient.trim(), subject: subject.trim(), body: message });
      setBody('');
      setNotice(`${pretty(channel)} sent successfully.`);
      setHistoryVersion((version) => version + 1);
      void load();
    } catch (cause) {
      setComposerError(cause instanceof ApiError ? cause.message : 'Unable to send this message.');
    } finally {
      setSending(false);
    }
  };

  const connectGmail = async () => {
    try {
      const result = await crmApi.startGmailOAuth();
      window.open(result.authorizationUrl, '_blank', 'noopener,noreferrer');
    } catch (cause) {
      setComposerError(cause instanceof ApiError ? cause.message : 'Unable to start Gmail OAuth.');
    }
  };

  const draftAiReply = async () => {
    if (!activeLeadId || draftingAi) return;
    setDraftingAi(true);
    setComposerError('');
    setNotice('');
    try {
      const insight = await crmApi.suggestReply(activeLeadId, { channel: composerChannel as 'WHATSAPP' | 'SMS' | 'EMAIL', language: aiLanguage });
      if (insight.output?.draftMessage) setBody(String(insight.output.draftMessage));
      if (composerChannel === 'EMAIL' && insight.output?.subject && !subject.trim()) setSubject(String(insight.output.subject));
      setNotice('AI draft inserted for your review. Edit before clicking Send.');
    } catch (cause) {
      setComposerError(cause instanceof ApiError ? cause.message : 'Unable to generate AI draft.');
    } finally {
      setDraftingAi(false);
    }
  };

  const chooseEmailLead = (id: string) => {
    const lead = leadOptions.find((item) => item.id === id);
    if (!lead) return;
    setEmailLead(lead);
    setComposerChannel('EMAIL');
    setTab('EMAIL');
    setLeadPickerOpen(false);
  };

  return <div className="space-y-5"><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="eyebrow">Unified communications</p><h1 className="page-title">Inbox</h1><p className="mt-2 text-sm text-slate-500">Actual provider messages linked to your leads.</p></div><div className="flex gap-2"><button className="button-secondary" onClick={() => void load()}><RefreshCw size={16} /> Refresh</button>{capabilities?.gmailConfigured && (
      <button type="button" className="button-secondary" onClick={() => void connectGmail()}>
        {capabilities.gmailConnected ? 'Reconnect Gmail' : 'Connect Gmail'}
      </button>
    )}{capabilities?.gmailConnected && (
      <button type="button" className="button-primary" disabled={sending} aria-expanded={leadPickerOpen} onClick={() => setLeadPickerOpen((open) => !open)}>
        <Mail size={16} /> Email a lead
      </button>
    )}</div></div>
    {leadPickerOpen && <div className="card grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Search leads
        <input className="field mt-1" value={leadSearch} onChange={(event) => setLeadSearch(event.target.value)} placeholder="Name, phone, or email" />
      </label>
      <label className="text-sm">Choose a lead
        <select className="field mt-1" value="" disabled={leadPickerLoading || sending} onChange={(event) => chooseEmailLead(event.target.value)}>
          <option value="">{leadPickerLoading ? 'Searching…' : leadOptions.length ? 'Select a lead' : 'No matching leads'}</option>
          {leadOptions.map((lead) => <option key={lead.id} value={lead.id}>{lead.fullName}{lead.email ? ` · ${lead.email}` : ''}</option>)}
        </select>
      </label>
      {leadPickerError && <p role="alert" className="text-sm text-red-700">{leadPickerError}</p>}
    </div>}
    {error && <div className="card border-red-200 bg-red-50 text-sm text-red-700">{error}</div>}{composerError && <div className="card border-red-200 bg-red-50 text-sm text-red-700">{composerError}</div>}{notice && <div className="card border-emerald-200 bg-emerald-50 text-sm text-emerald-700">{notice}</div>}<div className="grid min-h-[640px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:grid-cols-[280px_minmax(0,1fr)_300px]"><aside className="border-b border-slate-200 xl:border-b-0 xl:border-r"><div className="border-b border-slate-100 p-4"><div className="relative"><Search className="absolute left-3 top-3 text-slate-400" size={16} /><input className="field pl-9" placeholder="Search conversations" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void load(); }} /></div></div><div className="flex gap-1 overflow-x-auto border-b border-slate-100 p-2 xl:block xl:space-y-1 xl:border-b-0">{tabs.map((tabItem) => { const Icon = tabItem.icon; return <button key={tabItem.value} className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm ${tab === tabItem.value ? 'bg-teal-50 font-semibold text-teal-800' : 'text-slate-500 hover:bg-slate-50'}`} onClick={() => setTab(tabItem.value)}><Icon size={16} />{tabItem.label}</button>; })}</div><div className="max-h-[430px] overflow-y-auto border-t border-slate-100 xl:border-t-0">{loading ? <div className="p-5"><LoadingState label="Loading inbox" /></div> : events.length ? events.map((item) => <button key={`${item.kind}-${item.id}`} className={`w-full border-b border-slate-100 p-4 text-left hover:bg-slate-50 ${!emailLead && (selected?.conversationKey === item.conversationKey || selected?.id === item.id) ? 'bg-teal-50/60' : ''}`} disabled={sending} onClick={() => { setEmailLead(null); setSelected(item); if (item.channel === 'EMAIL') setComposerChannel('EMAIL'); }}><div className="flex items-start justify-between gap-2"><span className="flex min-w-0 items-center gap-2 font-medium text-slate-800">{iconFor(item.channel)}<span className="truncate">{item.lead?.fullName || 'Unlinked communication'}</span></span><span className="shrink-0 text-[11px] text-slate-400">{new Date(item.timestamp).toLocaleDateString()}</span></div><p className="mt-1 truncate text-xs text-slate-500">{item.subject || item.body || pretty(item.status)}</p><p className="mt-1 text-[11px] uppercase tracking-wide text-slate-400">{item.kind === 'ACTIVITY' ? 'CRM activity' : `${pretty(item.channel)} · ${pretty(item.direction)}`}</p></button>) : <div className="p-5"><EmptyState title="No conversations" description="No matching provider conversations are available." icon={<MessageCircle size={24} />} /></div>}</div></aside><main className="min-w-0 border-b border-slate-200 xl:border-b-0 xl:border-r"><div className="flex h-full flex-col">{activeLead ? <><div className="border-b border-slate-100 p-5"><div className="flex items-center justify-between"><div><p className="text-xs uppercase tracking-wide text-teal-700">{pretty(emailLead ? 'EMAIL' : selected?.channel)}</p><h2 className="mt-1 text-lg font-semibold text-slate-900">{activeLead.fullName}</h2><p className="mt-1 text-sm text-slate-500">{activeLead.phone || activeLead.email || 'No contact details'}</p></div><ChevronRight className="text-slate-300" /></div></div><div ref={messageListRef} onScroll={handleMessageScroll} className="flex-1 space-y-3 overflow-y-auto p-5">{historyLoading ? <LoadingState label="Loading conversation" /> : visibleMessages.length ? visibleMessages.map((item) => <div key={item.id} className={`flex ${item.direction === 'OUTBOUND' ? 'justify-end' : 'justify-start'}`}><div className={`max-w-[85%] rounded-2xl p-4 ${item.direction === 'OUTBOUND' ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-800'}`}><div className="mb-2 flex items-center justify-between gap-4 text-[11px] opacity-70"><span>{pretty(item.channel)} · {pretty(item.status)}</span><span>{new Date(item.timestamp).toLocaleString()}</span></div>{item.subject && <p className="mb-1 font-semibold">{item.subject}</p>}<p className="whitespace-pre-wrap text-sm">{item.body || 'Message without text'}</p></div></div>) : <EmptyState title="No messages" description={emailHistory ? "No email history for this lead yet." : "This conversation has no WhatsApp, SMS, or email messages yet."} icon={<MessageCircle size={24} />} />}</div>{recordingUrl && <div className="border-t border-slate-100 p-4"><audio controls src={recordingUrl} className="w-full" /></div>}<form onSubmit={send} className="border-t border-slate-100 p-4"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap gap-2">{(['WHATSAPP', 'SMS', 'EMAIL'] as const).map((channel) => <button type="button" key={channel} disabled={!availableChannels[channel]} className={`rounded-lg px-3 py-2 text-xs font-semibold ${composerChannel === channel ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600'} disabled:cursor-not-allowed disabled:opacity-40`} onClick={() => setComposerChannel(channel)}>{channel}</button>)}</div><div className="flex items-center gap-2"><select className="field w-auto py-1.5 text-xs" value={aiLanguage} onChange={(e) => setAiLanguage(e.target.value as 'en' | 'hi' | 'hinglish')}><option value="en">EN</option><option value="hi">HI</option><option value="hinglish">Hinglish</option></select><button type="button" className="button-secondary py-1.5 text-xs" disabled={draftingAi || sending} onClick={() => void draftAiReply()}><Sparkles size={14} /> {draftingAi ? 'Drafting…' : 'AI Draft'}</button></div></div>{composerChannel === 'EMAIL' && <div className="mb-3 grid gap-2 sm:grid-cols-2"><input className="field" type="email" placeholder="Recipient email" value={recipient} onChange={(e) => setRecipient(e.target.value)} /><input className="field" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} /></div>}<div className="flex gap-2"><textarea className="field min-h-12 flex-1" placeholder={`Write a ${composerChannel.toLowerCase()} message…`} value={body} onChange={(e) => setBody(e.target.value)} /><button className="button-primary self-end" disabled={sending || !availableChannels[composerChannel as 'WHATSAPP' | 'SMS' | 'EMAIL']}><Send size={16} /> Send</button></div>{composerChannel === 'EMAIL' && !capabilities?.gmailConnected && <p className="mt-2 text-xs text-amber-700">Connect Gmail before composing email.</p>}</form></> : <div className="grid h-full place-items-center p-8"><EmptyState title="Select a conversation" description="Choose a conversation or select Email a lead to start a new one." icon={<MessageCircle size={28} />} /></div>}</div></main><aside className="p-5">{activeLead ? <div className="space-y-5"><div><p className="section-kicker">Linked lead</p><h2 className="section-title">{activeLead.fullName}</h2></div><div className="space-y-3 rounded-xl bg-slate-50 p-4 text-sm"><p><span className="text-slate-400">Phone</span><br />{activeLead.phone || '—'}</p><p><span className="text-slate-400">Email</span><br />{activeLead.email || '—'}</p></div><Link className="button-primary w-full" to={`/leads/${activeLead.id}`}><UserRound size={16} /> Open Customer 360°</Link>{capabilities && <div className="space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-500"><p className="font-semibold text-slate-700">Provider availability</p><p>WhatsApp: {capabilities.whatsappConfigured ? 'Configured' : 'Unavailable'}</p><p>SMS: {capabilities.smsConfigured ? 'Configured' : 'Unavailable'}</p><p>Exotel: {capabilities.exotelConfigured ? 'Configured' : 'Unavailable'}</p><p>Gmail: {capabilities.gmailConnected ? `Connected${capabilities.gmailAddress ? ` (${capabilities.gmailAddress})` : ''}` : capabilities.gmailConfigured ? 'Needs connection' : 'Unavailable'}</p></div>}</div> : <div className="text-center text-sm text-slate-500"><ShieldAlert className="mx-auto mb-3 text-slate-300" size={28} />Select a lead-linked conversation.</div>}</aside></div></div>;
}
