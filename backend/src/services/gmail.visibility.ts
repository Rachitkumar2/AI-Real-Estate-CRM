import type { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';

export const visibleCommunication: Prisma.CommunicationWhereInput = {
  OR: [{ provider: { not: 'gmail' } }, { gmailRelevance: 'RELEVANT' }],
};

const emailActivityMessageId = (activity: { type: string; metadata: Prisma.JsonValue }): string | undefined => {
  const { metadata } = activity;
  if (activity.type !== 'EMAIL' || !metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return;
  return typeof metadata.providerMessageId === 'string' ? metadata.providerMessageId : undefined;
};

// Older Gmail imports also copied subjects into separate timeline activity records.
export async function filterHiddenGmailActivities<T extends { type: string; metadata: Prisma.JsonValue }>(
  organizationId: string, activities: T[],
): Promise<T[]> {
  const ids = activities.flatMap((activity) => {
    const id = emailActivityMessageId(activity);
    return id ? [id] : [];
  });
  if (!ids.length) return activities;
  const hidden = await prisma.communication.findMany({
    where: {
      organizationId, provider: 'gmail', providerMessageId: { in: ids },
      OR: [{ gmailRelevance: null }, { gmailRelevance: { in: ['AMBIGUOUS', 'IRRELEVANT'] } }],
    },
    select: { providerMessageId: true },
  });
  const hiddenIds = new Set(hidden.map(({ providerMessageId }) => providerMessageId));
  return activities.filter((activity) => !hiddenIds.has(emailActivityMessageId(activity) ?? null));
}
