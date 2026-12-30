import {
  ActivityType,
  CallStatus,
  CommunicationChannel,
  CommunicationDirection,
  LeadSource,
  RecordingStatus,
} from '@prisma/client';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { exotelAdapter } from '../integrations/telephony/exotel.adapter';
import { hasCurrentConsent } from './consent.service';
import { AppError } from '../utils/AppError';
import { normalizePhone } from '../utils/phone';
import type { Prisma } from '@prisma/client';
import { findInboundLeads, processInboundWebhook, resolveInboundWorkspace, webhookDestination, webhookPhone } from './inboundWebhook.service';

type ExotelPayload = Record<string, unknown>;
const terminalStatuses: CallStatus[] = [CallStatus.COMPLETED, CallStatus.FAILED, CallStatus.BUSY, CallStatus.NO_ANSWER, CallStatus.MISSED];
const recordingFields = { id: true, status: true, consentObtained: true, noticePlayed: true, durationSeconds: true } as const;
const observationInclude = { recording: true, lead: { select: { organizationId: true, consentCallRecording: true } } } as const;
type ObservedCall = Prisma.CallGetPayload<{ include: typeof observationInclude }>;

const asString = (payload: ExotelPayload, ...keys: string[]): string | null => {
  for (const key of keys) {
    const value = payload[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  }
  return null;
};

const asInt = (payload: ExotelPayload, ...keys: string[]): number | null => {
  const value = asString(payload, ...keys);
  if (!value) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
};

const parseProviderDate = (value: string | null): Date | null => {
  if (!value) return null;
  const normalized = value.replace(' ', 'T');
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(normalized)
    ? `${normalized}+05:30` : normalized);
  // Passthru uses the epoch as an EndTime placeholder until CDR reconciliation.
  return Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() <= 1970 ? null : parsed;
};

const mapStatus = (status: string | null, eventType: string | null): CallStatus | null => {
  if (eventType?.toLowerCase() === 'answered') return CallStatus.ANSWERED;
  switch ((status ?? '').toLowerCase()) {
    case 'queued':
      return CallStatus.INITIATED;
    case 'ringing':
      return CallStatus.RINGING;
    case 'in-progress':
    case 'in_progress':
      return null;
    case 'answered':
      return CallStatus.ANSWERED;
    case 'completed':
      return CallStatus.COMPLETED;
    case 'busy':
      return CallStatus.BUSY;
    case 'no-answer':
    case 'no_answer':
    case 'missed':
    case 'missed-call':
    case 'incomplete':
    case 'client-hangup':
      return CallStatus.NO_ANSWER;
    case 'failed':
    case 'canceled':
    case 'cancelled':
      return CallStatus.FAILED;
    default:
      return null;
  }
};

const webhookExternalId = (payload: ExotelPayload): string => {
  const callSid = asString(payload, 'CallSid', 'call_sid');
  if (!callSid) throw new AppError('Exotel callback is missing CallSid', 400, 'INVALID_WEBHOOK_PAYLOAD');
  const eventType = asString(payload, 'EventType', 'event_type') ?? 'terminal';
  const dateUpdated = asString(payload, 'DateUpdated', 'date_updated') ?? '';
  const status = asString(payload, 'DialCallStatus', 'CallType', 'Status', 'CallStatus', 'status') ?? '';
  return `${callSid}:${eventType}:${status}:${dateUpdated}`;
};

const safeRecordingUrl = (value: string | null) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      /(^|\.)(amazonaws|exotel)\.com$/i.test(url.hostname) ? url : null;
  } catch {
    return null;
  }
};

const providerStatus = (payload: ExotelPayload) => {
  const callType = asString(payload, 'CallType')?.toLowerCase();
  return asString(payload, 'DialCallStatus') ??
    (callType && ['completed', 'incomplete', 'client-hangup'].includes(callType) ? callType : null) ??
    asString(payload, 'Status', 'CallStatus', 'status');
};

const missed = (direction: CommunicationDirection, status: CallStatus) =>
  direction === CommunicationDirection.INBOUND && (status === CallStatus.NO_ANSWER || status === CallStatus.BUSY || status === CallStatus.MISSED);

const readObservation = (payload: ExotelPayload, direction: CommunicationDirection) => {
  const status = mapStatus(providerStatus(payload), asString(payload, 'EventType', 'event_type'));
  return {
    status: status && missed(direction, status) ? CallStatus.MISSED : status,
    duration: asInt(payload, 'ConversationDuration', 'conversation_duration'),
    startedAt: parseProviderDate(asString(payload, 'StartTime', 'DateCreated', 'Created', 'start_time')),
    endedAt: parseProviderDate(asString(payload, 'EndTime', 'end_time')) ??
      (status && terminalStatuses.includes(status) ? parseProviderDate(asString(payload, 'DateUpdated', 'date_updated')) : null),
    recordingUrl: safeRecordingUrl(asString(payload, 'PreSignedRecordingUrl', 'RecordingUrl', 'recording_url'))?.href,
  };
};

async function applyObservation(tx: Prisma.TransactionClient, call: ObservedCall, data: ReturnType<typeof readObservation>, authoritative = false) {
  const currentTerminal = terminalStatuses.includes(call.status);
  const status = data.status && (!currentTerminal || authoritative && terminalStatuses.includes(data.status)) &&
    !(call.status === CallStatus.ANSWERED && [CallStatus.RINGING, CallStatus.INITIATED].some((value) => value === data.status))
    ? data.status : call.status;
  const where = { id: call.id, organizationId: call.organizationId };
  await tx.call.update({ where, data: {
    status,
    ...(data.duration !== null ? { durationSeconds: data.duration } : {}),
    ...(data.startedAt ? { startedAt: data.startedAt } : {}),
    ...(terminalStatuses.includes(status) && data.endedAt &&
       data.endedAt >= (data.startedAt ?? call.startedAt ?? call.createdAt)
      ? { endedAt: data.endedAt } : {}),
    ...(missed(call.direction, status) ? { outcome: 'Missed call' } : status === CallStatus.COMPLETED && call.outcome === 'Missed call' ? { outcome: null } : {}),
  } });

  const eligible = call.recording?.organizationId === call.organizationId && call.recording.consentObtained
    && call.lead?.organizationId === call.organizationId && call.lead.consentCallRecording;
  if (!eligible || !call.recording) return;
  const confirmedBridge = status === CallStatus.COMPLETED && (data.duration ?? call.durationSeconds ?? 0) > 0;
  const noticePlayed = call.recording.noticePlayed ||
    (call.direction === CommunicationDirection.OUTBOUND && Boolean(env.EXOTEL_RECORDING_NOTICE_URL) && confirmedBridge && !!data.recordingUrl);
  if (data.recordingUrl && noticePlayed && status === CallStatus.COMPLETED && data.duration !== 0) {
    await tx.callRecording.update({
      where: { id: call.recording.id, organizationId: call.organizationId },
      data: { providerRecordingUrl: data.recordingUrl, status: RecordingStatus.AVAILABLE, noticePlayed,
        ...(data.duration !== null ? { durationSeconds: data.duration } : {}) },
    });
  } else if (terminalStatuses.includes(status) && status !== CallStatus.COMPLETED && call.recording.status === RecordingStatus.PENDING) {
    await tx.callRecording.update({
      where: { id: call.recording.id, organizationId: call.organizationId }, data: { status: RecordingStatus.FAILED },
    });
  }
}

const accountMatches = (payload: ExotelPayload) => Boolean(env.EXOTEL_SID) &&
  [payload.AccountSid, payload.account_sid].every((value) => value === undefined || value === env.EXOTEL_SID);

const callerFrom = (payload: ExotelPayload) =>
  webhookPhone(asString(payload, 'CallFrom', 'Callfrom', 'From', 'from'));

const explicitExoPhone = (payload: ExotelPayload) => asString(payload, 'CallTo', 'ExoPhone', 'PhoneNumber');

async function verifiedInboundCall(tx: Prisma.TransactionClient, payload: ExotelPayload) {
  const sid = asString(payload, 'CallSid', 'call_sid');
  const from = callerFrom(payload);
  const to = webhookDestination(explicitExoPhone(payload) ?? asString(payload, 'To', 'to'));
  if (!sid || !from || !to || !accountMatches(payload)) return null;
  const route = await resolveInboundWorkspace(tx, 'exotel', env.EXOTEL_SID!, to);
  if ('reason' in route) return null;
  const calls = await tx.call.findMany({
    where: { provider: 'exotel', providerCallId: sid, organizationId: route.organizationId,
      direction: CommunicationDirection.INBOUND, fromNumber: from, toNumber: to,
      createdAt: { gte: new Date(Date.now() - 30 * 60_000) } },
    include: { lead: { select: { organizationId: true, ownerId: true, consentCallRecording: true } } }, take: 2,
  });
  const call = calls[0];
  return calls.length === 1 && !terminalStatuses.includes(call.status) &&
    call.lead?.organizationId === route.organizationId ? call : null;
}

export const callService = {
  async recordingAgreement(payload: ExotelPayload) {
    const digit = asString(payload, 'digits', 'DigitsPressed')?.replace(/^"(.*)"$/, '$1');
    if (!env.EXOTEL_INBOUND_RECORDING_ENABLED || digit !== '1') return false;
    return prisma.$transaction(async (tx) => {
      const call = await verifiedInboundCall(tx, payload);
      if (!call?.lead?.consentCallRecording) return false;
      const existing = await tx.callRecording.findUnique({ where: { callId: call.id } });
      if (existing) return existing.organizationId === call.organizationId && existing.consentObtained && existing.noticePlayed;
      // This authenticated applet is placed after the recording notice and IVR digit-1 branch.
      // A unique recording row makes an Exotel retry idempotent.
      await tx.callRecording.createMany({ data: { organizationId: call.organizationId, callId: call.id,
        consentObtained: true, noticePlayed: true, status: RecordingStatus.PENDING }, skipDuplicates: true });
      return Boolean(await tx.callRecording.findFirst({ where: { callId: call.id, organizationId: call.organizationId,
        consentObtained: true, noticePlayed: true } }));
    });
  },

  async assignedAgentNumber(payload: ExotelPayload) {
    return prisma.$transaction(async (tx) => {
      const call = await verifiedInboundCall(tx, payload);
      if (!call?.lead?.ownerId) return null;
      const owner = await tx.user.findFirst({ where: { id: call.lead.ownerId, organizationId: call.organizationId, isActive: true },
        select: { id: true, phone: true } });
      const phone = webhookPhone(owner?.phone);
      if (owner && phone) {
        await tx.call.updateMany({ where: { id: call.id, organizationId: call.organizationId }, data: { userId: owner.id } });
      }
      return phone;
    });
  },

  async initiateOutboundCall(organizationId: string, userId: string, input: { leadId: string; record: boolean }) {
    const [lead, user] = await Promise.all([
      prisma.lead.findFirst({ where: { id: input.leadId, organizationId } }),
      prisma.user.findFirst({ where: { id: userId, organizationId, isActive: true } }),
    ]);
    if (!lead) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    if (!lead.consentCall || !await hasCurrentConsent(organizationId, lead.id, CommunicationChannel.CALL)) {
      throw new AppError('Lead has not provided current call consent', 400, 'CALL_CONSENT_REQUIRED');
    }
    if (!user) throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    if (!user.phone) throw new AppError('The assigned user does not have a phone number', 400, 'USER_PHONE_REQUIRED');
    if (input.record && !lead.consentCallRecording) {
      throw new AppError('Call recording consent has not been obtained for this lead', 400, 'CALL_RECORDING_CONSENT_REQUIRED');
    }
    if (input.record && !env.EXOTEL_RECORDING_NOTICE_URL) {
      throw new AppError('EXOTEL_RECORDING_NOTICE_URL is required when recording calls', 503, 'RECORDING_NOTICE_NOT_CONFIGURED');
    }
    if (!exotelAdapter.isConfigured()) {
      throw new AppError('Exotel voice credentials are not configured in .env', 503, 'PROVIDER_NOT_CONFIGURED');
    }
    if (!env.WEBHOOK_BASE_URL) {
      throw new AppError('WEBHOOK_BASE_URL is required for Exotel callbacks', 503, 'WEBHOOK_URL_NOT_CONFIGURED');
    }

    const fromNumber = normalizePhone(user.phone);
    const toNumber = normalizePhone(lead.phone);
    const call = await prisma.call.create({
      data: {
        organizationId,
        leadId: lead.id,
        userId,
        direction: CommunicationDirection.OUTBOUND,
        status: CallStatus.INITIATED,
        provider: exotelAdapter.providerName,
        fromNumber,
        toNumber,
        startedAt: new Date(),
        ...(input.record ? { recording: { create: { organizationId, consentObtained: true } } } : {}),
      },
    });

    let result;
    try {
      result = await exotelAdapter.connectCall({
        from: fromNumber,
        to: toNumber,
        callerId: env.EXOTEL_CALLER_ID!,
        record: input.record,
        customField: call.id,
        statusCallback: `${env.WEBHOOK_BASE_URL.replace(/\/$/, '')}/api/${env.API_VERSION}/webhooks/exotel/status`,
        recordingNoticeUrl: input.record ? env.EXOTEL_RECORDING_NOTICE_URL : undefined,
      });
    } catch (error) {
      const providerStatus = error instanceof AppError
        ? (error.details as { providerStatus?: number } | undefined)?.providerStatus : undefined;
      const rejected = providerStatus !== undefined && providerStatus >= 400 && providerStatus < 500;
      await prisma.call.updateMany({ where: { id: call.id, organizationId, providerCallId: null }, data: rejected
        ? { status: CallStatus.FAILED, endedAt: new Date(), outcome: 'Provider rejected call request' }
        : { outcome: 'Provider acknowledgement unavailable' } });
      if (rejected && input.record) {
        await prisma.callRecording.updateMany({ where: { callId: call.id, organizationId, status: RecordingStatus.PENDING },
          data: { status: RecordingStatus.FAILED } });
      }
      throw error;
    }

    const [updated] = await prisma.$transaction([
      prisma.call.update({
        where: { id: call.id, organizationId },
        data: { providerCallId: result.providerCallId, ...(result.startedAt ? { startedAt: result.startedAt } : {}) },
        include: { recording: { select: recordingFields } },
      }),
      prisma.activity.create({
        data: { organizationId, leadId: lead.id, userId, type: ActivityType.CALL, title: 'Outbound call initiated',
          metadata: { providerCallId: result.providerCallId, recordingRequested: input.record } },
      }),
    ]);
    return updated;
  },

  async getCall(organizationId: string, id: string) {
    const call = await prisma.call.findFirst({
      where: { id, organizationId },
      include: { recording: { select: recordingFields }, lead: true, user: { select: { id: true, name: true, phone: true } } },
    });
    if (!call) throw new AppError('Call not found', 404, 'CALL_NOT_FOUND');
    return call;
  },

  async reconcileCall(organizationId: string, id: string) {
    const call = await prisma.call.findFirst({ where: { id, organizationId } });
    if (!call) throw new AppError('Call not found', 404, 'CALL_NOT_FOUND');
    if (call.provider !== exotelAdapter.providerName || !call.providerCallId) {
      throw new AppError('Exotel has not supplied a call reference', 409, 'PROVIDER_CALL_ID_REQUIRED');
    }
    const details = await exotelAdapter.getCallDetails(call.providerCallId);
    const observation = readObservation(details, call.direction);
    await prisma.$transaction(async (tx) => {
      const current = await tx.call.findFirst({
        where: { id, organizationId, provider: exotelAdapter.providerName, providerCallId: call.providerCallId },
        include: observationInclude,
      });
      if (!current) throw new AppError('Call not found', 404, 'CALL_NOT_FOUND');
      await applyObservation(tx, current, observation, true);
    }, { isolationLevel: 'Serializable' });
    return this.getCall(organizationId, id);
  },

  async saveNotes(organizationId: string, id: string, userId: string, input: { notes: string }) {
    return prisma.$transaction(async (tx) => {
      const call = await tx.call.findFirst({ where: { id, organizationId }, select: { leadId: true, notes: true } });
      if (!call) throw new AppError('Call not found', 404, 'CALL_NOT_FOUND');
      if ((call.notes ?? '') !== input.notes && call.leadId && await tx.lead.count({ where: { id: call.leadId, organizationId } })) {
        await tx.activity.create({ data: { organizationId, leadId: call.leadId, userId, type: ActivityType.NOTE,
          title: 'Call notes updated', metadata: { callId: id } } });
      }
      return tx.call.update({ where: { id, organizationId }, data: { notes: input.notes || null },
        include: { recording: { select: recordingFields } } });
    });
  },

  async getLeadCalls(organizationId: string, leadId: string) {
    const lead = await prisma.lead.findFirst({ where: { id: leadId, organizationId } });
    if (!lead) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    return prisma.call.findMany({
      where: { organizationId, leadId },
      orderBy: { createdAt: 'desc' },
      include: { recording: { select: recordingFields }, user: { select: { id: true, name: true } } },
    });
  },

  async getRecording(organizationId: string, callId: string) {
    const call = await prisma.call.findFirst({ where: { id: callId, organizationId }, include: {
      recording: true, lead: { select: { organizationId: true, consentCallRecording: true } },
    } });
    if (!call) throw new AppError('Call not found', 404, 'CALL_NOT_FOUND');
    const recording = call.recording;
    if (recording?.organizationId !== organizationId || !recording.providerRecordingUrl || recording.status !== RecordingStatus.AVAILABLE) {
      throw new AppError('Call recording is not available', 404, 'RECORDING_NOT_AVAILABLE');
    }
    if (!recording.consentObtained || !recording.noticePlayed || call.lead?.organizationId !== organizationId || !call.lead.consentCallRecording) {
      throw new AppError('Call recording consent is required for playback', 403, 'CALL_RECORDING_CONSENT_REQUIRED');
    }
    const url = safeRecordingUrl(recording.providerRecordingUrl);
    if (!url) {
      throw new AppError('Call recording provider URL is not allowed', 502, 'INVALID_RECORDING_URL');
    }
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    if (!response.ok || !response.body) throw new AppError('Unable to retrieve call recording', 502, 'RECORDING_FETCH_FAILED');
    const mimeType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (mimeType && mimeType !== 'application/octet-stream' && !mimeType.startsWith('audio/')) {
      throw new AppError('Provider did not return call audio', 502, 'INVALID_RECORDING_CONTENT');
    }
    return { body: Buffer.from(await response.arrayBuffer()), contentType: mimeType?.startsWith('audio/') ? mimeType : 'audio/mpeg' };
  },

  async handleWebhook(payload: ExotelPayload, inboundEndpoint = false) {
    const callSid = asString(payload, 'CallSid', 'call_sid');
    if (!callSid) throw new AppError('Exotel callback is missing CallSid', 400, 'INVALID_WEBHOOK_PAYLOAD');
    const direction = asString(payload, 'Direction', 'direction')?.toLowerCase();
    const provider = 'exotel_voice';
    const externalEventId = webhookExternalId(payload);
    return processInboundWebhook({ provider, externalEventId, eventType: `call.${asString(payload, 'EventType', 'event_type') ?? 'status'}` }, async (tx, event) => {
      const quarantine = async (reason: string) => {
        await event.ignore(reason);
        return { quarantined: true };
      };

      // The route authenticates using the configured Exotel account's webhook credentials.
      if (!accountMatches(payload)) return quarantine('UNVERIFIED_PROVIDER_ACCOUNT');

      const calls = await tx.call.findMany({
        where: { provider: 'exotel', providerCallId: callSid }, take: 2,
        include: observationInclude,
      });
      if (calls.length > 1) return quarantine('AMBIGUOUS_PROVIDER_CALL');
      let existing: ObservedCall | undefined = calls[0];
      const inbound = inboundEndpoint || direction === 'inbound' || direction === 'incoming' ||
        existing?.direction === CommunicationDirection.INBOUND;
      let organizationId: string;
      let inboundParty: { leadId: string; fromNumber: string; toNumber: string } | undefined;

      if (inbound) {
        if (existing?.direction === CommunicationDirection.OUTBOUND || direction?.startsWith('outbound') || direction === 'outgoing') {
          return quarantine('CALL_DIRECTION_MISMATCH');
        }
        // A terminal CDR's To can be the agent; a saved call keeps the original virtual number.
        const destination = webhookDestination(explicitExoPhone(payload) ?? existing?.toNumber ?? asString(payload, 'To', 'to'));
        if (!destination) return quarantine('INVALID_ENDPOINT_NUMBER');
        const route = await resolveInboundWorkspace(tx, 'exotel', env.EXOTEL_SID!, destination);
        if ('reason' in route) return quarantine(route.reason);
        organizationId = route.organizationId;

        if (existing) {
          const sender = callerFrom(payload);
          if (existing.organizationId !== organizationId || webhookDestination(existing.toNumber) !== destination ||
              sender && sender !== existing.fromNumber ||
              (existing.leadId && existing.lead?.organizationId !== organizationId)) return quarantine('CALL_ROUTE_MISMATCH');
        } else {
          const sender = callerFrom(payload);
          if (!sender) return quarantine('INVALID_ENDPOINT_NUMBER');
          const leads = await findInboundLeads(tx, organizationId, sender);
          if (leads.length > 1) return quarantine('AMBIGUOUS_WORKSPACE_LEAD');
          if (!leads.length && !env.EXOTEL_CREATE_UNKNOWN_LEADS) return quarantine('UNKNOWN_WORKSPACE_CALLER');
          const lead = leads[0] ?? await tx.lead.create({ data: { organizationId, fullName: 'Inbound caller', phone: sender,
            source: LeadSource.CALL }, select: { id: true } });
          inboundParty = { leadId: lead.id, fromNumber: sender, toNumber: destination };
        }
      } else {
        // A callback can arrive before the Connect response. Only the original
        // CRM call ID and both matching endpoints can bind that early callback.
        const customId = asString(payload, 'CustomField', 'custom_field');
        const to = webhookPhone(asString(payload, 'To', 'to'));
        const from = callerFrom(payload);
        if (!existing && customId && /^[a-f0-9-]{36}$/i.test(customId) && from && to) {
          const pending = await tx.call.findFirst({ where: { id: customId, provider: 'exotel', providerCallId: null,
            direction: CommunicationDirection.OUTBOUND, fromNumber: from, toNumber: to }, include: observationInclude });
          if (pending) {
            existing = await tx.call.update({ where: { id: pending.id, organizationId: pending.organizationId },
              data: { providerCallId: callSid }, include: observationInclude });
          }
        }
        if (!existing) return quarantine('UNKNOWN_PROVIDER_CALL');
        if (customId && customId !== existing.id) return quarantine('CALL_ROUTE_MISMATCH');
        organizationId = existing.organizationId;
      }

      const observation = readObservation(payload, inbound ? CommunicationDirection.INBOUND : CommunicationDirection.OUTBOUND);
      let callId: string | undefined;
      if (existing) {
        await applyObservation(tx, existing, observation);
        callId = existing.id;
      } else if (inboundParty) {
        const status = observation.status ?? CallStatus.INITIATED;
        const created = await tx.call.create({
          data: { ...inboundParty, organizationId, direction: CommunicationDirection.INBOUND, status,
            provider: 'exotel', providerCallId: callSid, durationSeconds: observation.duration,
            startedAt: observation.startedAt, endedAt: observation.endedAt,
            ...(status === CallStatus.MISSED ? { outcome: 'Missed call' } : {}) },
          select: { id: true },
        });
        await tx.activity.create({ data: { organizationId, leadId: inboundParty.leadId, type: ActivityType.CALL,
          title: status === CallStatus.MISSED ? 'Missed inbound call' : 'Inbound call received', metadata: { providerCallId: callSid } } });
        callId = created.id;
      }

      // Keep provider identity and status in the webhook ledger; recording URLs,
      // dialled numbers and IVR digits are not part of a persisted webhook payload.
      await event.complete(organizationId, { callSid, providerStatus: providerStatus(payload), callId: callId ?? null });
      return { quarantined: false, callId };
    });
  },
};
