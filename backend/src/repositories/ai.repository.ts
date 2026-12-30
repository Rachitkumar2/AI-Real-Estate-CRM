import { AIInsightType, AIReviewStatus, CommunicationChannel, Prisma, PropertyAvailability } from '@prisma/client';
import { prisma } from '../config/prisma';
import { visibleCommunication } from '../services/gmail.visibility';

export const aiRepository = {
  async getLeadContext(organizationId: string, leadId: string, channel?: CommunicationChannel) {
    const lead = await prisma.lead.findFirst({
      where: { id: leadId, organizationId },
      include: {
        owner: { select: { id: true, name: true, role: true } },
        properties: {
          include: {
            property: {
              select: {
                id: true,
                projectName: true,
                title: true,
                location: true,
                propertyType: true,
                price: true,
                currency: true,
                bedrooms: true,
                sizeSqFt: true,
                availability: true,
              },
            },
          },
        },
      },
    });

    if (!lead) return null;

    const [communications, activities, tasks, siteVisits, calls] = await Promise.all([
      prisma.communication.findMany({
        where: { organizationId, leadId, ...visibleCommunication,
          ...(channel ? { channel } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          channel: true,
          direction: true,
          status: true,
          subject: true,
          body: true,
          sentAt: true,
          createdAt: true,
        },
      }),
      prisma.activity.findMany({
        where: { organizationId, leadId },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          type: true,
          title: true,
          description: true,
          createdAt: true,
        },
      }),
      prisma.task.findMany({
        where: { organizationId, leadId },
        orderBy: { dueAt: 'asc' },
        take: 15,
        select: {
          id: true,
          title: true,
          status: true,
          priority: true,
          dueAt: true,
        },
      }),
      prisma.siteVisit.findMany({
        where: { organizationId, leadId },
        orderBy: { scheduledAt: 'desc' },
        take: 10,
        select: {
          id: true,
          status: true,
          scheduledAt: true,
          customerFeedback: true,
          property: { select: { id: true, projectName: true, title: true } },
        },
      }),
      prisma.call.findMany({
        where: { organizationId, leadId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          direction: true,
          status: true,
          durationSeconds: true,
          outcome: true,
          notes: true,
          createdAt: true,
        },
      }),
    ]);

    return { lead, communications, activities, tasks, siteVisits, calls };
  },

  async getAvailableProperties(organizationId: string) {
    return prisma.property.findMany({
      where: { organizationId, availability: PropertyAvailability.AVAILABLE },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        projectName: true,
        title: true,
        location: true,
        propertyType: true,
        price: true,
        currency: true,
        sizeSqFt: true,
        bedrooms: true,
        availability: true,
        description: true,
      },
    });
  },

  async createInsight(data: {
    organizationId: string;
    leadId: string;
    type: AIInsightType;
    model: string;
    promptVersion?: string;
    inputRefs?: Prisma.InputJsonValue;
    output: Prisma.InputJsonValue;
    reviewStatus?: AIReviewStatus;
  }) {
    return prisma.aIInsight.create({
      data: {
        organizationId: data.organizationId,
        leadId: data.leadId,
        type: data.type,
        model: data.model,
        promptVersion: data.promptVersion ?? 'v1',
        inputRefs: data.inputRefs ?? Prisma.JsonNull,
        output: data.output,
        reviewStatus: data.reviewStatus ?? AIReviewStatus.PENDING_REVIEW,
      },
      include: {
        lead: { select: { id: true, fullName: true, stage: true, phone: true } },
      },
    });
  },

  async listInsights(
    organizationId: string,
    filters: {
      leadId?: string;
      type?: AIInsightType;
      reviewStatus?: AIReviewStatus;
      limit: number;
    }
  ) {
    return prisma.aIInsight.findMany({
      where: {
        organizationId,
        ...(filters.leadId ? { leadId: filters.leadId } : {}),
        ...(filters.type ? { type: filters.type } : {}),
        ...(filters.reviewStatus ? { reviewStatus: filters.reviewStatus } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: filters.limit,
      include: {
        lead: { select: { id: true, fullName: true, stage: true, phone: true } },
        reviewedBy: { select: { id: true, name: true, role: true } },
      },
    });
  },

  async findInsightById(organizationId: string, id: string) {
    return prisma.aIInsight.findFirst({
      where: { id, organizationId },
      include: {
        lead: { select: { id: true, fullName: true, ownerId: true } },
      },
    });
  },
};
