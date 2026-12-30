import { useId, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { ApiError } from '../../services/api/client';
import type { LeadConsentChannel } from '../../types/api';
import { LeadConsentPanel } from '../leads/LeadConsentPanel';

const missingConsentCodes = new Set(['EMAIL_OPT_OUT', 'SMS_OPT_OUT', 'WHATSAPP_OPT_OUT', 'CALL_CONSENT_REQUIRED']);

export function needsContactConsent(error: unknown) {
  return error instanceof ApiError && Boolean(error.code && missingConsentCodes.has(error.code));
}

export function ContactConsentControls({ lead, channel, onGranted }: {
  lead: { id: string; email?: string | null; phone?: string | null };
  channel?: LeadConsentChannel;
  onGranted?: () => void;
}) {
  const { organization } = useAuth();
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return <div className="space-y-2">
    <button type="button" className="button-secondary text-xs!" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
      {open ? 'Hide contact permissions' : onGranted ? 'Record consent for this channel' : 'Manage contact permissions'}
    </button>
    <div id={panelId} hidden={!open}>
      {open && <LeadConsentPanel lead={lead} initialChannel={channel}
        format={new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: organization?.timezone })}
        onChanged={(changedChannel, allowed) => { if (allowed && changedChannel === channel) onGranted?.(); }} />}
    </div>
  </div>;
}
