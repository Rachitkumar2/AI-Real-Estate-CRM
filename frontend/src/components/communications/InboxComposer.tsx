import { useId, useRef, useState, type FormEvent } from 'react';
import { FileText, Paperclip, Send, Sparkles } from 'lucide-react';
import { ApiError, crmApi } from '../../services/api/client';
import type { CommunicationCapabilities } from '../../types/api';
import type { InboxDraft } from '../../utils/inboxLink';
import { ContactConsentControls, needsContactConsent } from './ContactConsentControls';

export type MessageChannel = 'WHATSAPP' | 'SMS' | 'EMAIL';
export const messageChannels = {
  WHATSAPP: 'WhatsApp', SMS: 'SMS', EMAIL: 'Email',
} satisfies Record<MessageChannel, string>;
type Language = 'en' | 'hi' | 'hinglish';
type Tone = 'professional' | 'friendly' | 'formal';
type WhatsAppTemplate = Awaited<ReturnType<typeof crmApi.listWhatsAppTemplates>>[number];

export function messageUnavailableReason(channel: MessageChannel, capabilities?: CommunicationCapabilities, error?: string) {
  if (!capabilities) return error || 'Checking provider availability…';
  if (channel === 'WHATSAPP') return capabilities.whatsappConfigured ? '' : 'WhatsApp is unavailable.';
  if (channel === 'SMS') return capabilities.smsConfigured ? '' : 'SMS is unavailable.';
  if (capabilities.gmailStatusUnavailable) return 'Gmail connection status is unavailable. Refresh and try again.';
  if (!capabilities.gmailConfigured) return 'Gmail is unavailable.';
  return capabilities.gmailConnected ? '' : 'Connect Gmail to send email.';
}

export function InboxComposer({ lead, channel, unavailableReason, onSent, draft, newMessage = false, onSendingChange }: {
  lead: { id: string; email?: string | null; phone?: string | null };
  channel: MessageChannel;
  unavailableReason: string;
  onSent: (notice?: string) => void;
  draft?: InboxDraft;
  newMessage?: boolean;
  onSendingChange?: (sending: boolean) => void;
}) {
  const instructionsId = useId();
  const messageId = useId();
  const recipient = lead.email ?? '';
  const [subject, setSubject] = useState(draft?.subject ?? '');
  const [body, setBody] = useState(draft?.body ?? '');
  const [propertyId, setPropertyId] = useState(draft?.propertyId);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [mediaUrl, setMediaUrl] = useState('');
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>();
  const [templateLoading, setTemplateLoading] = useState(false);
  const [templateError, setTemplateError] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateVariables, setTemplateVariables] = useState<Record<string, string>>({});
  const [draftOpen, setDraftOpen] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [language, setLanguage] = useState<Language>('en');
  const [tone, setTone] = useState<Tone>('professional');
  const [sending, setSending] = useState(false);
  const sendLock = useRef(false);
  const [generating, setGenerating] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [sendError, setSendError] = useState('');
  const [consentMissing, setConsentMissing] = useState(false);
  const [notice, setNotice] = useState('');
  const isEmail = channel === 'EMAIL';
  const isWhatsApp = channel === 'WHATSAPP';
  const selectedTemplate = isWhatsApp && templateOpen ? templates?.find((template) => template.name === templateName) : undefined;
  const busy = sending || generating;
  const missingContact = !(isEmail ? lead.email?.trim() : lead.phone?.trim());
  const blocked = missingContact ? (isEmail ? 'Add an email address to this lead.' : 'Add a phone number to this lead.') : unavailableReason;
  const contentReady = selectedTemplate ? selectedTemplate.variables.every((key) => Boolean(templateVariables[key]?.trim()))
    : Boolean(body.trim() || (isWhatsApp && mediaOpen && mediaUrl.trim()));
  const canSend = !busy && !blocked && contentReady && (!isEmail || Boolean(recipient.trim() && subject.trim()));

  const toggleTemplates = async () => {
    setTemplateOpen(!templateOpen);
    if (templateOpen || templates || templateLoading) return;
    setTemplateLoading(true);
    setTemplateError('');
    try {
      setTemplates(await crmApi.listWhatsAppTemplates());
    } catch (cause) {
      setTemplateError(cause instanceof ApiError ? cause.message : 'Unable to load approved templates.');
    } finally {
      setTemplateLoading(false);
    }
  };

  const clearDraft = () => {
    setDraftOpen(false);
    setHasDraft(false);
    setInstructions('');
    setDraftError('');
    setBody('');
    setSubject('');
  };

  const generate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !instructions.trim()) return;
    setGenerating(true);
    setNotice('');
    setDraftError('');
    try {
      const insight = await crmApi.suggestReply(lead.id, { channel, language, tone, instructions: instructions.trim() });
      setBody(String(insight.output.draftMessage));
      if (isEmail) setSubject(String(insight.output.subject ?? ''));
      setHasDraft(true);
      setDraftOpen(false);
      setNotice('Draft ready. Review or edit the message before sending.');
    } catch (cause) {
      setDraftError(cause instanceof ApiError && cause.status === 429 ? 'AI generation is rate limited. Wait a moment and try again.'
        : cause instanceof ApiError ? cause.message : 'Unable to generate a draft. Try again.');
    } finally {
      setGenerating(false);
    }
  };

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sendLock.current || !canSend) return;
    sendLock.current = true;
    setSending(true);
    onSendingChange?.(true);
    setSendError('');
    setConsentMissing(false);
    setNotice('');
    try {
      const message = { leadId: lead.id, body: body.trim() };
      const response = isWhatsApp ? await crmApi.sendWhatsApp(selectedTemplate ? {
        leadId: lead.id, templateName: selectedTemplate.name,
        templateVariables: Object.fromEntries(selectedTemplate.variables.map((key) => [key, templateVariables[key].trim()])),
      } : {
        leadId: lead.id,
        ...(message.body ? { body: message.body } : {}),
        ...(mediaOpen && mediaUrl.trim() ? { mediaUrl: mediaUrl.trim() } : {}),
      })
        : channel === 'SMS' ? await crmApi.sendSms(message)
        : await crmApi.sendEmail({ ...message, to: recipient.trim(), subject: subject.trim(), propertyId });
      if (response?.status === 'FAILED') throw new ApiError(502, `${messageChannels[channel]} reported that the message failed.`);
      if (!response?.status || !['QUEUED', 'SENT', 'DELIVERED', 'READ'].includes(response.status)) {
        throw new ApiError(0, 'Submission could not be confirmed.');
      }
      clearDraft();
      setPropertyId(undefined);
      setMediaUrl('');
      setMediaOpen(false);
      setTemplateOpen(false);
      setTemplateName('');
      setTemplateVariables({});
      const success = isEmail && response.status === 'SENT' ? 'Email sent.' : 'Message submitted. Check the timeline for delivery status.';
      setNotice(success);
      onSent(success);
    } catch (cause) {
      setConsentMissing(needsContactConsent(cause));
      setSendError(cause instanceof ApiError && cause.status === 0
        ? 'Submission could not be confirmed. Check the conversation before retrying.'
        : cause instanceof ApiError ? cause.message : 'Unable to send the message.');
      onSent();
    } finally {
      sendLock.current = false;
      setSending(false);
      onSendingChange?.(false);
    }
  };

  return <div className={newMessage ? 'space-y-3' : 'shrink-0 space-y-3 border-t border-slate-200 bg-white px-4 py-3'}>
    {(!newMessage || isWhatsApp) && <div className="flex flex-wrap items-center gap-2">
      {!newMessage && <button type="button" className="button-secondary px-3! py-2! text-xs!" aria-expanded={draftOpen} disabled={busy || Boolean(selectedTemplate)}
        onClick={() => { setDraftOpen(!draftOpen); setNotice(''); }}>
        <Sparkles size={14} /> {hasDraft ? 'Regenerate draft' : 'AI Draft'}
      </button>}
      {hasDraft && <button type="button" className="text-xs font-medium text-slate-600 underline" disabled={busy}
        onClick={() => { clearDraft(); setNotice('Draft discarded.'); }}>Discard draft</button>}
      {isWhatsApp && <>
        <button type="button" className="button-secondary px-3! py-2! text-xs!" disabled={busy} aria-expanded={templateOpen}
          onClick={() => void toggleTemplates()}><FileText size={14} /> Templates</button>
        <button type="button" className="button-secondary px-3! py-2! text-xs!" disabled={busy || Boolean(selectedTemplate)} aria-expanded={mediaOpen}
          onClick={() => setMediaOpen(!mediaOpen)}><Paperclip size={14} /> Attach link</button>
      </>}
    </div>}
    {draftOpen && !selectedTemplate && <form className="space-y-3 rounded-xl bg-teal-50 p-3" onSubmit={generate}>
      <fieldset className="space-y-3" disabled={generating}>
        <div>
          <label htmlFor={instructionsId} className="block text-sm font-medium">What would you like to communicate to this customer?</label>
          <textarea id={instructionsId} className="field mt-1 min-h-16" placeholder="Ask about their preferred site visit date…" required maxLength={1000}
            value={instructions} onChange={(event) => setInstructions(event.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs font-medium">Language
            <select className="field mt-1 px-2! py-2!" value={language} onChange={(event) => setLanguage(event.target.value as Language)}>
              <option value="en">English</option><option value="hi">Hindi</option><option value="hinglish">Hinglish</option>
            </select>
          </label>
          <label className="block text-xs font-medium">Tone
            <select className="field mt-1 px-2! py-2!" value={tone} onChange={(event) => setTone(event.target.value as Tone)}>
              <option value="professional">Professional</option><option value="friendly">Friendly</option><option value="formal">Formal</option>
            </select>
          </label>
        </div>
        <button type="submit" className="button-primary px-3! py-2! text-xs!" disabled={busy || !instructions.trim()}>
          {generating ? 'Generating…' : 'Generate Draft'}
        </button>
      </fieldset>
      {draftError && <p role="alert" className="text-sm text-red-700">{draftError}</p>}
    </form>}
    {notice && <p role="status" className="text-xs text-teal-800">{notice}</p>}
    {sendError && <p role="alert" className="text-sm text-red-700">{sendError}</p>}
    <form className="space-y-2" onSubmit={send}>
      <fieldset disabled={busy} className="space-y-2">
        {isWhatsApp && templateOpen && <div className="space-y-2">
          {templateLoading && <p role="status" className="text-xs text-slate-600">Loading templates…</p>}
          {templateError && <p role="alert" className="text-xs text-rose-700">{templateError}</p>}
          {templates?.length === 0 && <p className="text-xs text-slate-600">No approved WhatsApp templates are configured.</p>}
          {!!templates?.length && <label className="block text-xs font-medium">Approved WhatsApp template
            <select className="field mt-1 py-2!" value={templateName} onChange={(event) => {
              setTemplateName(event.target.value);
              setTemplateVariables({});
            }}>
              <option value="">Free-form message</option>
              {templates.map((template) => <option key={template.name} value={template.name}>{template.name}</option>)}
            </select>
          </label>}
          {selectedTemplate && <>
            <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-2 text-sm text-slate-700">{selectedTemplate.body.replace(
              /\{\{\s*([1-9]\d{0,2})\s*\}\}/g, (placeholder, key: string) => templateVariables[key]?.trim() || placeholder,
            )}</p>
            {selectedTemplate.variables.map((key) => <label key={key} className="block text-xs font-medium">{`Template field {{${key}}}`}
              <input className="field mt-1 py-2!" maxLength={500} required value={templateVariables[key] ?? ''}
                onChange={(event) => setTemplateVariables((values) => ({ ...values, [key]: event.target.value }))} />
            </label>)}
          </>}
        </div>}
        {isWhatsApp && mediaOpen && !selectedTemplate && <label className="block text-xs font-medium">Public HTTPS attachment URL
          <input className="field mt-1 py-2!" type="url" maxLength={1600} value={mediaUrl}
            onChange={(event) => setMediaUrl(event.target.value)} />
          <span className="mt-1 block font-normal text-slate-600">For PDF brochures, leave the message empty and send any note separately.</span>
        </label>}
        {isEmail && <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-xs font-medium">Recipient email
            <input className="field mt-1 py-2!" type="email" value={recipient} required readOnly />
          </label>
          <label className="block text-xs font-medium">Subject
            <input className="field mt-1 py-2!" value={subject} required maxLength={250} onChange={(event) => setSubject(event.target.value)} />
          </label>
        </div>}
        <div className="flex items-end gap-2">
          {!selectedTemplate && <div className="min-w-0 flex-1">
            <label htmlFor={messageId} className="block text-xs font-medium">Message</label>
            <textarea id={messageId} className="field mt-1 block min-h-16 max-h-32 resize-y" value={body} required={!(isWhatsApp && mediaOpen && mediaUrl.trim())}
              maxLength={isEmail ? 100000 : channel === 'SMS' ? 1600 : 4096} onChange={(event) => setBody(event.target.value)} />
          </div>}
          <button type="submit" className="button-primary ml-auto shrink-0 disabled:opacity-50" disabled={!canSend}>
            <Send size={15} /> {sending ? 'Sending…' : 'Send'}
          </button>
        </div>
      </fieldset>
      {isEmail && propertyId && <p className="text-xs text-slate-600">The property brochure will be attached.</p>}
      {blocked && <p className="text-xs text-slate-600">{blocked}</p>}
    </form>
    {consentMissing && <ContactConsentControls lead={lead} channel={channel} onGranted={() => {
      setConsentMissing(false);
      setSendError('');
      setNotice('Consent saved. Your draft is ready to send.');
    }} />}
  </div>;
}
