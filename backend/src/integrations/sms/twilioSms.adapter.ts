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
    const statusCallback =
      env.WEBHOOK_BASE_URL && !isPlaceholder(env.WEBHOOK_BASE_URL)
        ? `${env.WEBHOOK_BASE_URL.replace(/\/$/, '')}/api/${env.API_VERSION}/webhooks/sms/status`
        : undefined;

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
    } catch (error: any) {
      throw new AppError(
        error?.message || 'Failed to send SMS via Twilio',
        502,
        'TWILIO_SMS_ERROR',
        { twilioCode: error?.code, status: error?.status }
      );
    }
  }
}

export const twilioSmsAdapter = new TwilioSmsAdapter();
