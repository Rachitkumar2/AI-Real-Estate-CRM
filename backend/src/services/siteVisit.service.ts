import { ActivityType, Priority, Prisma, SiteVisitStatus } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';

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
          status: SiteVisitStatus.SCHEDULED,
        },
        include: {
          lead: { select: { id: true, fullName: true, phone: true } },
          property: { select: { id: true, projectName: true, title: true, location: true } },
          assignedTo: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: input.leadId,
          userId: actorUserId,
          type: ActivityType.SITE_VISIT,
          title: 'Site visit scheduled',
          description: `Site visit scheduled at ${property.projectName} for ${visit.scheduledAt.toISOString()}`,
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

  async listSiteVisits(organizationId: string, query: any) {
    const now = new Date();
    const where: Prisma.SiteVisitWhereInput = {
      organizationId,
      ...(query.leadId ? { leadId: query.leadId } : {}),
      ...(query.propertyId ? { propertyId: query.propertyId } : {}),
      ...(query.assignedToId ? { assignedToId: query.assignedToId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.upcoming
        ? {
            scheduledAt: { gte: now },
            status: { in: [SiteVisitStatus.SCHEDULED, SiteVisitStatus.RESCHEDULED] },
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      prisma.siteVisit.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: { scheduledAt: query.sortOrder },
        include: {
          lead: { select: { id: true, fullName: true, phone: true } },
          property: { select: { id: true, projectName: true, title: true, location: true } },
          assignedTo: { select: { id: true, name: true, email: true } },
        },
      }),
      prisma.siteVisit.count({ where }),
    ]);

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

  async getSiteVisitById(organizationId: string, id: string) {
    const visit = await prisma.siteVisit.findFirst({
      where: { id, organizationId },
      include: {
        lead: { select: { id: true, fullName: true, phone: true } },
        property: { select: { id: true, projectName: true, title: true, location: true } },
        assignedTo: { select: { id: true, name: true, email: true } },
      },
    });
    if (!visit) {
      throw new AppError('Site visit not found', 404, 'SITE_VISIT_NOT_FOUND');
    }
    return visit;
  },

  async updateSiteVisit(organizationId: string, id: string, actorUserId: string, input: any) {
    const existing = await prisma.siteVisit.findFirst({
      where: { id, organizationId },
      include: { property: { select: { projectName: true } } },
    });
    if (!existing) {
      throw new AppError('Site visit not found', 404, 'SITE_VISIT_NOT_FOUND');
    }

    if (input.assignedToId) {
      const assignee = await prisma.user.findFirst({
        where: { id: input.assignedToId, organizationId, isActive: true },
      });
      if (!assignee) {
        throw new AppError('Assigned agent not found in this organization', 400, 'INVALID_ASSIGNEE');
      }
    }

    const nextStatus =
      input.status ??
      (input.scheduledAt && existing.status !== SiteVisitStatus.COMPLETED
        ? SiteVisitStatus.RESCHEDULED
        : existing.status);

    return prisma.$transaction(async (tx) => {
      const updated = await tx.siteVisit.update({
        where: { id },
        data: {
          ...input,
          status: nextStatus,
        },
        include: {
          lead: { select: { id: true, fullName: true, phone: true } },
          property: { select: { id: true, projectName: true, title: true, location: true } },
          assignedTo: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId: existing.leadId,
          userId: actorUserId,
          type: ActivityType.SITE_VISIT,
          title: `Site visit ${nextStatus.toLowerCase()}`,
          description: `Site visit at ${existing.property.projectName} updated to ${nextStatus}${
            input.customerFeedback ? ` — Feedback: ${input.customerFeedback}` : ''
          }`,
        },
      });

      return updated;
    });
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
      throw new AppError('Site visit not found', 404, 'SITE_VISIT_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      const cancelled = await tx.siteVisit.update({
        where: { id },
        data: {
          status: SiteVisitStatus.CANCELLED,
          ...(reason ? { customerFeedback: reason } : {}),
        },
        include: {
          lead: { select: { id: true, fullName: true, phone: true } },
          property: { select: { id: true, projectName: true, title: true, location: true } },
          assignedTo: { select: { id: true, name: true, email: true } },
        },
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
        },
      });

      return cancelled;
    });
  },
};
