import {
  CommunicationChannel,
  CommunicationDirection,
  LeadSource,
  LeadStage,
  Prisma,
  PropertyAvailability,
  SiteVisitStatus,
  TaskStatus,
  UserRole,
} from '@prisma/client';
import { prisma } from '../config/prisma';
import { visibleCommunication } from '../services/gmail.visibility';

export interface DashboardFilterInput {
  startDate?: Date;
  endDate?: Date;
  ownerId?: string;
  source?: LeadSource;
  location?: string;
}

export const buildLeadWhere = (
  organizationId: string,
  role: UserRole,
  userId: string,
  filters: DashboardFilterInput
): Prisma.LeadWhereInput => {
  const effectiveOwnerId = role === UserRole.AGENT ? userId : filters.ownerId;

  return {
    organizationId,
    ...(effectiveOwnerId ? { ownerId: effectiveOwnerId } : {}),
    ...(filters.source ? { source: filters.source } : {}),
    ...(filters.location
      ? { location: { contains: filters.location, mode: 'insensitive' } }
      : {}),
    ...(filters.startDate || filters.endDate
      ? {
          createdAt: {
            ...(filters.startDate ? { gte: filters.startDate } : {}),
            ...(filters.endDate ? { lte: filters.endDate } : {}),
          },
        }
      : {}),
  };
};

export const dashboardRepository = {
  async fetchCohortData(
    organizationId: string,
    role: UserRole,
    userId: string,
    filters: DashboardFilterInput
  ) {
    const leadWhere = buildLeadWhere(organizationId, role, userId, filters);
    const effectiveOwnerId = role === UserRole.AGENT ? userId : filters.ownerId;
    const dateRange =
      filters.startDate || filters.endDate
        ? {
            ...(filters.startDate ? { gte: filters.startDate } : {}),
            ...(filters.endDate ? { lte: filters.endDate } : {}),
          }
        : undefined;

    const [
      leads,
      tasks,
      siteVisits,
      availablePropertiesCount,
      propertiesByLocationRaw,
      communications,
      calls,
      orgUsers,
      recentActivities,
      persistedInsights,
    ] = await Promise.all([
      prisma.lead.findMany({
        where: leadWhere,
        select: {
          id: true,
          fullName: true,
          ownerId: true,
          source: true,
          location: true,
          stage: true,
          priority: true,
          leadScore: true,
          createdAt: true,
          firstResponseAt: true,
          lastContactAt: true,
        },
      }),
      prisma.task.findMany({
        where: {
          organizationId,
          ...(effectiveOwnerId ? { assignedToId: effectiveOwnerId } : {}),
          ...(filters.source || filters.location ? { lead: leadWhere } : {}),
        },
        select: {
          id: true,
          leadId: true,
          assignedToId: true,
          title: true,
          status: true,
          priority: true,
          dueAt: true,
          completedAt: true,
          lead: { select: { id: true, fullName: true } },
          assignedTo: { select: { id: true, name: true } },
        },
        orderBy: { dueAt: 'asc' },
      }),
      prisma.siteVisit.findMany({
        where: {
          organizationId,
          ...(effectiveOwnerId ? { assignedToId: effectiveOwnerId } : {}),
          ...(dateRange ? { scheduledAt: dateRange } : {}),
          ...(filters.source || filters.location ? { lead: leadWhere } : {}),
        },
        select: {
          id: true,
          leadId: true,
          propertyId: true,
          assignedToId: true,
          scheduledAt: true,
          status: true,
          lead: { select: { id: true, fullName: true } },
          property: { select: { id: true, projectName: true, title: true } },
        },
        orderBy: { scheduledAt: 'asc' },
      }),
      prisma.property.count({
        where: {
          organizationId,
          availability: PropertyAvailability.AVAILABLE,
          ...(filters.location
            ? { location: { contains: filters.location, mode: 'insensitive' } }
            : {}),
        },
      }),
      prisma.property.groupBy({
        by: ['location'],
        where: {
          organizationId,
          ...(filters.location
            ? { location: { contains: filters.location, mode: 'insensitive' } }
            : {}),
        },
        _count: { id: true },
      }),
      prisma.communication.findMany({
        where: {
          organizationId,
          ...visibleCommunication,
          // Outbound-only Gmail policy: never include inbound email in analytics
          NOT: {
            AND: [
              { channel: CommunicationChannel.EMAIL },
              { direction: CommunicationDirection.INBOUND },
            ],
          },
          ...(dateRange ? { createdAt: dateRange } : {}),
          ...(effectiveOwnerId || filters.source || filters.location
            ? { lead: leadWhere }
            : {}),
        },
        select: {
          id: true,
          leadId: true,
          channel: true,
          direction: true,
          sentAt: true,
          createdAt: true,
        },
      }),
      prisma.call.findMany({
        where: {
          organizationId,
          ...(dateRange ? { createdAt: dateRange } : {}),
          ...(effectiveOwnerId || filters.source || filters.location
            ? { lead: leadWhere }
            : {}),
        },
        select: {
          id: true,
          leadId: true,
          direction: true,
          status: true,
          startedAt: true,
          createdAt: true,
        },
      }),
      prisma.user.findMany({
        where: {
          organizationId,
          isActive: true,
          ...(role === UserRole.AGENT ? { id: userId } : {}),
        },
        select: { id: true, name: true, role: true },
        orderBy: { name: 'asc' },
      }),
      prisma.activity.findMany({
        where: {
          organizationId,
          ...(effectiveOwnerId || filters.source || filters.location
            ? { lead: leadWhere }
            : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          type: true,
          title: true,
          description: true,
          createdAt: true,
          lead: { select: { id: true, fullName: true } },
          user: { select: { id: true, name: true } },
        },
      }),
      prisma.aIInsight.findMany({
        where: {
          organizationId,
          ...(effectiveOwnerId || filters.source || filters.location
            ? { lead: leadWhere }
            : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          type: true,
          reviewStatus: true,
          output: true,
          createdAt: true,
          lead: { select: { id: true, fullName: true, stage: true, priority: true } },
        },
      }),
    ]);

    return {
      leads,
      tasks,
      siteVisits,
      availablePropertiesCount,
      propertiesByLocationRaw,
      communications,
      calls,
      orgUsers,
      recentActivities,
      persistedInsights,
      terminalStages: [LeadStage.BOOKED, LeadStage.LOST, LeadStage.NOT_INTERESTED] as LeadStage[],
      openTaskStatus: TaskStatus.PENDING,
      completedTaskStatus: TaskStatus.COMPLETED,
      completedVisitStatus: SiteVisitStatus.COMPLETED,
      upcomingVisitStatuses: [SiteVisitStatus.SCHEDULED, SiteVisitStatus.RESCHEDULED] as SiteVisitStatus[],
    };
  },
};
