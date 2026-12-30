import {
  CommunicationChannel,
  LeadStage,
  UserRole,
} from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import {
  dashboardRepository,
  DashboardFilterInput,
} from '../repositories/dashboard.repository';

const FUNNEL_STAGE_ORDER: LeadStage[] = [
  LeadStage.NEW,
  LeadStage.CONTACTED,
  LeadStage.QUALIFIED,
  LeadStage.PROPERTY_SHORTLISTED,
  LeadStage.SITE_VISIT_SCHEDULED,
  LeadStage.SITE_VISIT_COMPLETED,
  LeadStage.NEGOTIATION,
  LeadStage.BOOKED,
  LeadStage.ON_HOLD,
  LeadStage.FUTURE_PROSPECT,
  LeadStage.NOT_INTERESTED,
  LeadStage.LOST,
];

const toDayKey = (d: Date): string => d.toISOString().slice(0, 10);

export const dashboardService = {
  async getAnalytics(
    organizationId: string,
    role: UserRole,
    userId: string,
    filters: DashboardFilterInput
  ) {
    if (role === UserRole.AGENT && filters.ownerId && filters.ownerId !== userId) {
      throw new AppError(
        'Agents can only view analytics for their own assigned records',
        403,
        'FORBIDDEN'
      );
    }

    if (role === UserRole.MANAGER && filters.ownerId) {
      const targetUser = await prisma.user.findFirst({
        where: { id: filters.ownerId, organizationId },
        select: { id: true },
      });
      if (!targetUser) {
        throw new AppError('Filter owner not found in this organization', 404, 'USER_NOT_FOUND');
      }
    }
    if (filters.propertyId) {
      const property = await prisma.property.findFirst({ where: { id: filters.propertyId, organizationId }, select: { id: true } });
      if (!property) throw new AppError('Filter property not found in this organization', 404, 'PROPERTY_NOT_FOUND');
    }

    const data = await dashboardRepository.fetchCohortData(
      organizationId,
      role,
      userId,
      filters
    );

    const now = new Date();
    const totalLeads = data.leads.length;
    const newLeads = data.leads.filter((l) => l.stage === LeadStage.NEW).length;
    const qualifiedLeads = data.leads.filter((l) => l.stage === LeadStage.QUALIFIED).length;
    const bookedLeads = data.leads.filter((l) => l.stage === LeadStage.BOOKED).length;
    const lostLeads = data.leads.filter((l) => l.stage === LeadStage.LOST).length;
    const activeLeads = data.leads.filter(
      (l) => !data.terminalStages.includes(l.stage)
    ).length;
    const highPriorityLeads = data.leads.filter((l) => l.priority === 'HIGH').length;

    const pendingTasksList = data.tasks.filter((t) => t.status === data.openTaskStatus);
    const overdueTasksList = pendingTasksList.filter((t) => t.dueAt < now);
    const upcomingTasksList = pendingTasksList.filter((t) => t.dueAt >= now);

    const completedSiteVisits = data.siteVisits.filter(
      (v) => v.status === data.completedVisitStatus
    ).length;
    const upcomingSiteVisitsList = data.siteVisits.filter(
      (v) => data.upcomingVisitStatuses.includes(v.status) && v.scheduledAt >= now
    );

    // Conversion Rate = bookedLeads / eligible cohort (totalLeads in selected cohort)
    const conversionRate =
      totalLeads > 0 ? Number(((bookedLeads / totalLeads) * 100).toFixed(1)) : 0;

    const firstResponseMinutes = new Map<string, number>();
    for (const lead of data.leads) {
      const leadCreatedAt = lead.createdAt.getTime();
      let earliestResponse = Infinity;
      const considerResponse = (date: Date) => {
        const time = date.getTime();
        if (time >= leadCreatedAt && time < earliestResponse) earliestResponse = time;
      };
      // Derive this KPI from provider-confirmed records. The cached lead field can
      // be set before the provider confirms a queued attempt.
      for (const message of lead.communications) considerResponse(message.sentAt ?? message.createdAt);
      for (const call of lead.calls) considerResponse(call.startedAt ?? call.createdAt);
      if (Number.isFinite(earliestResponse)) firstResponseMinutes.set(lead.id, (earliestResponse - leadCreatedAt) / 60000);
    }
    const responseDiffsMinutes = [...firstResponseMinutes.values()];

    const avgFirstResponseMinutes =
      responseDiffsMinutes.length > 0
        ? Number(
            (
              responseDiffsMinutes.reduce((sum, val) => sum + val, 0) /
              responseDiffsMinutes.length
            ).toFixed(1)
          )
        : null;

    // Conversion trend (grouped by createdAt day)
    const trendByDay = new Map<string, { date: string; leadsCreated: number; booked: number }>();
    for (const lead of data.leads) {
      const day = toDayKey(lead.createdAt);
      const entry = trendByDay.get(day) ?? { date: day, leadsCreated: 0, booked: 0 };
      entry.leadsCreated += 1;
      if (lead.stage === LeadStage.BOOKED) entry.booked += 1;
      trendByDay.set(day, entry);
    }
    const conversionTrends = Array.from(trendByDay.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    // Sales Funnel
    const stageCounts = new Map<LeadStage, number>();
    for (const lead of data.leads) {
      stageCounts.set(lead.stage, (stageCounts.get(lead.stage) ?? 0) + 1);
    }
    const funnel = FUNNEL_STAGE_ORDER.map((stage, idx) => {
      const count = stageCounts.get(stage) ?? 0;
      const percentage = totalLeads > 0 ? Number(((count / totalLeads) * 100).toFixed(1)) : 0;
      const prevStageCount = idx > 0 ? stageCounts.get(FUNNEL_STAGE_ORDER[idx - 1]) ?? 0 : 0;
      const dropOffPct =
        idx > 0 && stage !== LeadStage.LOST && prevStageCount > 0
          ? Number((((prevStageCount - count) / prevStageCount) * 100).toFixed(1))
          : null;
      return { stage, count, percentage, dropOffPct };
    });

    // Lead Source Breakdown
    const sourceMap = new Map<string, number>();
    for (const lead of data.leads) {
      sourceMap.set(lead.source, (sourceMap.get(lead.source) ?? 0) + 1);
    }
    const leadsBySource = Array.from(sourceMap.entries())
      .map(([source, count]) => ({
        source,
        count,
        percentage: totalLeads > 0 ? Number(((count / totalLeads) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    // Lead Location Breakdown
    const locationMap = new Map<string, number>();
    for (const lead of data.leads) {
      const loc = lead.location?.trim() || 'Unspecified';
      locationMap.set(loc, (locationMap.get(loc) ?? 0) + 1);
    }
    const leadsByLocation = Array.from(locationMap.entries())
      .map(([location, count]) => ({
        location,
        count,
        percentage: totalLeads > 0 ? Number(((count / totalLeads) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const propertiesByLocation = data.propertiesByLocationRaw
      .map((row) => ({
        location: row.location?.trim() || 'Unspecified',
        count: row._count.id,
      }))
      .sort((a, b) => b.count - a.count);

    // Communication Analytics (WhatsApp, SMS, Outbound Email, Calls)
    const commDayMap = new Map<
      string,
      { date: string; whatsapp: number; sms: number; email: number; calls: number; total: number }
    >();
    const channelCounts = { whatsapp: 0, sms: 0, email: 0, calls: 0 };

    for (const comm of data.communications) {
      const day = toDayKey(comm.sentAt ?? comm.createdAt);
      const bucket = commDayMap.get(day) ?? {
        date: day,
        whatsapp: 0,
        sms: 0,
        email: 0,
        calls: 0,
        total: 0,
      };
      if (comm.channel === CommunicationChannel.WHATSAPP) {
        bucket.whatsapp += 1;
        channelCounts.whatsapp += 1;
      } else if (comm.channel === CommunicationChannel.SMS) {
        bucket.sms += 1;
        channelCounts.sms += 1;
      } else if (comm.channel === CommunicationChannel.EMAIL) {
        bucket.email += 1;
        channelCounts.email += 1;
      }
      bucket.total += 1;
      commDayMap.set(day, bucket);
    }

    for (const call of data.calls) {
      const day = toDayKey(call.startedAt ?? call.createdAt);
      const bucket = commDayMap.get(day) ?? {
        date: day,
        whatsapp: 0,
        sms: 0,
        email: 0,
        calls: 0,
        total: 0,
      };
      bucket.calls += 1;
      channelCounts.calls += 1;
      bucket.total += 1;
      commDayMap.set(day, bucket);
    }

    const communicationTrends = Array.from(commDayMap.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    // Agent Performance
    const agentPerformance = data.orgUsers.map((u) => {
      const assignedLeads = data.leads.filter((l) => l.ownerId === u.id);
      const contacted = assignedLeads.filter((lead) => firstResponseMinutes.has(lead.id)).length;
      const bookings = assignedLeads.filter((l) => l.stage === LeadStage.BOOKED).length;
      const userTasks = data.tasks.filter((t) => t.assignedToId === u.id);
      const tasksCompleted = userTasks.filter(
        (t) => t.status === data.completedTaskStatus
      ).length;
      const overdue = userTasks.filter(
        (t) => t.status === data.openTaskStatus && t.dueAt < now
      ).length;
      const visitsHandled = data.siteVisits.filter((v) => v.assignedToId === u.id).length;
      const completedVisits = data.siteVisits.filter((v) => v.assignedToId === u.id && v.status === data.completedVisitStatus).length;

      return {
        agentId: u.id,
        name: u.name,
        role: u.role,
        leadsAssigned: assignedLeads.length,
        leadsContacted: contacted,
        tasksCompleted,
        overdueTasks: overdue,
        siteVisitsHandled: visitsHandled,
        completedSiteVisits: completedVisits,
        bookingsAchieved: bookings,
        conversionRate:
          assignedLeads.length > 0
            ? Number(((bookings / assignedLeads.length) * 100).toFixed(1))
            : 0,
      };
    });

    // AI-Assisted Insights (persisted AIInsights + neglected active leads; zero Gemini calls)
    const neglectedThreshold = new Date(now.getTime() - 48 * 3600 * 1000);
    const neglectedLeads = data.leads
      .filter(
        (l) =>
          !data.terminalStages.includes(l.stage) &&
          (!l.lastContactAt || l.lastContactAt < neglectedThreshold)
      )
      .sort(
        (a, b) =>
          (a.lastContactAt?.getTime() ?? a.createdAt.getTime()) -
          (b.lastContactAt?.getTime() ?? b.createdAt.getTime())
      )
      .slice(0, 5)
      .map((l) => ({
        leadId: l.id,
        fullName: l.fullName,
        stage: l.stage,
        priority: l.priority,
        lastContactAt: l.lastContactAt,
        reason: l.lastContactAt
          ? 'No contact recorded in the last 48+ hours'
          : 'No outbound/inbound contact recorded since lead creation',
      }));

    return {
      kpis: {
        totalLeads,
        newLeads,
        qualifiedLeads,
        activeLeads,
        bookedLeads,
        lostLeads,
        highPriorityLeads,
        pendingTasks: pendingTasksList.length,
        overdueTasks: overdueTasksList.length,
        completedSiteVisits,
        upcomingSiteVisits: upcomingSiteVisitsList.length,
        availableProperties: data.availablePropertiesCount,
        conversionRate,
        avgFirstResponseMinutes,
        respondedLeadCount: responseDiffsMinutes.length,
      },
      conversion: {
        eligibleCohortCount: totalLeads,
        bookedCount: bookedLeads,
        conversionRate,
        formula: 'Booked leads in selected cohort ÷ Total leads in selected cohort',
        trends: conversionTrends,
      },
      funnel,
      leadsBySource,
      leadsByLocation,
      propertiesByLocation,
      communications: {
        totals: channelCounts,
        trends: communicationTrends,
      },
      agentPerformance,
      followUps: {
        upcomingTasks: upcomingTasksList.slice(0, 6),
        overdueTasks: overdueTasksList.slice(0, 6),
        upcomingSiteVisits: upcomingSiteVisitsList.slice(0, 6),
        recentActivities: data.recentActivities,
      },
      aiInsights: {
        neglectedLeads,
        highPriorityAttentionCount: data.leads.filter(
          (l) => !data.terminalStages.includes(l.stage) && l.priority === 'HIGH'
        ).length,
        recentInsights: data.persistedInsights,
      },
      filterOptions: {
        agents: data.orgUsers,
        sources: Array.from(new Set(data.leadFilterOptions.map((l) => l.source))).sort(),
        locations: Array.from(
          new Set(data.leadFilterOptions.map((l) => l.location).filter((v): v is string => Boolean(v)))
        ).sort(),
        properties: data.properties,
      },
    };
  },
};
