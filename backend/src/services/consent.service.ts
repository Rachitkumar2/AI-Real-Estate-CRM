import { CommunicationChannel, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';

// Call after locking the lead so changes recorded in the same millisecond stay ordered.
export async function nextConsentTimestamp(tx: Prisma.TransactionClient, organizationId: string, leadId: string) {
  const latest = await tx.consentHistory.findFirst({
    where: { organizationId, leadId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true },
  });
  return new Date(Math.max(Date.now(), (latest?.createdAt.getTime() ?? 0) + 1));
}

export async function hasCurrentConsent(organizationId: string, leadId: string, channel: CommunicationChannel) {
  const latest = await prisma.consentHistory.findFirst({
    where: { organizationId, leadId, channel },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { allowed: true },
  });
  return latest?.allowed === true;
}
