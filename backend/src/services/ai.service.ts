import { AIInsightType, AIReviewStatus, ActivityType, Priority, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { geminiClient } from '../ai/gemini.client';
import {
  BASE_SAFETY_SYSTEM_INSTRUCTION,
  buildNextActionPrompt,
  buildPropertyMatchPrompt,
  buildRequirementExtractionPrompt,
  buildSuggestedReplyPrompt,
  buildSuggestedTaskPrompt,
  buildSummaryPrompt,
} from '../ai/ai.prompts';
import {
  aiPropertyMatchOutputSchema,
  leadScoreOutputSchema,
  nextActionOutputSchema,
  requirementExtractionOutputSchema,
  suggestedReplyOutputSchema,
  suggestedTaskOutputSchema,
  summaryOutputSchema,
} from '../ai/ai.schemas';
import { aiRepository } from '../repositories/ai.repository';
import { propertyService } from './property.service';
import type { SuggestReplyInput } from '../validators/ai.validator';

const sanitizeLeadForPrompt = (ctx: NonNullable<Awaited<ReturnType<typeof aiRepository.getLeadContext>>>) => ({
  lead: {
    id: ctx.lead.id,
    fullName: ctx.lead.fullName,
    source: ctx.lead.source,
    stage: ctx.lead.stage,
    priority: ctx.lead.priority,
    location: ctx.lead.location,
    propertyType: ctx.lead.propertyType,
    minBudget: ctx.lead.minBudget ? Number(ctx.lead.minBudget) : null,
    maxBudget: ctx.lead.maxBudget ? Number(ctx.lead.maxBudget) : null,
    currency: ctx.lead.currency,
    intent: ctx.lead.intent,
    timeframe: ctx.lead.timeframe,
    preferences: ctx.lead.preferences,
    tags: ctx.lead.tags,
    lastContactAt: ctx.lead.lastContactAt,
  },
  communications: ctx.communications,
  activities: ctx.activities,
  tasks: ctx.tasks,
  siteVisits: ctx.siteVisits,
  calls: ctx.calls,
});

const computeHeuristicLeadScore = (
  ctx: NonNullable<Awaited<ReturnType<typeof aiRepository.getLeadContext>>>
) => {
  const signals: Array<{ signal: string; points: number; reason: string }> = [];
  const missingInfoPenalties: Array<{ signal: string; points: number; reason: string }> = [];
  let score = 10; // Base lead capture score

  signals.push({
    signal: 'Lead captured in CRM',
    points: 10,
    reason: `Lead created via ${ctx.lead.source}`,
  });

  // 1. Requirement clarity (up to 25 pts)
  if (ctx.lead.location) {
    signals.push({
      signal: 'Preferred location specified',
      points: 13,
      reason: `Location recorded: ${ctx.lead.location}`,
    });
    score += 13;
  } else {
    missingInfoPenalties.push({
      signal: 'Missing preferred location',
      points: -5,
      reason: 'No preferred area/locality is recorded yet',
    });
    score -= 5;
  }

  if (ctx.lead.propertyType) {
    signals.push({
      signal: 'Property type specified',
      points: 12,
      reason: `Property type recorded: ${ctx.lead.propertyType}`,
    });
    score += 12;
  } else {
    missingInfoPenalties.push({
      signal: 'Missing property type',
      points: -5,
      reason: 'Property type preference is not specified',
    });
    score -= 5;
  }

  // 2. Budget clarity (up to 20 pts)
  if (ctx.lead.minBudget || ctx.lead.maxBudget) {
    signals.push({
      signal: 'Budget range recorded',
      points: 20,
      reason: `Budget ${ctx.lead.currency} ${ctx.lead.minBudget ?? '—'} to ${ctx.lead.maxBudget ?? '—'}`,
    });
    score += 20;
  } else {
    missingInfoPenalties.push({
      signal: 'Missing budget range',
      points: -5,
      reason: 'Budget has not been clarified with the lead',
    });
    score -= 5;
  }

  // 3. Customer engagement & two-way communication (up to 25 pts)
  const inboundCount = ctx.communications.filter((c) => c.direction === 'INBOUND').length;
  const totalComms = ctx.communications.length;
  if (inboundCount > 0) {
    const pts = Math.min(18, 10 + inboundCount * 4);
    signals.push({
      signal: 'Inbound customer replies',
      points: pts,
      reason: `${inboundCount} inbound customer message(s) recorded`,
    });
    score += pts;
  } else if (totalComms > 0) {
    signals.push({
      signal: 'Outbound outreach attempted',
      points: 7,
      reason: `${totalComms} outbound message(s) sent; awaiting reply`,
    });
    score += 7;
  }

  if (ctx.calls.length > 0) {
    signals.push({
      signal: 'Call activity recorded',
      points: 7,
      reason: `${ctx.calls.length} call record(s) logged`,
    });
    score += 7;
  }

  // 4. Urgency & follow-up / site visit progress (up to 20 pts)
  if (ctx.lead.timeframe) {
    signals.push({
      signal: 'Purchase/rental timeframe known',
      points: 8,
      reason: `Timeframe: ${ctx.lead.timeframe}`,
    });
    score += 8;
  }

  if (ctx.siteVisits.length > 0) {
    signals.push({
      signal: 'Site visit activity',
      points: 12,
      reason: `${ctx.siteVisits.length} site visit(s) scheduled or completed`,
    });
    score += 12;
  } else if (ctx.lead.properties.length > 0) {
    signals.push({
      signal: 'Properties shortlisted',
      points: 6,
      reason: `${ctx.lead.properties.length} property option(s) linked`,
    });
    score += 6;
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const band: 'COLD' | 'WARM' | 'HOT' = clamped >= 70 ? 'HOT' : clamped >= 40 ? 'WARM' : 'COLD';

  return leadScoreOutputSchema.parse({
    score: clamped,
    band,
    methodologyNote:
      'Heuristic engagement and readiness score (0–100) computed from CRM signals. Not a predicted conversion probability.',
    signals,
    missingInfoPenalties,
    explanation: `Score ${clamped}/100 (${band}) based on ${signals.length} positive CRM signal(s) and ${missingInfoPenalties.length} missing-information penalty/penalties.`,
  });
};

export const aiService = {
  async summarizeLead(organizationId: string, leadId: string, force = false) {
    const ctx = await aiRepository.getLeadContext(organizationId, leadId);
    if (!ctx) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');

    if (!force) {
      const recent = await prisma.aIInsight.findFirst({
        where: {
          organizationId,
          leadId,
          type: AIInsightType.SUMMARY,
          reviewStatus: AIReviewStatus.PENDING_REVIEW,
          createdAt: { gte: new Date(Date.now() - 15000) },
        },
        include: { lead: { select: { id: true, fullName: true, stage: true, phone: true } } },
      });
      if (recent) return recent;
    }

    const prompt = buildSummaryPrompt(sanitizeLeadForPrompt(ctx));
    const { data, model } = await geminiClient.generateStructuredJson({
      systemInstruction: BASE_SAFETY_SYSTEM_INSTRUCTION,
      prompt,
      schema: summaryOutputSchema,
    });

    const inputRefs = {
      communicationIds: ctx.communications.map((c) => c.id),
      activityIds: ctx.activities.map((a) => a.id),
    };

    return aiRepository.createInsight({
      organizationId,
      leadId,
      type: AIInsightType.SUMMARY,
      model,
      inputRefs,
      output: data as Prisma.InputJsonValue,
    });
  },

  async extractRequirements(organizationId: string, leadId: string) {
    const ctx = await aiRepository.getLeadContext(organizationId, leadId);
    if (!ctx) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');

    const prompt = buildRequirementExtractionPrompt(sanitizeLeadForPrompt(ctx));
    const { data, model } = await geminiClient.generateStructuredJson({
      systemInstruction: BASE_SAFETY_SYSTEM_INSTRUCTION,
      prompt,
      schema: requirementExtractionOutputSchema,
    });

    return aiRepository.createInsight({
      organizationId,
      leadId,
      type: AIInsightType.REQUIREMENT_EXTRACTION,
      model,
      inputRefs: { communicationIds: ctx.communications.map((c) => c.id) },
      output: data as Prisma.InputJsonValue,
    });
  },

  async scoreLead(organizationId: string, leadId: string) {
    const ctx = await aiRepository.getLeadContext(organizationId, leadId);
    if (!ctx) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');

    const output = computeHeuristicLeadScore(ctx);

    const [insight] = await prisma.$transaction([
      prisma.aIInsight.create({
        data: {
          organizationId,
          leadId,
          type: AIInsightType.LEAD_SCORE,
          model: 'deterministic-heuristic-v1',
          inputRefs: {
            communicationCount: ctx.communications.length,
            siteVisitCount: ctx.siteVisits.length,
            callCount: ctx.calls.length,
          },
          output: output as Prisma.InputJsonValue,
          reviewStatus: AIReviewStatus.PENDING_REVIEW,
        },
        include: {
          lead: { select: { id: true, fullName: true, stage: true, phone: true } },
        },
      }),
      prisma.lead.update({
        where: { id: leadId },
        data: { leadScore: output.score },
      }),
    ]);

    return insight;
  },

  async suggestNextAction(organizationId: string, leadId: string) {
    const ctx = await aiRepository.getLeadContext(organizationId, leadId);
    if (!ctx) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');

    const prompt = buildNextActionPrompt(sanitizeLeadForPrompt(ctx));
    const { data, model } = await geminiClient.generateStructuredJson({
      systemInstruction: BASE_SAFETY_SYSTEM_INSTRUCTION,
      prompt,
      schema: nextActionOutputSchema,
    });

    return aiRepository.createInsight({
      organizationId,
      leadId,
      type: AIInsightType.NEXT_ACTION,
      model,
      inputRefs: {
        communicationIds: ctx.communications.slice(0, 5).map((c) => c.id),
        taskIds: ctx.tasks.map((t) => t.id),
      },
      output: data as Prisma.InputJsonValue,
    });
  },

  async suggestReply(
    organizationId: string,
    leadId: string,
    input: SuggestReplyInput
  ) {
    const ctx = await aiRepository.getLeadContext(organizationId, leadId, input.instructions ? input.channel : undefined);
    if (!ctx) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');

    const context = sanitizeLeadForPrompt(ctx);
    const matched = input.instructions ? (await propertyService.matchPropertiesForLead(organizationId, leadId, true)).matches : [];
    const prompt = buildSuggestedReplyPrompt(
      {
        ...(input.instructions ? { lead: context.lead, communications: ctx.communications } : context),
        linkedProperties: ctx.lead.properties.map(({ property, status }) => ({ ...property, status })),
        availableMatches: matched.slice(0, 5).map(({ property: { title, location, propertyType, bedrooms, price, currency } }) =>
          ({ title, location, propertyType, bedrooms, price, currency, availability: 'AVAILABLE' })),
      },
      input.channel,
      input.language,
      input
    );
    const { data, model } = await geminiClient.generateStructuredJson({
      systemInstruction: BASE_SAFETY_SYSTEM_INSTRUCTION,
      prompt,
      schema: suggestedReplyOutputSchema,
    });

    return aiRepository.createInsight({
      organizationId,
      leadId,
      type: AIInsightType.SUGGESTED_REPLY,
      model,
      inputRefs: { channel: input.channel, language: input.language, ...(input.tone ? { tone: input.tone } : {}) },
      output: data as Prisma.InputJsonValue,
    });
  },

  async suggestTask(organizationId: string, leadId: string) {
    const ctx = await aiRepository.getLeadContext(organizationId, leadId);
    if (!ctx) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');

    const prompt = buildSuggestedTaskPrompt(sanitizeLeadForPrompt(ctx), new Date().toISOString());
    const { data, model } = await geminiClient.generateStructuredJson({
      systemInstruction: BASE_SAFETY_SYSTEM_INSTRUCTION,
      prompt,
      schema: suggestedTaskOutputSchema,
    });

    const normalizedOutput = {
      ...data,
      leadId: ctx.lead.id,
    };

    return aiRepository.createInsight({
      organizationId,
      leadId,
      type: AIInsightType.SUGGESTED_TASK,
      model,
      inputRefs: { communicationIds: ctx.communications.slice(0, 10).map((c) => c.id) },
      output: normalizedOutput as Prisma.InputJsonValue,
    });
  },

  async matchPropertiesWithAI(organizationId: string, leadId: string) {
    const ctx = await aiRepository.getLeadContext(organizationId, leadId);
    if (!ctx) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');

    const availableProperties = await aiRepository.getAvailableProperties(organizationId);
    if (availableProperties.length === 0) {
      return aiRepository.createInsight({
        organizationId,
        leadId,
        type: AIInsightType.PROPERTY_MATCH,
        model: 'inventory-check-v1',
        output: {
          matches: [],
          summary: 'No available properties found in this organization inventory.',
        },
      });
    }

    const prompt = buildPropertyMatchPrompt({
      ...sanitizeLeadForPrompt(ctx),
      availableProperties: availableProperties.map((p) => ({
        ...p,
        price: Number(p.price),
      })),
    });

    const { data, model } = await geminiClient.generateStructuredJson({
      systemInstruction: BASE_SAFETY_SYSTEM_INSTRUCTION,
      prompt,
      schema: aiPropertyMatchOutputSchema,
    });

    const propertyById = new Map(availableProperties.map((p) => [p.id, p]));
    const groundedMatches = (data.matches ?? [])
      .filter((m) => propertyById.has(m.propertyId))
      .map((m) => {
        const prop = propertyById.get(m.propertyId)!;
        return {
          ...m,
          property: {
            id: prop.id,
            projectName: prop.projectName,
            title: prop.title,
            location: prop.location,
            propertyType: prop.propertyType,
            price: Number(prop.price),
            currency: prop.currency,
            bedrooms: prop.bedrooms,
            sizeSqFt: prop.sizeSqFt,
            availability: prop.availability,
          },
        };
      });

    return aiRepository.createInsight({
      organizationId,
      leadId,
      type: AIInsightType.PROPERTY_MATCH,
      model,
      inputRefs: { propertyIds: availableProperties.map((p) => p.id) },
      output: {
        matches: groundedMatches,
        summary: data.summary,
      } as Prisma.InputJsonValue,
    });
  },

  async listInsights(
    organizationId: string,
    filters: { leadId?: string; type?: AIInsightType; reviewStatus?: AIReviewStatus; limit: number }
  ) {
    return aiRepository.listInsights(organizationId, filters);
  },

  async reviewInsight(
    organizationId: string,
    userId: string,
    insightId: string,
    input: {
      decision: 'APPROVE' | 'REJECT' | 'APPLY';
      dueAt?: Date;
      title?: string;
      description?: string;
    },
    role: 'MANAGER' | 'AGENT'
  ) {
    const insight = await aiRepository.findInsightById(organizationId, insightId);
    if (!insight) {
      throw new AppError('AI insight not found', 404, 'AI_INSIGHT_NOT_FOUND');
    }

    if (input.decision !== 'APPLY') {
      const reviewed = await prisma.aIInsight.updateMany({
        where: { id: insight.id, organizationId, reviewStatus: { not: AIReviewStatus.APPLIED } },
        data: {
          reviewStatus: input.decision === 'REJECT' ? AIReviewStatus.REJECTED : AIReviewStatus.APPROVED,
          reviewedById: userId,
          reviewedAt: new Date(),
        },
      });
      if (!reviewed.count) throw new AppError('This insight has already been applied', 409, 'INSIGHT_ALREADY_REVIEWED');
      return prisma.aIInsight.findUniqueOrThrow({
        where: { id: insight.id },
        include: { lead: { select: { id: true, fullName: true, stage: true, phone: true } } },
      });
    }

    // APPLY decision: requires explicit agent review and updates CRM safely
    return prisma.$transaction(async (tx) => {
      const claimed = await tx.aIInsight.updateMany({
        where: { id: insight.id, organizationId, reviewStatus: { in: [AIReviewStatus.PENDING_REVIEW, AIReviewStatus.APPROVED] } },
        data: { reviewStatus: AIReviewStatus.APPLIED, reviewedById: userId, reviewedAt: new Date() },
      });
      if (!claimed.count) throw new AppError('This insight has already been applied or rejected', 409, 'INSIGHT_ALREADY_REVIEWED');
      let appliedRecord: unknown = null;
      const out = insight.output as Record<string, any>;

      if (insight.type === AIInsightType.REQUIREMENT_EXTRACTION) {
        const updateData: Prisma.LeadUpdateInput = {};
        if (out.propertyType?.value) updateData.propertyType = out.propertyType.value;
        if (out.preferredLocation?.value) updateData.location = out.preferredLocation.value;
        if (out.minBudget?.value !== null && out.minBudget?.value !== undefined) {
          updateData.minBudget = out.minBudget.value;
        }
        if (out.maxBudget?.value !== null && out.maxBudget?.value !== undefined) {
          updateData.maxBudget = out.maxBudget.value;
        }
        if (out.currency?.value) updateData.currency = out.currency.value;
        if (out.intent?.value) updateData.intent = out.intent.value;
        if (out.timeframe?.value) updateData.timeframe = out.timeframe.value;

        appliedRecord = await tx.lead.update({
          where: { id: insight.leadId },
          data: updateData,
        });

        await tx.activity.create({
          data: {
            organizationId,
            leadId: insight.leadId,
            userId,
            type: ActivityType.AI_INSIGHT,
            title: 'AI extracted requirements applied',
            description: 'Agent reviewed and applied extracted requirements to lead profile.',
            metadata: { insightId: insight.id },
          },
        });
      } else if (insight.type === AIInsightType.SUGGESTED_TASK) {
        const resolvedDue = input.dueAt ?? (out.suggestedDueAt ? new Date(out.suggestedDueAt) : null);
        if (!resolvedDue || Number.isNaN(resolvedDue.getTime())) {
          throw new AppError(
            'A valid dueAt date is required to create the suggested task',
            400,
            'DUE_DATE_CONFIRMATION_REQUIRED'
          );
        }

        const taskTitle = input.title || out.title || 'AI follow-up task';
        const taskDescription = input.description ?? out.description ?? null;
        const taskPriority: Priority =
          out.priority && ['LOW', 'MEDIUM', 'HIGH'].includes(out.priority)
            ? out.priority
            : Priority.MEDIUM;

        const task = await tx.task.create({
          data: {
            organizationId,
            leadId: insight.leadId,
            assignedToId: role === 'AGENT' ? userId : insight.lead.ownerId ?? userId,
            title: taskTitle,
            description: taskDescription,
            dueAt: resolvedDue,
            priority: taskPriority,
          },
        });
        appliedRecord = task;

        await tx.activity.create({
          data: {
            organizationId,
            leadId: insight.leadId,
            userId,
            type: ActivityType.TASK,
            title: 'AI suggested task created',
            description: `${taskTitle} (due ${resolvedDue.toISOString()})`,
            metadata: { insightId: insight.id, taskId: task.id },
          },
        });
      }

      const updatedInsight = await tx.aIInsight.findUniqueOrThrow({
        where: { id: insight.id },
        include: { lead: { select: { id: true, fullName: true, stage: true, phone: true } } },
      });

      return { insight: updatedInsight, appliedRecord };
    });
  },
};
