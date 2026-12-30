import {
  CallStatus,
  CommunicationChannel,
  CommunicationDirection,
  CommunicationStatus,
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

const confirmedMessage = {
  direction: CommunicationDirection.OUTBOUND,
  providerMessageId: { not: null },
  status: { in: [CommunicationStatus.SENT, CommunicationStatus.DELIVERED, CommunicationStatus.READ] },
} satisfies Prisma.CommunicationWhereInput;
const connectedCall = {
  direction: CommunicationDirection.OUTBOUND,
  providerCallId: { not: null },
  status: { in: [CallStatus.ANSWERED, CallStatus.COMPLETED] },
} satisfies Prisma.CallWhereInput;

export interface DashboardFilterInput {
  startDate?: Date;
  endDate?: Date;
  ownerId?: string;
  source?: LeadSource;
  location?: string;
  propertyId?: string;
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
    ...(filters.propertyId ? { OR: [
      { properties: { some: { propertyId: filters.propertyId } } },
      { siteVisits: { some: { propertyId: filters.propertyId } } },
    ] } : {}),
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
      properties,
      leadFilterOptions,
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
          // The date filter selects the lead cohort. Its first response may come later.
          communications: {
            where: {
              organizationId,
              ...visibleCommunication,
              ...confirmedMessage,
              channel: { in: [CommunicationChannel.WHATSAPP, CommunicationChannel.SMS, CommunicationChannel.EMAIL] },
            },
            select: { sentAt: true, createdAt: true },
          },
          calls: {
            where: {
              organizationId,
              ...connectedCall,
            },
            select: { startedAt: true, createdAt: true },
          },
        },
      }),
      prisma.task.findMany({
        where: {
          organizationId,
          ...(effectiveOwnerId ? { assignedToId: effectiveOwnerId } : {}),
          ...(dateRange ? { dueAt: dateRange } : {}),
          ...(filters.source || filters.location || filters.propertyId ? { lead: leadWhere } : {}),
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
          ...(filters.propertyId ? { propertyId: filters.propertyId } : {}),
          ...(dateRange ? { scheduledAt: dateRange } : {}),
          ...(filters.source || filters.location || filters.propertyId ? { lead: leadWhere } : {}),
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
          ...(filters.propertyId ? { id: filters.propertyId } : {}),
        },
      }),
      prisma.property.groupBy({
        by: ['location'],
        where: {
          organizationId,
          ...(filters.location
            ? { location: { contains: filters.location, mode: 'insensitive' } }
            : {}),
          ...(filters.propertyId ? { id: filters.propertyId } : {}),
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
          AND: [
            { OR: [confirmedMessage, { direction: CommunicationDirection.INBOUND,
              status: { in: [CommunicationStatus.RECEIVED, CommunicationStatus.READ] } }] },
            ...(dateRange ? [{ OR: [{ sentAt: dateRange }, { sentAt: null, createdAt: dateRange }] }] : []),
          ],
          ...(effectiveOwnerId || filters.source || filters.location || filters.propertyId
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
          AND: [
            { OR: [connectedCall, { direction: CommunicationDirection.INBOUND, providerCallId: { not: null } }] },
            ...(dateRange ? [{ OR: [{ startedAt: dateRange }, { startedAt: null, createdAt: dateRange }] }] : []),
          ],
          ...(effectiveOwnerId || filters.source || filters.location || filters.propertyId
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
          ...(dateRange ? { createdAt: dateRange } : {}),
          ...(effectiveOwnerId || filters.source || filters.location || filters.propertyId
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
          ...(effectiveOwnerId || filters.source || filters.location || filters.propertyId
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
      prisma.property.findMany({
        where: { organizationId },
        select: { id: true, title: true, projectName: true },
        orderBy: [{ projectName: 'asc' }, { title: 'asc' }],
      }),
      prisma.lead.groupBy({ by: ['source', 'location'], where: buildLeadWhere(organizationId, role, userId, {}) }),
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
      properties,
      leadFilterOptions,
      terminalStages: [LeadStage.BOOKED, LeadStage.LOST, LeadStage.NOT_INTERESTED] as LeadStage[],
      openTaskStatus: TaskStatus.PENDING,
      completedTaskStatus: TaskStatus.COMPLETED,
      completedVisitStatus: SiteVisitStatus.COMPLETED,
      upcomingVisitStatuses: [SiteVisitStatus.SCHEDULED, SiteVisitStatus.RESCHEDULED] as SiteVisitStatus[],
    };
  },
};
