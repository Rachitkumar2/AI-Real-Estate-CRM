import { Prisma, WebhookStatus } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { normalizePhone } from '../utils/phone';

const routeSchema = z.array(z.object({
  provider: z.enum(['twilio_whatsapp', 'twilio_sms', 'exotel']),
  accountId: z.string().trim().min(1),
  destination: z.string().regex(/^\+[1-9]\d{6,14}$/),
  organizationId: z.string().uuid(),
}).strict());
type Provider = z.infer<typeof routeSchema>[number]['provider'];

export function webhookPhone(value: unknown, whatsapp = false): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const phone = whatsapp ? trimmed.replace(/^whatsapp:/i, '') : trimmed;
  if (!/^\+?[\d().\s-]+$/.test(phone)) return null;
  const normalized = normalizePhone(phone);
  return /^\+[1-9]\d{6,14}$/.test(normalized) ? normalized : null;
}

export function webhookDestination(value: unknown, whatsapp = false): string | null {
  if (typeof value !== 'string' || !(whatsapp ? value.trim().replace(/^whatsapp:/i, '') : value.trim()).startsWith('+')) return null;
  return webhookPhone(value, whatsapp);
}

export async function resolveInboundWorkspace(tx: Prisma.TransactionClient, provider: Provider, accountId: string, destination: string): Promise<{ organizationId: string } | { reason: string }> {
  let configured: unknown;
  try {
    configured = JSON.parse(env.INBOUND_PROVIDER_ROUTES ?? '[]');
  } catch {
    return { reason: 'INVALID_ROUTE_CONFIGURATION' } as const;
  }
  const parsed = routeSchema.safeParse(configured);
  if (!parsed.success) return { reason: 'INVALID_ROUTE_CONFIGURATION' } as const;
  const matches = parsed.data.filter((route) => route.provider === provider && route.accountId === accountId && route.destination === destination);
  if (matches.length !== 1) return { reason: matches.length ? 'AMBIGUOUS_PROVIDER_ROUTE' : 'UNMAPPED_PROVIDER_DESTINATION' } as const;
  const organization = await tx.organization.findUnique({ where: { id: matches[0].organizationId }, select: { id: true } });
  return organization ? { organizationId: organization.id } : { reason: 'UNKNOWN_MAPPED_WORKSPACE' } as const;
}

export function findInboundLeads(tx: Prisma.TransactionClient, organizationId: string, phone: string) {
  return tx.lead.findMany({ where: { organizationId, phone }, select: { id: true }, take: 2 });
}

export async function processInboundWebhook<T extends object>(
  identity: { provider: string; externalEventId: string; eventType: string },
  process: (tx: Prisma.TransactionClient, event: { complete: (organizationId: string, payload: Prisma.InputJsonValue) => Promise<void>; ignore: (reason: string) => Promise<void> }) => Promise<T>,
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const claimed = await tx.webhookEvent.createMany({ data: { ...identity, payload: {} }, skipDuplicates: true });
        const { id: eventId, status } = await tx.webhookEvent.findUniqueOrThrow({
          where: { provider_externalEventId: { provider: identity.provider, externalEventId: identity.externalEventId } },
          select: { id: true, status: true },
        });
        if (!claimed.count) return { duplicate: true as const, eventId, quarantined: status === WebhookStatus.IGNORED };

        const complete = async (organizationId: string, payload: Prisma.InputJsonValue) => {
          await tx.webhookEvent.update({ where: { id: eventId }, data: { organizationId, payload, status: WebhookStatus.PROCESSED, processedAt: new Date() } });
        };
        const ignore = async (reason: string) => {
          await tx.webhookEvent.update({ where: { id: eventId }, data: { status: WebhookStatus.IGNORED, errorMessage: reason, processedAt: new Date() } });
        };
        const result = await process(tx, { complete, ignore });
        return { duplicate: false as const, eventId, ...result };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034' || attempt >= 2) throw error;
    }
  }
}
