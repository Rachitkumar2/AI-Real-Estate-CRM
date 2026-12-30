import { ActivityType, Priority, Prisma, SiteVisitStatus } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';

const openStatuses: SiteVisitStatus[] = [SiteVisitStatus.SCHEDULED, SiteVisitStatus.RESCHEDULED];
const visitScope = (organizationId: string, agentId?: string) => ({
  organizationId, ...(agentId ? { assignedToId: agentId } : {}),
});
const includes = {
  lead: { select: { id: true, fullName: true, phone: true } },
  property: { select: { id: true, projectName: true, title: true, location: true } },
  assignedTo: { select: { id: true, name: true, email: true } },
  reminders: { orderBy: { scheduledAt: 'desc' }, select: { id: true, channel: true, status: true, sendAt: true,
    sentAt: true, failedAt: true, deliveredAt: true, failureReason: true } },
} satisfies Prisma.SiteVisitInclude;
const visitNotFound = () => new AppError('Site visit not found', 404, 'SITE_VISIT_NOT_FOUND');
const handleConcurrentChange = (error: unknown): never => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
    throw new AppError('This visit changed. Refresh its details and try again.', 409, 'SITE_VISIT_CHANGED');
  }
  throw error;
};

export const siteVisitService = {
  async scheduleSiteVisit(organizationId: string, actorUserId: string, input: any) {
    const assigneeId = input.assignedToId ?? actorUserId;

    const [lead, property, assignee] = await Promise.all([
      prisma.lead.findFirst({ where: { id: input.leadId, organizationId } }),
      prisma.property.findFirst({ where: { id: input.propertyId, organizationId } }),
      prisma.user.findFirst({ where: { id: assigneeId, organizationId, isActive: true } }),
    ]);

    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }
    if (!property) {
      throw new AppError('Property not found', 404, 'PROPERTY_NOT_FOUND');
    }
    if (!assignee) {
      throw new AppError('Assigned agent not found in this organization', 400, 'INVALID_ASSIGNEE');
    }

    return prisma.$transaction(async (tx) => {
      const visit = await tx.siteVisit.create({
        data: {
          organizationId,
          leadId: input.leadId,
          propertyId: input.propertyId,
          assignedToId: assigneeId,
          scheduledAt: input.scheduledAt,
          customerFeedback: input.customerFeedback,
          status: SiteVisitStatus.SCHEDULED,
        },
        include: includes,
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: input.leadId,
          userId: actorUserId,
          type: ActivityType.SITE_VISIT,
          title: 'Site visit scheduled',
          description: `Site visit scheduled at ${property.projectName} for ${visit.scheduledAt.toISOString()}`,
          metadata: { siteVisitId: visit.id },
        },
      });

      let followUpTask = null;
      if (input.createFollowUpTask !== false) {
        const followUpDue = new Date(visit.scheduledAt.getTime() + 24 * 60 * 60 * 1000);
        followUpTask = await tx.task.create({
          data: {
            organizationId,
            leadId: input.leadId,
            assignedToId: assigneeId,
            title: `Follow up after site visit at ${property.projectName}`,
            description: `Collect feedback from ${lead.fullName} after scheduled visit.`,
            dueAt: followUpDue,
            priority: Priority.HIGH,
          },
        });
      }

      return { visit, followUpTask };
    });
  },

  async listSiteVisits(organizationId: string, query: any, agentId?: string) {
    if (query.from && query.before && query.from >= query.before) {
      throw new AppError('The end date must follow the start date', 400, 'INVALID_VISIT_DATE_RANGE');
    }
    if ((query.todayFrom || query.todayBefore)
      && (!query.todayFrom || !query.todayBefore || query.todayFrom >= query.todayBefore)) {
      throw new AppError('Both ordered day boundaries are required for summary counts', 400, 'INVALID_VISIT_SUMMARY_RANGE');
    }
    const now = new Date();
    const scope = visitScope(organizationId, agentId);
    const openUpcoming: Prisma.SiteVisitWhereInput = {
      status: { in: openStatuses },
      scheduledAt: { gte: now },
    };
    const where: Prisma.SiteVisitWhereInput = {
      ...scope,
      ...(query.leadId ? { leadId: query.leadId } : {}),
      ...(query.propertyId ? { propertyId: query.propertyId } : {}),
      ...(query.status ? { status: query.status } : {}),
      AND: [
        ...(query.assignedToId ? [{ assignedToId: query.assignedToId }] : []),
        ...(query.upcoming ? [openUpcoming] : []),
      ],
      ...(query.from || query.before ? { scheduledAt: {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.before ? { lt: query.before } : {}),
      } } : {}),
      ...(query.search ? { OR: [
        { lead: { fullName: { contains: query.search, mode: 'insensitive' } } },
        { property: { title: { contains: query.search, mode: 'insensitive' } } },
        { property: { projectName: { contains: query.search, mode: 'insensitive' } } },
        { customerFeedback: { contains: query.search, mode: 'insensitive' } },
      ] } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const summary = query.todayFrom && query.todayBefore ? Promise.all([
      prisma.siteVisit.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
      prisma.siteVisit.count({ where: { ...scope, ...openUpcoming } }),
      prisma.siteVisit.count({ where: { ...scope, scheduledAt: { gte: query.todayFrom, lt: query.todayBefore } } }),
    ]).then(([groups, upcoming, today]) => {
      const count = (status: SiteVisitStatus) => groups.find((group) => group.status === status)?._count._all ?? 0;
      return {
        total: groups.reduce((sum, group) => sum + group._count._all, 0),
        scheduled: count('SCHEDULED') + count('RESCHEDULED'),
        completed: count('COMPLETED'), cancelled: count('CANCELLED'), upcoming, today,
      };
    }) : undefined;
    const [items, total, counts] = await Promise.all([
      prisma.siteVisit.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: [{ scheduledAt: query.sortOrder }, { id: 'asc' }],
        include: includes,
      }),
      prisma.siteVisit.count({ where }),
      summary,
    ]);

    return {
      items,
      summary: counts,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  },

  async getSiteVisitById(organizationId: string, id: string, agentId?: string) {
    const visit = await prisma.siteVisit.findFirst({
      where: { id, ...visitScope(organizationId, agentId) },
      include: includes,
    });
    if (!visit) {
      throw visitNotFound();
    }
    if (agentId) return visit;
    const history = await prisma.activity.findMany({
      where: { organizationId, leadId: visit.leadId, type: 'SITE_VISIT', metadata: { path: ['siteVisitId'], equals: id } },
      select: { id: true, title: true, description: true, createdAt: true, user: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { ...visit, history };
  },

  async updateSiteVisit(organizationId: string, id: string, actorUserId: string, input: any, agentId?: string) {
    const where = { id, ...visitScope(organizationId, agentId) };
    const existing = await prisma.siteVisit.findFirst({
      where,
      include: { property: { select: { projectName: true } } },
    });
    if (!existing) {
      throw visitNotFound();
    }

    if (agentId && (input.assignedToId || input.scheduledAt
      || (input.status && input.status !== 'COMPLETED' && input.status !== 'NO_SHOW'))) {
      throw new AppError('Agents can add notes or record a visit outcome', 403, 'FORBIDDEN');
    }
    if (input.status === 'CANCELLED') {
      throw new AppError('Use the cancellation action to cancel a site visit', 400, 'USE_SITE_VISIT_CANCEL');
    }
    if (!openStatuses.includes(existing.status) && (input.status || input.scheduledAt || input.assignedToId)) {
      throw new AppError('Only scheduled or rescheduled visits can change schedule, assignee, or outcome', 409, 'SITE_VISIT_CLOSED');
    }
    if (input.assignedToId) {
      const assignee = await prisma.user.findFirst({
        where: { id: input.assignedToId, organizationId, isActive: true },
      });
      if (!assignee) {
        throw new AppError('Assigned agent not found in this organization', 400, 'INVALID_ASSIGNEE');
      }
    }

    const rescheduled = input.scheduledAt && input.scheduledAt.getTime() !== existing.scheduledAt.getTime();
    const nextStatus = input.status ?? (rescheduled ? SiteVisitStatus.RESCHEDULED : existing.status);

    return prisma.$transaction(async (tx) => {
      const updated = await tx.siteVisit.update({
        where: { ...where, status: existing.status },
        data: {
          ...input,
          status: nextStatus,
        },
        include: includes,
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: existing.leadId,
          userId: actorUserId,
          type: ActivityType.SITE_VISIT,
          title: nextStatus !== existing.status ? `Site visit ${nextStatus.toLowerCase().replace('_', ' ')}` : 'Site visit updated',
          description: `Site visit at ${existing.property.projectName}${
            rescheduled ? ` moved from ${existing.scheduledAt.toISOString()} to ${updated.scheduledAt.toISOString()}` : ''
          }${input.assignedToId ? ` — Assigned to ${updated.assignedTo?.name ?? 'agent'}` : ''}${
            input.customerFeedback ? ` — Feedback: ${input.customerFeedback}` : ''
          }`,
          metadata: { siteVisitId: id },
        },
      });

      return updated;
    }).catch(handleConcurrentChange);
  },

  async cancelSiteVisit(
    organizationId: string,
    id: string,
    actorUserId: string,
    reason?: string
  ) {
    const existing = await prisma.siteVisit.findFirst({
      where: { id, organizationId },
      include: { property: { select: { projectName: true } } },
    });
    if (!existing) {
      throw visitNotFound();
    }
    if (!openStatuses.includes(existing.status)) {
      throw new AppError('Only scheduled or rescheduled visits can be cancelled', 409, 'SITE_VISIT_CLOSED');
    }

    return prisma.$transaction(async (tx) => {
      const cancelled = await tx.siteVisit.update({
        where: { id, organizationId, status: existing.status },
        data: { status: SiteVisitStatus.CANCELLED },
        include: includes,
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: existing.leadId,
          userId: actorUserId,
          type: ActivityType.SITE_VISIT,
          title: 'Site visit cancelled',
          description: `Cancelled site visit at ${existing.property.projectName}${
            reason ? `: ${reason}` : ''
          }`,
          metadata: { siteVisitId: id },
        },
      });

      return cancelled;
    }).catch(handleConcurrentChange);
  },
};
