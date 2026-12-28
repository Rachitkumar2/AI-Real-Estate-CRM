import { env } from '../../config/env';
import { AppError } from '../../utils/AppError';

export interface ExotelOutboundCallInput {
  from: string;
  to: string;
  callerId: string;
  record: boolean;
  customField: string;
  statusCallback: string;
  recordingNoticeUrl?: string;
}

export interface ExotelCallResult {
  providerCallId: string;
  rawStatus?: string;
  startedAt?: Date;
  recordingUrl?: string | null;
}

const isPlaceholder = (value?: string): boolean => {
  if (!value) return true;
  return /^(your-|replace-with|XXXX|your_)/i.test(value);
};

const parseExotelDate = (value: unknown): Date | undefined => {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = new Date(value.replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
};

const extractCall = (payload: any): any => payload?.Call ?? payload?.call ?? payload;

export class ExotelAdapter {
  public readonly providerName = 'exotel';

  public isConfigured(): boolean {
    return (
      !isPlaceholder(env.EXOTEL_API_KEY) &&
      !isPlaceholder(env.EXOTEL_API_TOKEN) &&
      !isPlaceholder(env.EXOTEL_SID) &&
      !isPlaceholder(env.EXOTEL_CALLER_ID) &&
      Boolean(env.EXOTEL_SUBDOMAIN)
    );
  }

  public async connectCall(input: ExotelOutboundCallInput): Promise<ExotelCallResult> {
    if (!this.isConfigured()) {
      throw new AppError(
        'Exotel voice credentials are not configured in .env',
        503,
        'PROVIDER_NOT_CONFIGURED'
      );
    }

    const endpoint = `https://${env.EXOTEL_SUBDOMAIN.replace(/^https?:\/\//, '').replace(/\/$/, '')}/v1/Accounts/${encodeURIComponent(env.EXOTEL_SID!)}/Calls/connect`;
    const form = new URLSearchParams({
      From: input.from,
      To: input.to,
      CallerId: input.callerId,
      CallType: 'trans',
      Record: String(input.record),
      RecordingChannels: 'single',
      RecordingFormat: 'mp3',
      CustomField: input.customField.slice(0, 128),
      StatusCallback: input.statusCallback,
      StatusCallbackEvents: 'terminal,answered',
      StatusCallbackContentType: 'application/json',
    });
    if (input.recordingNoticeUrl) {
      form.set('StartPlaybackToNew', 'Both');
      form.set('StartPlaybackValueNew', input.recordingNoticeUrl);
    }

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${env.EXOTEL_API_KEY!}:${env.EXOTEL_API_TOKEN!}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(15_000),
      });

      const text = await response.text();
      let payload: any;
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        const sid = text.match(/<Sid>([^<]+)<\/Sid>/i)?.[1];
        const status = text.match(/<Status>([^<]+)<\/Status>/i)?.[1];
        payload = sid ? { Call: { Sid: sid, Status: status } } : undefined;
      }

      if (!response.ok) {
        const providerMessage = payload?.RestException?.Message || 'Exotel rejected the call request';
        throw new AppError(providerMessage, response.status === 429 ? 503 : 502, 'EXOTEL_CALL_ERROR', {
          providerStatus: response.status,
        });
      }

      const call = extractCall(payload);
      if (!call?.Sid) {
        throw new AppError('Exotel returned no call identifier', 502, 'EXOTEL_INVALID_RESPONSE');
      }

      return {
        providerCallId: String(call.Sid),
        rawStatus: call.Status ? String(call.Status) : undefined,
        startedAt: parseExotelDate(call.StartTime || call.DateCreated),
        recordingUrl: call.RecordingUrl ? String(call.RecordingUrl) : null,
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        error instanceof Error ? error.message : 'Failed to connect call through Exotel',
        502,
        'EXOTEL_CALL_ERROR'
      );
    }
  }
}

export const exotelAdapter = new ExotelAdapter();
