import twilio from 'twilio';
import { env } from '../../config/env';
import { AppError } from '../../utils/AppError';
import {
  IMessageProviderAdapter,
  OutboundMessageInput,
  OutboundMessageResult,
} from '../types';

const isPlaceholder = (val?: string): boolean => {
  if (!val) return true;
  return val.includes('your-') || val.includes('replace-with') || val.includes('XXXX');
};

const mapTwilioStatus = (status?: string): OutboundMessageResult['status'] => {
  switch ((status ?? '').toLowerCase()) {
    case 'sent':
      return 'SENT';
    case 'delivered':
      return 'DELIVERED';
    case 'failed':
    case 'undelivered':
      return 'FAILED';
    default:
      return 'QUEUED';
  }
};

export class TwilioSmsAdapter implements IMessageProviderAdapter {
  public readonly providerName = 'twilio_sms';

  public isConfigured(): boolean {
    return (
      !isPlaceholder(env.TWILIO_ACCOUNT_SID) &&
      !isPlaceholder(env.TWILIO_AUTH_TOKEN) &&
      !isPlaceholder(env.TWILIO_SMS_NUMBER) &&
      Boolean(env.TWILIO_ACCOUNT_SID?.startsWith('AC'))
    );
  }

  public async sendMessage(input: OutboundMessageInput): Promise<OutboundMessageResult> {
    if (!this.isConfigured()) {
      throw new AppError(
        'Twilio SMS credentials or TWILIO_SMS_NUMBER are not configured in .env',
        503,
        'PROVIDER_NOT_CONFIGURED'
      );
    }

    const client = twilio(env.TWILIO_ACCOUNT_SID!, env.TWILIO_AUTH_TOKEN!);
    const defaultStatusCallback =
      env.WEBHOOK_BASE_URL && !isPlaceholder(env.WEBHOOK_BASE_URL)
        ? `${env.WEBHOOK_BASE_URL.replace(/\/$/, '')}/api/${env.API_VERSION}/webhooks/sms/status`
        : undefined;
    const statusCallback = input.statusCallback ?? defaultStatusCallback;

    try {
      const message = await client.messages.create({
        from: env.TWILIO_SMS_NUMBER!,
        to: input.to,
        body: input.body,
        ...(statusCallback ? { statusCallback } : {}),
      });

      return {
        provider: this.providerName,
        providerMessageId: message.sid,
        status: mapTwilioStatus(message.status),
        sentAt: message.dateCreated ? new Date(message.dateCreated) : new Date(),
        rawStatus: message.status,
      };
    } catch (error: unknown) {
      const status = (error as { status?: number } | undefined)?.status;
      const code = Number((error as { code?: number | string } | undefined)?.code);
      const rejected = typeof status === 'number' && status >= 400 && status < 500 && status !== 408;
      throw new AppError(
        rejected ? `Twilio rejected the SMS${Number.isSafeInteger(code) ? ` (code ${code})` : ''}.`
          : 'SMS submission could not be confirmed. Check the conversation and Twilio message logs before retrying.',
        rejected ? 502 : 503,
        'TWILIO_SMS_ERROR',
        { ...(Number.isSafeInteger(code) ? { twilioCode: code } : {}), status }
      );
    }
  }
}

export const twilioSmsAdapter = new TwilioSmsAdapter();
