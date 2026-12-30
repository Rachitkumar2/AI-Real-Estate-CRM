import { ActivityType, CommunicationChannel, LeadStage, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { leadRepository } from '../repositories/lead.repository';
import { AppError } from '../utils/AppError';
import { normalizePhone } from '../utils/phone';
import type { LeadConsentUpdate } from '../validators/lead.validator';
import { nextConsentTimestamp } from './consent.service';
import { filterHiddenGmailActivities, visibleCommunication } from './gmail.visibility';

const activityMetadata = (value: Prisma.JsonValue) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const consentFields = { WHATSAPP: 'consentWhatsApp', SMS: 'consentSms', EMAIL: 'consentEmail', CALL: 'consentCall' } as const;
type ConsentChannel = keyof typeof consentFields;

async function lockLead(tx: Prisma.TransactionClient, organizationId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM "Lead" WHERE id = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`;
  const lead = await tx.lead.findFirst({ where: { id, organizationId } });
  if (!lead) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
  return lead;
}

export function canViewWorkActivity(activity: { type: ActivityType; userId: string | null; metadata: Prisma.JsonValue },
  agentId: string | undefined, taskIds: Set<string>, visitIds: Set<string>) {
  if (!agentId) return true;
  const details = activityMetadata(activity.metadata);
  if (activity.type === ActivityType.TASK) {
    return typeof details.taskId === 'string' ? taskIds.has(details.taskId) : activity.userId === agentId;
  }
  if (activity.type === ActivityType.SITE_VISIT) {
    return typeof details.siteVisitId === 'string' ? visitIds.has(details.siteVisitId) : activity.userId === agentId;
  }
  return true;
}

export const leadService = {
  async createLead(organizationId: string, actorUserId: string | null, input: any, transaction?: Prisma.TransactionClient,
    publicEnquiry?: { key: string; message: string }) {
    const db = transaction ?? prisma;
    const normalizedPhone = normalizePhone(input.phone);
    const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;

    if (input.ownerId) {
      const owner = await db.user.findFirst({
        where: { id: input.ownerId, organizationId, isActive: true },
      });
      if (!owner) {
        throw new AppError('Assigned owner does not belong to this organization', 400, 'INVALID_OWNER');
      }
    }

    const duplicates = await leadRepository.findDuplicates(
      organizationId,
      normalizedPhone,
      normalizedEmail,
      undefined,
      db,
    );

    if (duplicates.length > 0 && !input.allowDuplicate) {
      throw new AppError(
        'Potential duplicate lead found with matching phone or email',
        409,
        'DUPLICATE_LEAD',
        { duplicates }
      );
    }

    const persistLead = async (tx: Prisma.TransactionClient) => {
      const created = await tx.lead.create({
        data: {
          organizationId,
          ownerId: input.ownerId ?? actorUserId,
          fullName: input.fullName,
          phone: normalizedPhone,
          email: normalizedEmail,
          source: input.source,
          location: input.location,
          propertyType: input.propertyType,
          minBudget: input.minBudget,
          maxBudget: input.maxBudget,
          currency: input.currency ?? 'INR',
          intent: input.intent,
          preferences: input.preferences ?? Prisma.JsonNull,
          timeframe: input.timeframe,
          tags: input.tags ?? [],
          priority: input.priority,
          nextFollowUpAt: input.nextFollowUpAt,
          isDuplicateFlagged: duplicates.length > 0,
          consentWhatsApp: false,
          consentSms: false,
          consentEmail: false,
          consentCall: false,
          ...(publicEnquiry ? {
            publicEnquiryKey: publicEnquiry.key,
            consentWhatsApp: false,
            consentSms: false,
            consentEmail: true,
            consentCall: true,
          } : {}),
        },
        include: {
          owner: { select: { id: true, name: true, email: true, role: true } },
        },
      });

      await tx.stageHistory.create({
        data: {
          organizationId,
          leadId: created.id,
          fromStage: null,
          toStage: created.stage,
          changedById: actorUserId,
          reason: 'Lead created',
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: created.id,
          userId: actorUserId,
          type: ActivityType.SYSTEM,
          title: 'Lead created',
          description: `Lead ${created.fullName} created via ${created.source}`,
        },
      });

      if (publicEnquiry) {
        await tx.consentHistory.createMany({ data: [
          { organizationId, leadId: created.id, channel: 'EMAIL', allowed: true, source: 'PUBLIC_ENQUIRY' },
          { organizationId, leadId: created.id, channel: 'CALL', allowed: true, source: 'PUBLIC_ENQUIRY' },
        ] });
        await tx.activity.create({ data: {
          organizationId,
          leadId: created.id,
          type: ActivityType.NOTE,
          title: 'Public property enquiry',
          description: publicEnquiry.message,
          metadata: {
            submittedAt: created.createdAt.toISOString(),
            consent: { version: 1, scope: 'Respond to this enquiry by phone or email' },
            ...(duplicates.length ? { possibleDuplicateLeadIds: duplicates.map(({ id }) => id) } : {}),
          },
        } });
      }

      return created;
    };

    return transaction ? persistLead(transaction) : prisma.$transaction(persistLead);
  },

  async listLeads(organizationId: string, query: any) {
    const { items, total } = await leadRepository.findMany(
      organizationId,
      {
        search: query.search,
        ownerId: query.ownerId,
        source: query.source,
        stage: query.stage,
        priority: query.priority,
        location: query.location,
        locationExact: query.locationExact,
        locationMissing: query.locationMissing,
        propertyId: query.propertyId,
        startDate: query.startDate,
        endDate: query.endDate,
        dueBefore: query.dueBefore,
        dueAfter: query.dueAfter,
      },
      {
        page: query.page,
        limit: query.limit,
        sortBy: query.sortBy,
        sortOrder: query.sortOrder,
      }
    );

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },

  async getLeadById(organizationId: string, id: string) {
    const lead = await leadRepository.findById(organizationId, id);
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }
    return lead;
  },

  async updateLead(organizationId: string, id: string, input: any, actorUserId: string) {
    const normalizedPhone = input.phone ? normalizePhone(input.phone) : undefined;
    const normalizedEmail =
      input.email !== undefined ? (input.email ? input.email.trim().toLowerCase() : null) : undefined;
    return prisma.$transaction(async (tx) => {
      const existing = await lockLead(tx, organizationId, id);

      const phoneChanged = normalizedPhone !== undefined && normalizedPhone !== existing.phone;
      const emailChanged = normalizedEmail !== undefined && normalizedEmail !== (existing.email?.toLowerCase() ?? null);
      if (phoneChanged || emailChanged) {
        const duplicates = await leadRepository.findDuplicates(
          organizationId, normalizedPhone ?? existing.phone,
          normalizedEmail !== undefined ? normalizedEmail : existing.email, id, tx
        );
        if (duplicates.length > 0 && input.isDuplicateFlagged === undefined) {
          throw new AppError('Another lead in this organization already uses this phone or email',
            409, 'DUPLICATE_LEAD', { duplicates });
        }
      }

      const invalidated: ConsentChannel[] = [];
      if (phoneChanged) invalidated.push('WHATSAPP', 'SMS', 'CALL');
      if (emailChanged) invalidated.push('EMAIL');
      if (invalidated.length) {
        const createdAt = await nextConsentTimestamp(tx, organizationId, id);
        await tx.consentHistory.createMany({ data: invalidated.map((channel) => ({
          organizationId, leadId: id, channel, changedById: actorUserId, allowed: false, source: 'CONTACT_CHANGED', createdAt,
        })) });
        await tx.activity.create({ data: { organizationId, leadId: id, userId: actorUserId, type: ActivityType.SYSTEM,
          title: 'Consent invalidated after contact change', description: invalidated.join(', '), metadata: { channels: invalidated },
        } });
      }

      return tx.lead.update({
        where: { id, organizationId },
        data: {
          ...input,
          ...(normalizedPhone ? { phone: normalizedPhone } : {}),
          ...(normalizedEmail !== undefined ? { email: normalizedEmail } : {}),
          ...Object.fromEntries(invalidated.map((channel) => [consentFields[channel], false])),
        },
        include: { owner: { select: { id: true, name: true, email: true, role: true } } },
      });
    });
  },

  async deleteLead(organizationId: string, id: string) {
    const existing = await prisma.lead.findFirst({ where: { id, organizationId } });
    if (!existing) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    await prisma.lead.delete({ where: { id } });
  },

  async assignLead(organizationId: string, id: string, actorUserId: string, ownerId: string) {
    return prisma.$transaction(async (tx) => {
      const lead = await lockLead(tx, organizationId, id);
      const newOwner = await tx.user.findFirst({ where: { id: ownerId, organizationId, isActive: true },
        select: { name: true } });
      if (!newOwner) throw new AppError('Target owner not found in this organization', 400, 'INVALID_OWNER');
      const include = { owner: { select: { id: true, name: true, email: true, role: true } } } as const;
      if (lead.ownerId === ownerId) return tx.lead.findUniqueOrThrow({ where: { id, organizationId }, include });
      const previous = lead.ownerId ? await tx.user.findUnique({ where: { id: lead.ownerId }, select: { name: true } }) : null;
      const updated = await tx.lead.update({
        where: { id, organizationId },
        data: { ownerId },
        include,
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: id,
          userId: actorUserId,
          type: ActivityType.SYSTEM,
          title: 'Lead assigned',
          description: `Lead reassigned from ${previous?.name ?? 'Unassigned'} to ${newOwner.name}`,
          metadata: { previousOwnerId: lead.ownerId, ownerId },
        },
      });

      return updated;
    });
  },

  async getConsentSettings(organizationId: string, id: string) {
    const { lead, history } = await prisma.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { id, organizationId },
        select: { consentWhatsApp: true, consentSms: true, consentEmail: true, consentCall: true } });
      if (!lead) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
      const history = await tx.consentHistory.findMany({ where: { organizationId, leadId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, channel: true, allowed: true, source: true, createdAt: true, changedById: true },
      });
      return { lead, history };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const actorIds = [...new Set(history.flatMap(({ changedById }) => changedById ? [changedById] : []))];
    const actors = actorIds.length ? await prisma.user.findMany({
      where: { organizationId, id: { in: actorIds } }, select: { id: true, name: true },
    }) : [];
    const actorNames = new Map(actors.map(({ id, name }) => [id, name]));
    const latest = new Map<string, (typeof history)[number]>();
    for (const event of history) if (!latest.has(event.channel)) latest.set(event.channel, event);
    const current = (channel: ConsentChannel) => {
      const event = latest.get(channel);
      return { allowed: Boolean(lead[consentFields[channel]] && event?.allowed), updatedAt: event?.createdAt ?? null, source: event?.source ?? null };
    };
    return {
      WHATSAPP: current('WHATSAPP'), SMS: current('SMS'), EMAIL: current('EMAIL'), CALL: current('CALL'),
      history: history.map(({ changedById, ...event }) => ({
        ...event, actorName: changedById ? actorNames.get(changedById) ?? null : null,
      })),
    };
  },

  async updateConsent(organizationId: string, id: string, actorUserId: string, { source, expectedContact, ...input }: LeadConsentUpdate) {
    return prisma.$transaction(async (tx) => {
      const lead = await lockLead(tx, organizationId, id);
      const rows = await tx.consentHistory.findMany({ where: { organizationId, leadId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
      const latest = new Map<string, boolean>();
      for (const event of rows) if (!latest.has(event.channel)) latest.set(event.channel, event.allowed);
      const data: Record<string, boolean> = {};
      const changes: Array<{ channel: CommunicationChannel; allowed: boolean }> = [];
      for (const channel of Object.keys(input) as ConsentChannel[]) {
        const allowed = input[channel];
        if (allowed === undefined) continue;
        if (expectedContact !== undefined) {
          const contact = channel === 'EMAIL' ? lead.email?.trim().toLowerCase() ?? null : lead.phone;
          const expected = channel === 'EMAIL' ? expectedContact?.toLowerCase() ?? null : expectedContact;
          if (contact !== expected) throw new AppError('The contact details changed. Reload the lead before recording consent.', 409, 'CONSENT_CONTACT_CHANGED');
          if (allowed && !contact) throw new AppError('Add contact details to the lead before granting consent.', 400, 'CONSENT_CONTACT_REQUIRED');
        }
        data[consentFields[channel]] = allowed;
        if (latest.get(channel) !== allowed || lead[consentFields[channel]] !== allowed) {
          changes.push({ channel, allowed });
        }
      }
      if (Object.keys(data).length) await tx.lead.update({ where: { id, organizationId }, data });
      if (changes.length) {
        const createdAt = await nextConsentTimestamp(tx, organizationId, id);
        await tx.consentHistory.createMany({ data: changes.map((change) => ({
          ...change, organizationId, leadId: id, changedById: actorUserId, source, createdAt,
        })) });
        await tx.activity.create({ data: { organizationId, leadId: id, userId: actorUserId, type: ActivityType.SYSTEM,
          title: 'Communication consent updated', description: changes.map(({ channel, allowed }) => `${channel}: ${allowed ? 'allowed' : 'withdrawn'}`).join(', '),
          metadata: { channels: changes, ...(source ? { source } : {}) },
        } });
      }
      return tx.lead.findFirstOrThrow({ where: { id, organizationId }, include: {
        owner: { select: { id: true, name: true, email: true, role: true } },
      } });
    });
  },

  async updateStage(
    organizationId: string,
    id: string,
    actorUserId: string,
    input: { stage: LeadStage; reason?: string; lostReason?: string }
  ) {
    const lead = await prisma.lead.findFirst({ where: { id, organizationId } });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    if (input.stage === LeadStage.LOST && !input.lostReason && !input.reason) {
      throw new AppError('lostReason is required when marking a lead as LOST', 400, 'LOST_REASON_REQUIRED');
    }

    const lostReasonText =
      input.stage === LeadStage.LOST ? input.lostReason ?? input.reason : null;

    return prisma.$transaction(async (tx) => {
      const updatedStage = await tx.lead.updateMany({
        where: { id, organizationId, stage: lead.stage },
        data: {
          stage: input.stage,
          lostReason: lostReasonText,
        },
      });
      if (!updatedStage.count) throw new AppError('The lead stage changed. Refresh and try again.', 409, 'LEAD_STAGE_CHANGED');

      await tx.stageHistory.create({
        data: {
          organizationId,
          leadId: id,
          fromStage: lead.stage,
          toStage: input.stage,
          changedById: actorUserId,
          reason: lostReasonText ?? input.reason ?? `Stage changed to ${input.stage}`,
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: id,
          userId: actorUserId,
          type: ActivityType.STAGE_CHANGE,
          title: `Stage changed to ${input.stage}`,
          description: lostReasonText ?? input.reason ?? `Moved from ${lead.stage} to ${input.stage}`,
        },
      });

      return tx.lead.findUniqueOrThrow({
        where: { id, organizationId },
        include: { owner: { select: { id: true, name: true, email: true, role: true } } },
      });
    });
  },

  async addNote(
    organizationId: string,
    id: string,
    actorUserId: string,
    input: { title: string; description: string; meetingAt?: string }
  ) {
    const lead = await prisma.lead.findFirst({ where: { id, organizationId } });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    return prisma.activity.create({
      data: {
        organizationId,
        leadId: id,
        userId: actorUserId,
        type: ActivityType.NOTE,
        title: input.title,
        description: input.description,
        ...(input.meetingAt ? { metadata: { activityKind: 'MEETING', meetingAt: input.meetingAt } } : {}),
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    });
  },

  async resolveDuplicate(organizationId: string, id: string, actorUserId: string,
    decision: { decision: 'KEEP_SEPARATE' } | { decision: 'LINK_EXISTING'; relatedLeadId: string }) {
    return prisma.$transaction(async (tx) => {
      const lead = await lockLead(tx, organizationId, id);
      if (!lead.isDuplicateFlagged) return lead;
      const relatedLeadId = decision.decision === 'LINK_EXISTING' ? decision.relatedLeadId : undefined;
      if (relatedLeadId) {
        const candidates = await leadRepository.findDuplicates(organizationId, lead.phone, lead.email, id, tx);
        if (!candidates.some((candidate) => candidate.id === relatedLeadId)) {
          throw new AppError('Select a lead in this workspace with matching contact details.', 400, 'INVALID_DUPLICATE_MATCH');
        }
        await tx.activity.create({ data: { organizationId, leadId: relatedLeadId, userId: actorUserId, type: ActivityType.SYSTEM,
          title: 'Related enquiry reviewed', metadata: { relatedLeadId: id } } });
      }
      await tx.activity.create({ data: { organizationId, leadId: id, userId: actorUserId, type: ActivityType.SYSTEM,
        title: relatedLeadId ? 'Duplicate review linked a related lead' : 'Duplicate review kept records separate',
        metadata: { decision: decision.decision, ...(relatedLeadId ? { relatedLeadId } : {}) } } });
      return tx.lead.update({ where: { id, organizationId }, data: { isDuplicateFlagged: false } });
    });
  },

  async getActivities(organizationId: string, id: string, agentId?: string) {
    const lead = await prisma.lead.findFirst({ where: { id, organizationId } });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    const activities = await prisma.activity.findMany({
      where: { organizationId, leadId: id },
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    });
    if (!agentId) return filterHiddenGmailActivities(organizationId, activities);
    const where = { organizationId, leadId: id, assignedToId: agentId };
    const [tasks, visits, visible] = await Promise.all([
      prisma.task.findMany({ where, select: { id: true } }),
      prisma.siteVisit.findMany({ where, select: { id: true } }),
      filterHiddenGmailActivities(organizationId, activities),
    ]);
    const taskIds = new Set(tasks.map((task) => task.id));
    const visitIds = new Set(visits.map((visit) => visit.id));
    return visible.filter((activity) => canViewWorkActivity(activity, agentId, taskIds, visitIds));
  },

  async getTimeline(organizationId: string, id: string, agentId?: string) {
    const lead = await prisma.lead.findFirst({ where: { id, organizationId } });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    const workWhere = { organizationId, leadId: id, ...(agentId ? { assignedToId: agentId } : {}) };
    const [activities, communications, calls, tasks, siteVisits, stageHistory] = await Promise.all([
      prisma.activity.findMany({
        where: { organizationId, leadId: id },
        include: { user: { select: { id: true, name: true } } },
      }),
      prisma.communication.findMany({
        where: { organizationId, leadId: id, ...visibleCommunication },
        include: { user: { select: { id: true, name: true } } },
      }),
      prisma.call.findMany({
        where: { organizationId, leadId: id },
        include: {
          user: { select: { id: true, name: true } },
          recording: { select: { id: true, status: true, durationSeconds: true, consentObtained: true } },
        },
      }),
      prisma.task.findMany({
        where: workWhere,
        include: { assignedTo: { select: { id: true, name: true } } },
      }),
      prisma.siteVisit.findMany({
        where: workWhere,
        include: {
          property: { select: { id: true, projectName: true, title: true } },
          assignedTo: { select: { id: true, name: true } },
        },
      }),
      prisma.stageHistory.findMany({
        where: { organizationId, leadId: id },
        include: { changedBy: { select: { id: true, name: true } } },
      }),
    ]);

    const providerMessages = new Set(communications.map((item) => `${item.channel}:${item.providerMessageId}`));
    const providerCalls = new Set(calls.map((item) => item.providerCallId));
    const taskIds = new Set(tasks.map((task) => task.id));
    const visitIds = new Set(siteVisits.map((visit) => visit.id));
    const visibleActivities = (await filterHiddenGmailActivities(organizationId, activities)).filter((activity) => {
      if (!canViewWorkActivity(activity, agentId, taskIds, visitIds)) return false;
      const details = activityMetadata(activity.metadata);
      if (typeof details.providerMessageId === 'string' && providerMessages.has(`${activity.type}:${details.providerMessageId}`)) return false;
      if (activity.type === ActivityType.CALL && typeof details.providerCallId === 'string' && providerCalls.has(details.providerCallId)) return false;
      return true;
    });
    const timeline = [
      ...visibleActivities.map((a) => {
        const details = activityMetadata(a.metadata);
        const meetingAt = details.activityKind === 'MEETING' && typeof details.meetingAt === 'string' ? Date.parse(details.meetingAt) : NaN;
        return { kind: 'ACTIVITY' as const, timestamp: Number.isFinite(meetingAt) ? new Date(meetingAt) : a.createdAt, data: a };
      }),
      ...communications.map((c) => ({
        kind: 'COMMUNICATION' as const,
        timestamp: c.sentAt ?? c.createdAt,
        data: c,
      })),
      ...calls.map((c) => ({ kind: 'CALL' as const, timestamp: c.startedAt ?? c.createdAt, data: c })),
      ...tasks.map((t) => ({ kind: 'TASK' as const, timestamp: t.createdAt, data: t })),
      ...siteVisits.map((s) => ({ kind: 'SITE_VISIT' as const, timestamp: s.scheduledAt, data: s })),
      ...stageHistory.map((sh) => ({ kind: 'STAGE_HISTORY' as const, timestamp: sh.createdAt, data: sh })),
    ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()
      || a.kind.localeCompare(b.kind)
      || a.data.id.localeCompare(b.data.id));

    return timeline;
  },
};
