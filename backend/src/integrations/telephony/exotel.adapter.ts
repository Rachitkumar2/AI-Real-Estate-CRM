import { env } from '../../config/env';
import { AppError } from '../../utils/AppError';
import type { Prisma } from '@prisma/client';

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

function rejectedCall(status: number, payload: any) {
  const exception = payload?.RestException ?? payload?.restException ?? payload;
  const reason = typeof exception?.Message === 'string' ? exception.Message : typeof exception?.message === 'string' ? exception.message : '';
  const code = String(exception?.Code ?? exception?.code ?? '');
  const details = { providerStatus: status, ...(/^\d{1,8}$/.test(code) ? { providerCode: code } : {}) };
  let message = 'Exotel could not accept the call request. Ask your workspace manager to check the Exotel account.';

  if (status === 429) message = 'Exotel is receiving too many call requests. Wait before trying again.';
  else if (status >= 500) message = 'Exotel did not acknowledge the call request. Check Exotel and your handset before retrying.';
  else if (status === 401 || status === 404) message = 'Exotel could not verify the configured account. Ask your workspace manager to check the credentials and account region.';
  else if (code === '10706') message = 'Exotel reports that the agent’s phone is busy. End the other call before retrying.';
  else if (/\b(insufficient|low)\b.*\b(balance|credit)|\b(balance|credit)\b.*\b(insufficient|low)\b/i.test(reason)) message = 'Exotel reports insufficient calling credit. Ask your workspace manager to check the account balance.';
  else if (/\bkyc\b/i.test(reason)) message = 'Exotel requires account verification (KYC) for this call. Ask your workspace manager to check KYC in Exotel.';
  else if (/\b(whitelist(?:ed)?|verified number|number is not verified|trial account)\b/i.test(reason)) message = 'Exotel restricts this call to approved numbers. Ask your workspace manager to check the agent and recipient numbers in Exotel.';
  else if (/\b(caller\s*id|exophone)\b/i.test(reason)) message = 'Exotel rejected the caller ID. Ask your workspace manager to check the configured ExoPhone.';
  else if (status === 403) message = 'Exotel blocked the call. Ask your workspace manager to check the account’s calling permissions.';
  else if (status === 400) message = 'Exotel rejected the call details. Check the agent and lead phone numbers or ask your workspace manager to check the Exotel setup.';

  return new AppError(message, status === 429 ? 503 : 502, 'EXOTEL_CALL_ERROR', details);
}

const accountEndpoint = () =>
  `https://${env.EXOTEL_SUBDOMAIN.replace(/^https?:\/\//, '').replace(/\/$/, '')}/v1/Accounts/${encodeURIComponent(env.EXOTEL_SID!)}`;
const authorization = () =>
  `Basic ${Buffer.from(`${env.EXOTEL_API_KEY!}:${env.EXOTEL_API_TOKEN!}`).toString('base64')}`;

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

    const endpoint = `${accountEndpoint()}/Calls/connect.json`;
    const form = new URLSearchParams({
      From: input.from,
      To: input.to,
      CallerId: input.callerId,
      CallType: 'trans',
      Record: String(input.record),
      ...(input.record ? { RecordingChannels: 'single', RecordingFormat: 'mp3' } : {}),
      CustomField: input.customField.slice(0, 128),
      StatusCallback: input.statusCallback,
      'StatusCallbackEvents[0]': 'terminal',
      'StatusCallbackEvents[1]': 'answered',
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
          Authorization: authorization(),
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });

      const text = await response.text();
      let payload: any;
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        const sid = text.match(/<Sid>([^<]+)<\/Sid>/i)?.[1];
        const status = text.match(/<Status>([^<]+)<\/Status>/i)?.[1];
        payload = sid ? { Call: { Sid: sid, Status: status } } : {
          Message: text.match(/<Message>([^<]+)<\/Message>/i)?.[1],
          Code: text.match(/<Code>(\d+)<\/Code>/i)?.[1],
        };
      }

      if (!response.ok) {
        throw rejectedCall(response.status, payload);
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
        'Exotel did not acknowledge the call request. Check Exotel and your handset before retrying.',
        502,
        'EXOTEL_CALL_ERROR'
      );
    }
  }

  public async getCallDetails(sid: string): Promise<Record<string, Prisma.JsonValue>> {
    if (!this.isConfigured()) throw new AppError('Exotel voice credentials are not configured', 503, 'PROVIDER_NOT_CONFIGURED');
    try {
      const response = await fetch(`${accountEndpoint()}/Calls/${encodeURIComponent(sid)}.json`, {
        headers: { Authorization: authorization(), Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        throw new AppError('Exotel could not return the call details', response.status === 429 ? 503 : 502, 'EXOTEL_DETAILS_ERROR');
      }
      const payload: unknown = await response.json();
      const call = extractCall(payload);
      if (!call || call.Sid !== sid || (call.AccountSid !== undefined && call.AccountSid !== env.EXOTEL_SID)) {
        throw new AppError('Exotel returned unexpected call details', 502, 'EXOTEL_INVALID_RESPONSE');
      }
      return call;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('Exotel could not return the call details', 502, 'EXOTEL_DETAILS_ERROR');
    }
  }
}

export const exotelAdapter = new ExotelAdapter();
