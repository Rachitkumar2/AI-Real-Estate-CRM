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
  return val.includes('your-') || val.includes('replace-with');
};

const formatWhatsAppAddress = (phone: string): string => {
  const cleaned = phone.trim();
  return cleaned.startsWith('whatsapp:') ? cleaned : `whatsapp:${cleaned}`;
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

export class TwilioWhatsAppAdapter implements IMessageProviderAdapter {
  public readonly providerName = 'twilio_whatsapp';

  public isConfigured(): boolean {
    return (
      !isPlaceholder(env.TWILIO_ACCOUNT_SID) &&
      !isPlaceholder(env.TWILIO_AUTH_TOKEN) &&
      Boolean(env.TWILIO_ACCOUNT_SID?.startsWith('AC'))
    );
  }

  public async sendMessage(input: OutboundMessageInput): Promise<OutboundMessageResult> {
    if (!this.isConfigured()) {
      throw new AppError(
        'Twilio WhatsApp credentials are not configured in .env',
        503,
        'PROVIDER_NOT_CONFIGURED'
      );
    }

    const client = twilio(env.TWILIO_ACCOUNT_SID!, env.TWILIO_AUTH_TOKEN!);
    const defaultStatusCallback =
      env.WEBHOOK_BASE_URL && !isPlaceholder(env.WEBHOOK_BASE_URL)
        ? `${env.WEBHOOK_BASE_URL.replace(/\/$/, '')}/api/${env.API_VERSION}/webhooks/whatsapp/status`
        : undefined;
    const statusCallback = input.statusCallback ?? defaultStatusCallback;

    try {
      const message = await client.messages.create({
        from: formatWhatsAppAddress(env.TWILIO_WHATSAPP_NUMBER),
        to: formatWhatsAppAddress(input.to),
        ...(input.contentSid ? { contentSid: input.contentSid, contentVariables: JSON.stringify(input.contentVariables ?? {}) }
          : { ...(input.body ? { body: input.body } : {}), ...(input.mediaUrl ? { mediaUrl: [input.mediaUrl] } : {}) }),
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
        rejected ? `Twilio rejected the WhatsApp message${Number.isSafeInteger(code) ? ` (code ${code})` : ''}.`
          : 'WhatsApp submission could not be confirmed. Check the conversation and Twilio message logs before retrying.',
        rejected ? 502 : 503,
        'TWILIO_WHATSAPP_ERROR',
        { ...(Number.isSafeInteger(code) ? { twilioCode: code } : {}), status }
      );
    }
  }
}

export const twilioWhatsAppAdapter = new TwilioWhatsAppAdapter();
