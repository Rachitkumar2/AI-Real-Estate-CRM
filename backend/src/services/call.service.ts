import {
  ActivityType,
  CallStatus,
  CommunicationDirection,
  Prisma,
  RecordingStatus,
  WebhookStatus,
} from '@prisma/client';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { exotelAdapter } from '../integrations/telephony/exotel.adapter';
import { AppError } from '../utils/AppError';
import { normalizePhone } from '../utils/phone';

type ExotelPayload = Record<string, unknown>;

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
  const parsed = new Date(value.replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const mapStatus = (status: string | null, eventType: string | null): CallStatus => {
  if (eventType?.toLowerCase() === 'answered') return CallStatus.ANSWERED;
  switch ((status ?? '').toLowerCase()) {
    case 'queued':
      return CallStatus.INITIATED;
    case 'ringing':
      return CallStatus.RINGING;
    case 'in-progress':
    case 'in_progress':
      return CallStatus.RINGING;
    case 'answered':
      return CallStatus.ANSWERED;
    case 'completed':
      return CallStatus.COMPLETED;
    case 'busy':
      return CallStatus.BUSY;
    case 'no-answer':
    case 'no_answer':
      return CallStatus.NO_ANSWER;
    case 'failed':
    case 'canceled':
    case 'cancelled':
      return CallStatus.FAILED;
    default:
      return CallStatus.INITIATED;
  }
};

const webhookExternalId = (payload: ExotelPayload): string => {
  const callSid = asString(payload, 'CallSid', 'call_sid');
  if (!callSid) throw new AppError('Exotel callback is missing CallSid', 400, 'INVALID_WEBHOOK_PAYLOAD');
  const eventType = asString(payload, 'EventType', 'event_type') ?? 'terminal';
  const dateUpdated = asString(payload, 'DateUpdated', 'date_updated') ?? '';
  const status = asString(payload, 'Status', 'CallStatus', 'status') ?? '';
  return `${callSid}:${eventType}:${status}:${dateUpdated}`;
};

const recordingUrlFrom = (payload: ExotelPayload): string | null => {
  const value = asString(payload, 'RecordingUrl', 'recording_url');
  return value && /^https:\/\//i.test(value) ? value : null;
};

const toActivityMetadata = (payload: ExotelPayload): Record<string, string | number | null> => ({
  provider: 'exotel',
  providerCallId: asString(payload, 'CallSid', 'call_sid'),
  providerStatus: asString(payload, 'Status', 'CallStatus', 'status'),
});

export const callService = {
  async initiateOutboundCall(organizationId: string, userId: string, input: { leadId: string; record: boolean }) {
    const [lead, user] = await Promise.all([
      prisma.lead.findFirst({ where: { id: input.leadId, organizationId } }),
      prisma.user.findFirst({ where: { id: userId, organizationId, isActive: true } }),
    ]);
    if (!lead) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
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
        ...(input.record ? { recording: { create: { organizationId, consentObtained: true, noticePlayed: true } } } : {}),
      },
      include: { recording: true },
    });

    try {
      const result = await exotelAdapter.connectCall({
        from: fromNumber,
        to: toNumber,
        callerId: env.EXOTEL_CALLER_ID!,
        record: input.record,
        customField: call.id,
        statusCallback: `${env.WEBHOOK_BASE_URL.replace(/\/$/, '')}/api/${env.API_VERSION}/webhooks/exotel/status`,
        recordingNoticeUrl: input.record ? env.EXOTEL_RECORDING_NOTICE_URL : undefined,
      });
      const updated = await prisma.call.update({
        where: { id: call.id },
        data: {
          providerCallId: result.providerCallId,
          ...(result.startedAt ? { startedAt: result.startedAt } : {}),
          ...(result.recordingUrl && input.record
            ? { recording: { update: { providerRecordingUrl: result.recordingUrl, status: RecordingStatus.AVAILABLE } } }
            : {}),
        },
        include: { recording: true },
      });
      await prisma.$transaction([
        prisma.lead.update({ where: { id: lead.id }, data: { lastContactAt: new Date() } }),
        prisma.activity.create({
          data: {
            organizationId,
            leadId: lead.id,
            userId,
            type: ActivityType.CALL,
            title: 'Outbound call initiated',
            description: `Call to ${lead.fullName}`,
            metadata: { providerCallId: result.providerCallId, recordingRequested: input.record },
          },
        }),
      ]);
      return updated;
    } catch (error) {
      await prisma.call.update({ where: { id: call.id }, data: { status: CallStatus.FAILED, endedAt: new Date() } });
      throw error;
    }
  },

  async getCall(organizationId: string, id: string) {
    const call = await prisma.call.findFirst({
      where: { id, organizationId },
      include: { recording: true, lead: true, user: { select: { id: true, name: true, phone: true } } },
    });
    if (!call) throw new AppError('Call not found', 404, 'CALL_NOT_FOUND');
    return call;
  },

  async getLeadCalls(organizationId: string, leadId: string) {
    const lead = await prisma.lead.findFirst({ where: { id: leadId, organizationId } });
    if (!lead) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    return prisma.call.findMany({
      where: { organizationId, leadId },
      orderBy: { createdAt: 'desc' },
      include: { recording: true, user: { select: { id: true, name: true } } },
    });
  },

  async getRecording(organizationId: string, callId: string) {
    const call = await prisma.call.findFirst({ where: { id: callId, organizationId }, include: { recording: true } });
    if (!call) throw new AppError('Call not found', 404, 'CALL_NOT_FOUND');
    if (!call.recording?.providerRecordingUrl || call.recording.status !== RecordingStatus.AVAILABLE) {
      throw new AppError('Call recording is not available', 404, 'RECORDING_NOT_AVAILABLE');
    }
    const url = new URL(call.recording.providerRecordingUrl);
    if (url.protocol !== 'https:' || !/(^|\.)amazonaws\.com$|(^|\.)exotel\.com$/i.test(url.hostname)) {
      throw new AppError('Call recording provider URL is not allowed', 502, 'INVALID_RECORDING_URL');
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok || !response.body) throw new AppError('Unable to retrieve call recording', 502, 'RECORDING_FETCH_FAILED');
    return { body: Buffer.from(await response.arrayBuffer()), contentType: response.headers.get('content-type') || 'audio/mpeg' };
  },

  async handleWebhook(payload: ExotelPayload) {
    const callSid = asString(payload, 'CallSid', 'call_sid');
    if (!callSid) throw new AppError('Exotel callback is missing CallSid', 400, 'INVALID_WEBHOOK_PAYLOAD');
    const externalEventId = webhookExternalId(payload);
    const existing = await prisma.webhookEvent.findUnique({ where: { provider_externalEventId: { provider: 'exotel_voice', externalEventId } } });
    if (existing) return { duplicate: true, eventId: existing.id };

    const existingCall = await prisma.call.findFirst({ where: { provider: 'exotel', providerCallId: callSid } });
    let organizationId = existingCall?.organizationId ?? null;
    let targetLeadId = existingCall?.leadId ?? null;
    const direction = (asString(payload, 'Direction', 'direction') ?? '').toLowerCase();
    if (!existingCall && direction === 'inbound') {
      const from = asString(payload, 'From', 'from');
      if (from) {
        const lead = await prisma.lead.findFirst({ where: { phone: normalizePhone(from) }, orderBy: { updatedAt: 'desc' } });
        organizationId = lead?.organizationId ?? null;
        targetLeadId = lead?.id ?? null;
      }
    }

    const status = mapStatus(asString(payload, 'Status', 'CallStatus', 'status'), asString(payload, 'EventType', 'event_type'));
    const now = new Date();
    const duration = asInt(payload, 'ConversationDuration', 'Duration', 'duration');
    const startedAt = parseProviderDate(asString(payload, 'StartTime', 'DateCreated', 'start_time'));
    const endedAt = parseProviderDate(asString(payload, 'EndTime', 'DateUpdated', 'end_time'));
    const recordingUrl = recordingUrlFrom(payload);

    const result = await prisma.$transaction(async (tx) => {
      const event = await tx.webhookEvent.create({
        data: {
          organizationId,
          provider: 'exotel_voice',
          externalEventId,
          eventType: `call.${asString(payload, 'EventType', 'event_type') ?? status.toLowerCase()}`,
          payload: payload as Prisma.InputJsonValue,
          status: WebhookStatus.PROCESSED,
          processedAt: now,
        },
      });

      if (existingCall) {
        await tx.call.update({
          where: { id: existingCall.id },
          data: {
            status,
            ...(duration !== null ? { durationSeconds: duration } : {}),
            ...(startedAt ? { startedAt } : {}),
            ...(endedAt ? { endedAt } : status === CallStatus.COMPLETED || status === CallStatus.FAILED || status === CallStatus.BUSY || status === CallStatus.NO_ANSWER ? { endedAt: now } : {}),
            ...(recordingUrl ? { recording: { upsert: { create: { organizationId: existingCall.organizationId, providerRecordingUrl: recordingUrl, status: RecordingStatus.AVAILABLE }, update: { providerRecordingUrl: recordingUrl, status: RecordingStatus.AVAILABLE } } } } : {}),
          },
        });
      } else if (organizationId && targetLeadId) {
        const created = await tx.call.create({
          data: {
            organizationId,
            leadId: targetLeadId,
            direction: direction === 'inbound' ? CommunicationDirection.INBOUND : CommunicationDirection.OUTBOUND,
            status,
            provider: 'exotel',
            providerCallId: callSid,
            fromNumber: normalizePhone(asString(payload, 'From', 'from') ?? env.EXOTEL_CALLER_ID ?? ''),
            toNumber: normalizePhone(asString(payload, 'To', 'to') ?? env.EXOTEL_CALLER_ID ?? ''),
            durationSeconds: duration,
            startedAt: startedAt ?? now,
            endedAt,
            ...(recordingUrl ? { recording: { create: { organizationId, providerRecordingUrl: recordingUrl, status: RecordingStatus.AVAILABLE } } } : {}),
          },
        });
        await tx.activity.create({ data: { organizationId, leadId: targetLeadId, type: ActivityType.CALL, title: 'Inbound call received', metadata: toActivityMetadata(payload) } });
        return { eventId: event.id, callId: created.id, unmatched: false };
      }
      return { eventId: event.id, callId: existingCall?.id ?? null, unmatched: !organizationId || !targetLeadId };
    });
    if (result.unmatched) logger.warn({ callSid }, 'Exotel inbound callback could not be matched to a tenant lead');
    return { duplicate: false, ...result };
  },
};
