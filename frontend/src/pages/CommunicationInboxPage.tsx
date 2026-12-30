import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Mail, MessageCircle, Phone, Plus, RefreshCw, Search, Smartphone } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CallRecording } from '../components/communications/CallRecording';
import { ContactConsentControls, needsContactConsent } from '../components/communications/ContactConsentControls';
import { InboxComposer, messageUnavailableReason, type MessageChannel } from '../components/communications/InboxComposer';
import { NewMessageDialog } from '../components/communications/NewMessageDialog';
import { InboxLeadContext } from '../components/communications/InboxLeadContext';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { ApiError, crmApi } from '../services/api/client';
import { useAuth } from '../contexts/AuthContext';
import type { CommunicationCapabilities, CommunicationChannel, CommunicationEvent } from '../types/api';
import { conversationHistory, conversationKey, inboxConversations, shouldScrollToLatest, type InboxChannelFilter } from '../utils/communicationHistory';
import { inboxLink, type InboxDraft } from '../utils/inboxLink';

const channels = {
  WHATSAPP: { label: 'WhatsApp', Icon: MessageCircle },
  SMS: { label: 'SMS', Icon: Smartphone },
  EMAIL: { label: 'Email', Icon: Mail },
  CALL: { label: 'Calls', Icon: Phone },
  ACTIVITY: { label: 'Activities', Icon: Activity },
} satisfies Record<CommunicationChannel, { label: string; Icon: typeof Mail }>;
type InboxTab = InboxChannelFilter;
type LinkedLead = NonNullable<CommunicationEvent['lead']>;
const tabs: InboxTab[] = ['ALL', 'WHATSAPP', 'SMS', 'EMAIL', 'CALL', 'ACTIVITY'];
const messageChannels: MessageChannel[] = ['WHATSAPP', 'SMS', 'EMAIL'];
const isMessageChannel = (value: string | undefined): value is MessageChannel => value !== undefined && messageChannels.some((channel) => channel === value);
const label = (value?: string | null) => value?.toLowerCase().replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase());
const direction = (item: CommunicationEvent) => item.direction === 'INBOUND' ? 'Incoming' : item.direction === 'OUTBOUND' ? 'Outgoing' : undefined;
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dateLabel = (timestamp: string) => dateTime.format(new Date(timestamp));
const describeError = (cause: unknown, fallback: string) => cause instanceof ApiError ? cause.message : fallback;

export function CommunicationInboxPage() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.delete('gmail');
  const requestedChannel = params.get('channel') as InboxTab | null;
  const leadId = params.get('leadId') ?? undefined;
  const tab = requestedChannel && tabs.includes(requestedChannel) ? requestedChannel : 'ALL';
  return <InboxWorkspace key={params.toString()} initialTab={tab} leadId={leadId} draft={location.state?.draft} />;
}

function InboxWorkspace({ initialTab, leadId, draft }: { initialTab: InboxTab; leadId?: string; draft?: InboxDraft }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [tab, setTab] = useState<InboxTab>(initialTab);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [hot, setHot] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [view, setView] = useState(0);
  const [selectedKey, setSelectedKey] = useState('');
  const [linkedLead, setLinkedLead] = useState<LinkedLead>();
  const [leadError, setLeadError] = useState('');
  const [result, setResult] = useState<{ scope: string; events: CommunicationEvent[]; pages: number }>();
  const [failure, setFailure] = useState<{ scope: string; message: string }>();
  const [capabilities, setCapabilities] = useState<CommunicationCapabilities>();
  const [connectionError, setConnectionError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [syncingMail, setSyncingMail] = useState(false);
  const [mailNotice, setMailNotice] = useState('');
  const [newMessageOpen, setNewMessageOpen] = useState(false);
  const [capabilitiesError, setCapabilitiesError] = useState('');
  const panel = useRef<HTMLElement>(null);

  const query = new URLSearchParams({ channel: tab, search: search.trim(), page: String(page), limit: '30',
    ...(leadId ? { leadId } : {}), ...(status ? { status } : {}), ...(followUp ? { followUp } : {}), ...(hot ? { hot: 'true' } : {}) }).toString();
  const scope = `${view}:${query}`;
  const currentResult = result?.scope === scope ? result : undefined;
  const listError = failure?.scope === scope ? failure.message : undefined;
  const loaded = currentResult !== undefined;
  const visible = loaded ? inboxConversations(currentResult.events, tab).filter((item) => !leadId || item.lead?.id === leadId) : [];
  const selected = selectedKey ? visible.find((item) => conversationKey(item) === selectedKey) : visible[0];
  const activeLead = leadId ? linkedLead : selected?.lead;
  const activeChannel = leadId ? linkedLead && (tab === 'ALL' ? selected?.channel : tab) : selected?.channel;
  const activeKey = activeLead && activeChannel ? `${activeChannel}:${activeLead.id}` : selected ? conversationKey(selected) : '';
  const initialDraft = leadId && tab === initialTab && view === 0 ? draft : undefined;
  const sendNotice = typeof location.state?.sendNotice === 'string' ? location.state.sendNotice : '';
  const readMessages = useRef(new Set<string>());
  const markRead = useCallback((item: CommunicationEvent) => {
    if (document.visibilityState !== 'visible' || readMessages.current.has(item.id) || !item.receivedAt) return;
    const receivedAt = item.receivedAt;
    const key = `${item.channel}:${item.lead?.id ?? `unlinked:${item.id}`}`;
    readMessages.current.add(item.id);
    void crmApi.markInboxRead(item.id).then(() => setResult((previous) => previous && ({
      ...previous, events: previous.events.map((summary) => summary.conversationKey === key
        && (!summary.receivedAt || summary.receivedAt <= receivedAt) ? { ...summary, unreadCount: 0 } : summary),
    }))).catch(() => readMessages.current.delete(item.id));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const gmailStatus = params.get('gmail');
    if (gmailStatus === 'connected') {
      setMailNotice('Gmail connected successfully.');
      setRevision((value) => value + 1);
    } else if (gmailStatus === 'error') {
      setConnectionError('Gmail connection failed. Please try connecting again.');
    } else {
      return;
    }

    params.delete('gmail');
    navigate({ pathname: location.pathname, search: params.toString(), hash: location.hash }, { replace: true, state: location.state });
  }, [location.pathname, location.search, location.hash, location.state, navigate]);

  useEffect(() => {
    if (selected && !selectedKey) setSelectedKey(conversationKey(selected));
  }, [selected, selectedKey]);

  useEffect(() => {
    if (!leadId) return;
    let current = true;
    void crmApi.getLead(leadId).then((lead) => {
      if (current) setLinkedLead({ id: lead.id, fullName: lead.fullName, phone: lead.phone, email: lead.email ?? null });
    }).catch((cause: unknown) => {
      if (current) setLeadError(describeError(cause, 'Unable to open this lead.'));
    });
    return () => { current = false; };
  }, [leadId]);

  useEffect(() => {
    const controller = new AbortController();
    setFailure(undefined);
    const timer = window.setTimeout(() => {
      void crmApi.getInbox(query, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          const pages = Math.max(1, result.pagination?.totalPages ?? 1);
          if (page > pages) {
            setSelectedKey('');
            setPage(pages);
          } else setResult({ scope, events: result.data, pages });
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted) {
            const message = cause instanceof ApiError && cause.status < 500 ? cause.message : 'Unable to load the inbox.';
            setFailure({ scope, message });
          }
        });
    }, 180);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [page, query, revision, scope]);

  useEffect(() => {
    let current = true;
    void crmApi.getCommunicationCapabilities()
      .then((result) => { if (current) { setCapabilities(result); setCapabilitiesError(''); } })
      .catch((cause: unknown) => { if (current) setCapabilitiesError(describeError(cause, 'Unable to check provider availability.')); });
    return () => { current = false; };
  }, [revision]);

  useEffect(() => {
    if (linkedLead && sendNotice && window.matchMedia('(max-width: 767px)').matches) panel.current?.focus();
  }, [linkedLead, sendNotice]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setRevision((value) => value + 1);
    }, 10000);
    return () => window.clearInterval(timer);
  }, []);

  const resetConversation = () => {
    setSelectedKey('');
    setView((current) => current + 1);
  };

  const changeTab = (value: InboxTab, customerId?: string) => {
    const contactId = customerId ?? leadId;
    if (contactId && (value !== tab || contactId !== leadId)) {
      navigate(inboxLink(contactId, value));
      return;
    }
    if (value === tab) return;
    resetConversation();
    setTab(value);
    setStatus('');
    setPage(1);
  };

  const focusConversation = () => {
    if (window.matchMedia('(max-width: 767px)').matches) panel.current?.focus();
  };

  const connectGmail = async () => {
    setConnecting(true);
    setConnectionError('');
    try {
      const result = await crmApi.startGmailOAuth();
      window.location.assign(result.authorizationUrl);
    } catch (cause) {
      setConnectionError(describeError(cause, 'Unable to start Gmail OAuth.'));
    } finally {
      setConnecting(false);
    }
  };

  const refresh = () => setRevision((value) => value + 1);
  const syncMail = async () => {
    setSyncingMail(true);
    setMailNotice('');
    setConnectionError('');
    try {
      const result = await crmApi.syncGmailInbox();
      setMailNotice(`Imported ${result.imported} messages. ${result.ambiguous} need contact review.${result.more ? ' The label exceeds the scan limit.' : ''}`);
      refresh();
    } catch (cause) {
      setConnectionError(describeError(cause, 'Unable to sync Gmail.'));
    } finally {
      setSyncingMail(false);
    }
  };
  const onNewMessageSent = (contactId: string, channel: MessageChannel, notice: string) => {
    setNewMessageOpen(false);
    refresh();
    const path = inboxLink(contactId, channel);
    navigate(path, { replace: path === location.pathname + location.search, state: { sendNotice: notice } });
  };
  const newMessageButton = () => <button type="button" className="button-primary" aria-haspopup="dialog" onClick={() => setNewMessageOpen(true)}>
    <Plus size={16} /> New Message
  </button>;

  return <div className="communication-inbox space-y-4">
    <header className="workspace-heading">
      <h1 className="page-title">Communication Inbox</h1>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="button-secondary" onClick={refresh}><RefreshCw size={16} /> Refresh</button>
        {newMessageButton()}
      </div>
    </header>
    {newMessageOpen && <NewMessageDialog initialChannel={isMessageChannel(tab) ? tab : undefined}
      capabilities={capabilities} capabilitiesError={capabilitiesError} onClose={() => setNewMessageOpen(false)}
      onSent={onNewMessageSent} onAttempt={refresh} onRefresh={refresh} />}

    <div className="grid overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm shadow-slate-200/50 md:grid-cols-[minmax(220px,1fr)_minmax(0,2fr)] xl:grid-cols-[minmax(210px,1fr)_minmax(0,2fr)_minmax(180px,.78fr)]">
      <section aria-label="Conversations" className="flex min-w-0 flex-col border-b border-slate-200 md:border-r md:border-b-0">
        <div className="space-y-3 border-b border-slate-200 bg-slate-50/70 p-3">
          {leadId && <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="break-words font-medium text-slate-700">{linkedLead?.fullName ?? 'Lead conversations'}</span>
            <Link to="/inbox" className="font-medium text-teal-800 underline">Clear lead filter</Link>
          </div>}
          {!leadId && <label className="relative block">
            <span className="sr-only">Search conversations</span>
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
            <input className="field pl-9!" type="search" placeholder="Search conversations" maxLength={150} value={search}
              onChange={(event) => { resetConversation(); setSearch(event.target.value); setPage(1); }} />
          </label>}
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by channel">
            {tabs.map((value) => <button type="button" key={value} aria-pressed={tab === value}
              className={`rounded-lg px-2 py-1.5 text-xs font-medium ${tab === value ? 'bg-teal-100 text-teal-900' : 'bg-slate-50 text-slate-700 hover:bg-slate-100'}`}
              onClick={() => changeTab(value)}>{value === 'ALL' ? 'All' : channels[value].label}</button>)}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select aria-label="Filter by delivery status" className="field text-xs!" value={status} onChange={(event) => { resetConversation(); setStatus(event.target.value); setPage(1); }}>
              <option value="">All statuses</option>{['QUEUED', 'SENT', 'DELIVERED', 'READ', 'RECEIVED', 'FAILED', 'MISSED', 'COMPLETED'].map((value) => <option key={value} value={value}>{label(value)}</option>)}
            </select>
            <select aria-label="Filter by follow-up" className="field text-xs!" value={followUp} onChange={(event) => { resetConversation(); setFollowUp(event.target.value); setPage(1); }}>
              <option value="">All follow-ups</option><option value="OVERDUE">Overdue</option><option value="UPCOMING">Upcoming</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={hot} onChange={(event) => { resetConversation(); setHot(event.target.checked); setPage(1); }} /> High-priority leads</label>
        </div>
        {listError && <p className="p-3 text-sm text-red-700" role="alert">{listError} <button type="button" className="underline" onClick={refresh}>Retry</button></p>}
        <div className="max-h-[38dvh] overflow-y-auto md:max-h-[62dvh]">
          {visible.length ? visible.map((item) => {
            const itemChannel = channels[item.channel];
            const Icon = itemChannel.Icon;
            return <button type="button" key={conversationKey(item)} aria-pressed={conversationKey(item) === activeKey}
              className="grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-2 border-b border-slate-100 px-3 py-3 text-left hover:bg-slate-50 aria-pressed:border-l-2 aria-pressed:border-l-teal-700 aria-pressed:bg-teal-50"
              onClick={() => { setSelectedKey(conversationKey(item)); focusConversation(); }}>
              <Icon size={17} className="mt-0.5 text-teal-700" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-slate-900">{item.lead?.fullName ?? 'Unlinked record'}</span>
                <span className="mt-1 block truncate text-xs text-slate-600">{item.subject || item.body || label(item.status) || itemChannel.label}</span>
                <span className="mt-1 flex flex-wrap gap-1 text-[11px]">
                  {!!item.unreadCount && <span className="badge badge-green">{item.unreadCount} unread</span>}
                  {item.lead?.priority === 'HIGH' && <span className="badge badge-amber">High priority</span>}
                  {item.lead?.nextFollowUpAt && <span className={`badge ${Date.parse(item.lead.nextFollowUpAt) < Date.now() ? 'badge-red' : ''}`} title={dateLabel(item.lead.nextFollowUpAt)}>
                    {Date.parse(item.lead.nextFollowUpAt) < Date.now() ? 'Follow-up overdue' : 'Follow-up scheduled'}
                  </span>}
                </span>
                <span className="mt-1 flex flex-wrap items-center justify-between gap-x-1 text-[11px] text-slate-600">
                  <span>{itemChannel.label}{direction(item) ? ` · ${direction(item)}` : ''}</span>
                  <time dateTime={item.timestamp}>{dateLabel(item.timestamp)}</time>
                </span>
              </span>
            </button>;
          }) : !listError && (loaded ? <EmptyState title="No conversations" description={search.trim() ? 'Try a different name, address, phone number, or message.' : 'There are no records in this channel.'} />
            : <div className="p-4"><LoadingState label="Loading inbox" /></div>)}
        </div>
        {loaded && currentResult.pages > 1 && <div className="flex items-center justify-between gap-1 border-t border-slate-100 p-2 text-xs">
          <button type="button" className="p-1 text-teal-800 disabled:text-slate-400" disabled={page === 1}
            onClick={() => { resetConversation(); setPage(page - 1); }}>Previous</button>
          <span>Page {page} of {currentResult.pages}</span>
          <button type="button" className="p-1 text-teal-800 disabled:text-slate-400" disabled={page === currentResult.pages}
            onClick={() => { resetConversation(); setPage(page + 1); }}>Next</button>
        </div>}
      </section>

      <section aria-label="Selected conversation" ref={panel} tabIndex={-1} className="flex min-w-0 flex-col md:border-b md:border-slate-200 xl:border-r xl:border-b-0">
        {sendNotice && <p role="status" className="border-b border-teal-100 bg-teal-50 px-4 py-2 text-sm text-teal-800">{sendNotice}</p>}
        {activeChannel ? <>
          <header className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-teal-800">{channels[activeChannel].label}</p>
              <h2 className="break-words text-lg font-semibold text-slate-900">{activeLead?.fullName ?? 'Unlinked record'}</h2>
              {activeLead && <p className="break-words text-sm text-slate-600">{[activeLead.phone, activeLead.email].filter(Boolean).join(' · ')}</p>}
            </div>
            {activeLead && <label className="text-xs text-slate-600">Open channel
              <select className="field mt-1 py-1.5!" value={activeChannel}
                onChange={(event) => { if (isMessageChannel(event.target.value)) changeTab(event.target.value, activeLead.id); }}>
                {!isMessageChannel(activeChannel) && <option value={activeChannel}>{channels[activeChannel].label}</option>}
                {messageChannels.map((channel) => <option key={channel} value={channel}>{channels[channel].label}</option>)}
              </select>
            </label>}
          </header>
          <Conversation key={`history:${view}:${activeKey}`} leadId={activeLead?.id} channel={activeChannel}
            unlinked={activeLead ? undefined : selected} revision={revision} onRetry={refresh} onRead={markRead} />
          {activeLead && isMessageChannel(activeChannel) && <InboxComposer key={`composer:${view}:${activeKey}`} lead={activeLead} channel={activeChannel}
            unavailableReason={messageUnavailableReason(activeChannel, capabilities, capabilitiesError)} draft={initialDraft} onSent={(notice) => {
              refresh();
              if (notice && (initialDraft || sendNotice)) navigate(location.pathname + location.search, { replace: true, state: null, preventScrollReset: true });
            }} />}
          {activeLead && activeChannel === 'CALL' && <InboxCallAction key={activeKey} lead={activeLead} available={Boolean(capabilities?.exotelConfigured)} onChanged={refresh} />}
        </> : <div className="space-y-3 p-4">
          {leadError ? <p role="alert" className="text-sm text-red-700">{leadError}</p>
            : (!loaded && !listError) || (leadId && !linkedLead) ? <LoadingState label="Loading conversations" />
            : loaded && !visible.length && !listError ? <EmptyState title="No conversations" description={search.trim() ? 'Try changing your search.' : 'There are no records in this channel.'} />
            : <EmptyState title="Select a conversation" description="Choose a conversation or start one with a CRM lead." />}
          {(loaded || listError || leadError) && newMessageButton()}
        </div>}
      </section>

      <aside className="min-w-0 space-y-4 border-t border-slate-200 p-4 md:col-span-2 md:border-t-0 xl:col-span-1" aria-label="Conversation details">
        <section className="space-y-2">
          <h2 className="section-title">Linked lead</h2>
          {activeLead ? <>
            <p className="break-words font-medium">{activeLead.fullName}</p>
            {activeLead.phone && <p className="break-words text-sm text-slate-600">{activeLead.phone}</p>}
            {activeLead.email && <p className="break-words text-sm text-slate-600">{activeLead.email}</p>}
            <Link className="button-secondary w-full" to={`/leads/${activeLead.id}`}>Open Customer 360</Link>
            <ContactConsentControls key={activeLead.id} lead={activeLead} />
            <details onToggle={(event) => setContextOpen(event.currentTarget.open)}>
              <summary className="cursor-pointer text-sm font-semibold text-teal-800">Lead context</summary>
              {contextOpen && <InboxLeadContext key={activeLead.id} leadId={activeLead.id} />}
            </details>
          </> : <>
            <p className="text-sm text-slate-500">No lead linked to the selected record.</p>
            {selected?.isAmbiguousMatch && user?.role === 'MANAGER' && <AmbiguousMessageReview key={selected.id} item={selected}
              onLinked={(id) => { refresh(); navigate(inboxLink(id, selected.channel as InboxTab)); }} />}
          </>}
        </section>
        <section className="space-y-2 border-t border-slate-100 pt-3" aria-label="Email integration">
          <h2 className="section-title">Email integration</h2>
          <p className="break-words text-sm text-slate-700">Gmail: {capabilities?.gmailStatusUnavailable || (!capabilities && capabilitiesError)
            ? 'Status unavailable' : capabilities ? (capabilities.gmailConnected ? 'Connected' : 'Not connected') : 'Checking connection'}</p>
          {capabilities?.gmailConnected && capabilities.gmailAddress && <p className="break-words text-sm text-slate-600">{capabilities.gmailAddress}</p>}
          {user?.role === 'MANAGER' && capabilities?.gmailConfigured && <button type="button" className="button-secondary w-full" onClick={() => void connectGmail()} disabled={connecting}>
            {connecting ? 'Opening Gmail…' : capabilities.gmailConnected ? 'Reconnect Gmail' : 'Connect Gmail'}
          </button>}
          {capabilities?.gmailSyncEnabled && capabilities.gmailConnected && !capabilities.gmailSyncAuthorized &&
            <p className="text-xs text-slate-600">A manager can reconnect Gmail and grant read-only access to sync the CRM label.</p>}
          {user?.role === 'MANAGER' && capabilities?.gmailSyncAuthorized && <button type="button" className="button-secondary w-full" disabled={syncingMail} onClick={() => void syncMail()}>
            {syncingMail ? 'Syncing replies…' : 'Sync Gmail replies'}
          </button>}
          {mailNotice && <p role="status" className="text-xs text-teal-800">{mailNotice}</p>}
          {connectionError && <p role="alert" className="text-sm text-red-700">{connectionError}</p>}
          {(capabilities?.gmailStatusUnavailable || capabilitiesError) && <button type="button" className="text-sm text-teal-800 underline" onClick={refresh}>Retry provider check</button>}
        </section>
      </aside>
    </div>
  </div>;
}

function InboxCallAction({ lead, available, onChanged }: { lead: LinkedLead; available: boolean; onChanged: () => void }) {
  const [calling, setCalling] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [consentMissing, setConsentMissing] = useState(false);

  const startCall = async () => {
    if (calling || !available || !lead.phone) return;
    setCalling(true);
    setError('');
    setConsentMissing(false);
    setNotice('');
    try {
      const call = await crmApi.startLeadCall(lead.id);
      setNotice(`Call status · ${label(call.status)}`);
    } catch (cause) {
      setConsentMissing(needsContactConsent(cause));
      setError(describeError(cause, 'Unable to start the call.'));
    } finally {
      setCalling(false);
      onChanged();
    }
  };

  return <div className="space-y-2 border-t border-slate-200 p-4">
    <p className="break-words text-sm text-slate-700">{!lead.phone ? 'Add a phone number to call this lead.' :
      available ? `Call ${lead.phone} via Exotel.` : 'Exotel is unavailable.'}</p>
    <button type="button" className="button-primary" disabled={calling || !available || !lead.phone} onClick={() => void startCall()}>
      <Phone size={15} /> {calling ? 'Starting call…' : 'Start call'}
    </button>
    {notice && <p role="status" className="text-sm text-teal-800">{notice}</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {consentMissing && <ContactConsentControls lead={lead} channel="CALL" onGranted={() => {
      setConsentMissing(false);
      setError('');
      setNotice('Consent saved. You can start the call.');
    }} />}
  </div>;
}

function Conversation({ leadId, channel, unlinked, revision, onRetry, onRead }: {
  leadId?: string; channel: CommunicationChannel; unlinked?: CommunicationEvent; revision: number; onRetry: () => void;
  onRead: (item: CommunicationEvent) => void;
}) {
  const [history, setHistory] = useState<CommunicationEvent[]>();
  const [error, setError] = useState('');
  const scrollArea = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);

  useEffect(() => {
    if (!leadId) return;
    const controller = new AbortController();
    setError('');
    void crmApi.getLeadCommunicationHistory(leadId, channel, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setHistory(conversationHistory(result, channel, leadId)); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(describeError(cause, 'Unable to load this conversation.')); });
    return () => controller.abort();
  }, [leadId, channel, revision]);

  useEffect(() => {
    if (!history?.length || !shouldScrollToLatest(false, nearBottom.current)) return;
    const frame = window.requestAnimationFrame(() => {
      const area = scrollArea.current;
      if (area) area.scrollTop = area.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [history]);

  const items = leadId ? history : unlinked ? [unlinked] : [];
  useEffect(() => {
    const candidates = leadId ? history : unlinked ? [unlinked] : undefined;
    const latest = candidates?.reduce<CommunicationEvent | undefined>((current, item) => item.direction === 'INBOUND' && item.receivedAt &&
      (!current?.receivedAt || item.receivedAt > current.receivedAt) ? item : current, undefined);
    if (latest) onRead(latest);
  }, [history, leadId, unlinked, revision, onRead]);
  return <div ref={scrollArea} role="region" aria-label="Conversation history" tabIndex={0} className="min-h-32 max-h-[46dvh] flex-1 space-y-3 overflow-y-auto bg-slate-50 p-4 md:max-h-[54dvh]" onScroll={() => {
    const area = scrollArea.current;
    if (area) nearBottom.current = area.scrollHeight - area.scrollTop - area.clientHeight < 80;
  }}>
    {error && <p className="text-sm text-red-700" role="alert">{error} <button type="button" className="underline" onClick={onRetry}>Retry</button></p>}
    {items?.length ? items.map((item) => <HistoryItem key={`${item.kind}:${item.id}`} item={item} />)
      : !error && (items ? <EmptyState title="No history in this channel" description="This lead has no records for the selected channel." /> : <LoadingState label="Loading conversation" />)}
  </div>;
}

function AmbiguousMessageReview({ item, onLinked }: { item: CommunicationEvent; onLinked: (leadId: string) => void }) {
  const [candidates, setCandidates] = useState<Awaited<ReturnType<typeof crmApi.getInboxMessageCandidates>>>();
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const search = async () => {
    setBusy(true);
    setError('');
    try {
      setCandidates(await crmApi.getInboxMessageCandidates(item.id));
    } catch (cause) { setError(describeError(cause, 'Unable to find matching leads.')); }
    finally { setBusy(false); }
  };
  const link = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setError('');
    try { await crmApi.linkInboxMessage(item.id, selected); onLinked(selected); }
    catch (cause) { setError(describeError(cause, 'Unable to link this message.')); }
    finally { setBusy(false); }
  };
  return <div className="space-y-2">
    {!candidates && <button type="button" className="button-secondary" disabled={busy} onClick={() => void search()}>Review matching leads</button>}
    {candidates && <><label className="text-xs">Matching lead<select className="field mt-1" value={selected} onChange={(event) => setSelected(event.target.value)}>
      <option value="">{candidates.length ? 'Select a lead' : 'No matching leads found'}</option>
      {candidates.map(({ id, fullName, owner }) => <option key={id} value={id}>{fullName}{owner ? ` · ${owner.name}` : ''}</option>)}
    </select></label><button type="button" className="button-primary" disabled={busy || !selected} onClick={() => void link()}>Link message</button></>}
    {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
  </div>;
}

function HistoryItem({ item }: { item: CommunicationEvent }) {
  const isMessage = item.kind === 'COMMUNICATION';
  const outgoing = isMessage && item.direction === 'OUTBOUND';
  const channel = channels[item.channel as CommunicationChannel];
  return <article className={`rounded-xl border px-3 py-2.5 text-sm ${outgoing ? 'ml-auto max-w-[92%] border-teal-100 bg-teal-50' : isMessage ? 'mr-auto max-w-[92%] border-slate-200 bg-white' : 'border-slate-200 bg-white'}`}>
    <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-slate-600">
      <span className="font-semibold">{item.kind === 'ACTIVITY' ? label(item.type) : channel.label}
        {[direction(item), label(item.status)].filter(Boolean).map((text) => ` · ${text}`).join('')}</span>
      <time dateTime={item.timestamp}>{dateLabel(item.timestamp)}</time>
    </div>
    {item.subject && <p className="mt-2 break-words font-semibold">{item.subject}</p>}
    {item.channel === 'EMAIL' && <dl className="mt-1 space-y-0.5 break-words text-xs text-slate-600">
      {item.fromAddress && <div><dt className="inline font-medium">From </dt><dd className="inline">{item.fromAddress}</dd></div>}
      {item.toAddress && <div><dt className="inline font-medium">To </dt><dd className="inline">{item.toAddress}</dd></div>}
    </dl>}
    {item.body && <p className="mt-1.5 whitespace-pre-wrap break-words text-slate-900">{item.body}</p>}
    {item.kind === 'CALL' && <div className="mt-2 space-y-2 text-xs text-slate-600">
      {item.durationSeconds != null && <p>Duration · {item.durationSeconds} seconds</p>}
      {item.recording?.status === 'AVAILABLE' && <CallRecording callId={item.id} />}
    </div>}
  </article>;
}
