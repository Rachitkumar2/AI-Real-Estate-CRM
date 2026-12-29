import { ActivityType, LeadStage, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { leadRepository } from '../repositories/lead.repository';
import { AppError } from '../utils/AppError';
import { normalizePhone } from '../utils/phone';
import { filterHiddenGmailActivities, visibleCommunication } from './gmail.visibility';

export const leadService = {
  async createLead(organizationId: string, actorUserId: string, input: any, transaction?: Prisma.TransactionClient) {
    const db = transaction ?? prisma;
    const normalizedPhone = normalizePhone(input.phone);
    const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;

    if (input.ownerId) {
      const owner = await db.user.findFirst({
        where: { id: input.ownerId, organizationId },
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

  async updateLead(organizationId: string, id: string, input: any) {
    const existing = await prisma.lead.findFirst({ where: { id, organizationId } });
    if (!existing) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    const normalizedPhone = input.phone ? normalizePhone(input.phone) : undefined;
    const normalizedEmail =
      input.email !== undefined ? (input.email ? input.email.trim().toLowerCase() : null) : undefined;

    if (normalizedPhone || normalizedEmail) {
      const duplicates = await leadRepository.findDuplicates(
        organizationId,
        normalizedPhone ?? existing.phone,
        normalizedEmail !== undefined ? normalizedEmail : existing.email,
        id
      );
      if (duplicates.length > 0 && input.isDuplicateFlagged === undefined) {
        throw new AppError(
          'Another lead in this organization already uses this phone or email',
          409,
          'DUPLICATE_LEAD',
          { duplicates }
        );
      }
    }

    return prisma.lead.update({
      where: { id, organizationId },
      data: {
        ...input,
        ...(normalizedPhone ? { phone: normalizedPhone } : {}),
        ...(normalizedEmail !== undefined ? { email: normalizedEmail } : {}),
      },
      include: {
        owner: { select: { id: true, name: true, email: true, role: true } },
      },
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
    const [lead, newOwner] = await Promise.all([
      prisma.lead.findFirst({ where: { id, organizationId } }),
      prisma.user.findFirst({ where: { id: ownerId, organizationId, isActive: true } }),
    ]);

    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }
    if (!newOwner) {
      throw new AppError('Target owner not found in this organization', 400, 'INVALID_OWNER');
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.lead.update({
        where: { id },
        data: { ownerId },
        include: {
          owner: { select: { id: true, name: true, email: true, role: true } },
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: id,
          userId: actorUserId,
          type: ActivityType.SYSTEM,
          title: 'Lead assigned',
          description: `Lead assigned to ${newOwner.name}`,
        },
      });

      return updated;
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
      const updated = await tx.lead.update({
        where: { id },
        data: {
          stage: input.stage,
          lostReason: lostReasonText,
        },
      });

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

      return updated;
    });
  },

  async addNote(
    organizationId: string,
    id: string,
    actorUserId: string,
    input: { title: string; description: string }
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
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    });
  },

  async getActivities(organizationId: string, id: string) {
    const lead = await prisma.lead.findFirst({ where: { id, organizationId } });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    return prisma.activity.findMany({
      where: { organizationId, leadId: id },
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    });
  },

  async getTimeline(organizationId: string, id: string) {
    const lead = await prisma.lead.findFirst({ where: { id, organizationId } });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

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
        where: { organizationId, leadId: id },
        include: { assignedTo: { select: { id: true, name: true } } },
      }),
      prisma.siteVisit.findMany({
        where: { organizationId, leadId: id },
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

    const visibleActivities = await filterHiddenGmailActivities(organizationId, activities);
    const timeline = [
      ...visibleActivities.map((a) => ({ kind: 'ACTIVITY' as const, timestamp: a.createdAt, data: a })),
      ...communications.map((c) => ({
        kind: 'COMMUNICATION' as const,
        timestamp: c.sentAt ?? c.createdAt,
        data: c,
      })),
      ...calls.map((c) => ({ kind: 'CALL' as const, timestamp: c.startedAt ?? c.createdAt, data: c })),
      ...tasks.map((t) => ({ kind: 'TASK' as const, timestamp: t.createdAt, data: t })),
      ...siteVisits.map((s) => ({ kind: 'SITE_VISIT' as const, timestamp: s.scheduledAt, data: s })),
      ...stageHistory.map((sh) => ({ kind: 'STAGE_HISTORY' as const, timestamp: sh.createdAt, data: sh })),
    ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    return timeline;
  },
};
