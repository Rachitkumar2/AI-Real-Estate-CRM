import { ActivityType, LeadPropertyStatus, Prisma, PropertyAvailability } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';

export const propertyService = {
  async createProperty(organizationId: string, input: any) {
    return prisma.property.create({
      data: {
        organizationId,
        ...input,
      },
    });
  },

  async listProperties(organizationId: string, query: any) {
    const where: Prisma.PropertyWhereInput = {
      organizationId,
      ...(query.location
        ? { location: { contains: query.location, mode: 'insensitive' } }
        : {}),
      ...(query.propertyType ? { propertyType: query.propertyType } : {}),
      ...(query.availability ? { availability: query.availability } : {}),
      ...(query.bedrooms !== undefined ? { bedrooms: query.bedrooms } : {}),
      ...(query.minPrice !== undefined || query.maxPrice !== undefined
        ? {
            price: {
              ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}),
              ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}),
            },
          }
        : {}),
      ...(query.search
        ? {
            OR: [
              { projectName: { contains: query.search, mode: 'insensitive' } },
              { title: { contains: query.search, mode: 'insensitive' } },
              { location: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      prisma.property.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: { [query.sortBy]: query.sortOrder },
      }),
      prisma.property.count({ where }),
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

  async getPropertyById(organizationId: string, id: string) {
    const property = await prisma.property.findFirst({
      where: { id, organizationId },
    });
    if (!property) {
      throw new AppError('Property not found', 404, 'PROPERTY_NOT_FOUND');
    }
    return property;
  },

  async updateProperty(organizationId: string, id: string, input: any) {
    const existing = await prisma.property.findFirst({
      where: { id, organizationId },
    });
    if (!existing) {
      throw new AppError('Property not found', 404, 'PROPERTY_NOT_FOUND');
    }

    return prisma.property.update({
      where: { id },
      data: input,
    });
  },

  async deleteProperty(organizationId: string, id: string) {
    const existing = await prisma.property.findFirst({
      where: { id, organizationId },
    });
    if (!existing) {
      throw new AppError('Property not found', 404, 'PROPERTY_NOT_FOUND');
    }

    await prisma.property.delete({ where: { id } });
  },

  async matchPropertiesForLead(organizationId: string, leadId: string, requirementsOnly = false) {
    const lead = await prisma.lead.findFirst({
      where: { id: leadId, organizationId },
    });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    const availableProperties = await prisma.property.findMany({
      where: {
        organizationId,
        availability: PropertyAvailability.AVAILABLE,
      },
    });

    const leadLocationTokens = (lead.location ?? '')
      .toLowerCase()
      .split(/[\s,]+/)
      .filter((t) => t.length > 2);
    const normalizeLocation = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const requiredAreas = (lead.location ?? '').split(',').map(normalizeLocation).filter(Boolean);

    const minBudget = lead.minBudget ? Number(lead.minBudget) : null;
    const maxBudget = lead.maxBudget ? Number(lead.maxBudget) : null;

    const scored = availableProperties
      .filter((prop) => !requirementsOnly || (
        (!lead.propertyType || prop.propertyType === lead.propertyType) &&
        requiredAreas.every((area) => ` ${normalizeLocation(prop.location)} `.includes(` ${area} `)) &&
        ((minBudget === null && maxBudget === null) || (
          prop.currency === lead.currency &&
          Number(prop.price) >= (minBudget ?? 0) && Number(prop.price) <= (maxBudget ?? Infinity)
        ))
      ))
      .map((prop) => {
        let score = 0;
        const reasons: string[] = ['Available in active inventory'];
        const propPrice = Number(prop.price);
        const propLoc = prop.location.toLowerCase();

        // 1. Property type match (30 pts)
        if (lead.propertyType) {
          if (prop.propertyType === lead.propertyType) {
            score += 30;
            reasons.push(`Matches preferred property type (${prop.propertyType})`);
          }
        } else {
          score += 15;
        }

        // 2. Location match (35 pts)
        if (leadLocationTokens.length > 0) {
          const matchedTokens = leadLocationTokens.filter((token) => propLoc.includes(token));
          if (matchedTokens.length > 0) {
            score += 35;
            reasons.push(`Matches preferred location (${prop.location})`);
          }
        } else {
          score += 15;
        }

        // 3. Budget match (35 pts)
        if (minBudget !== null || maxBudget !== null) {
          const lower = minBudget ?? 0;
          const upper = maxBudget ?? Number.MAX_SAFE_INTEGER;
          if (propPrice >= lower && propPrice <= upper) {
            score += 35;
            reasons.push(`Price (${prop.currency} ${propPrice.toLocaleString('en-IN')}) fits target budget`);
          } else if (propPrice <= upper * 1.15 && propPrice >= lower * 0.85) {
            score += 18;
            reasons.push(`Price (${prop.currency} ${propPrice.toLocaleString('en-IN')}) is within 15% of target budget`);
          }
        } else {
          score += 15;
        }

        return {
          property: prop,
          matchScore: Math.min(100, score),
          reasons,
        };
      })
      .filter((item) => requirementsOnly || item.matchScore >= 30)
      .sort((a, b) => b.matchScore - a.matchScore);

    return {
      lead: {
        id: lead.id,
        fullName: lead.fullName,
        location: lead.location,
        propertyType: lead.propertyType,
        minBudget: lead.minBudget,
        maxBudget: lead.maxBudget,
        currency: lead.currency,
      },
      matches: scored,
    };
  },

  async linkPropertyToLead(
    organizationId: string,
    leadId: string,
    actorUserId: string,
    input: {
      propertyId: string;
      status: LeadPropertyStatus;
      matchScore?: number;
      matchReason?: string;
    }
  ) {
    const [lead, property] = await Promise.all([
      prisma.lead.findFirst({ where: { id: leadId, organizationId } }),
      prisma.property.findFirst({ where: { id: input.propertyId, organizationId } }),
    ]);

    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }
    if (!property) {
      throw new AppError('Property not found', 404, 'PROPERTY_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      const linked = await tx.leadProperty.upsert({
        where: {
          leadId_propertyId: {
            leadId,
            propertyId: input.propertyId,
          },
        },
        create: {
          organizationId,
          leadId,
          propertyId: input.propertyId,
          status: input.status,
          matchScore: input.matchScore,
          matchReason: input.matchReason,
        },
        update: {
          status: input.status,
          ...(input.matchScore !== undefined ? { matchScore: input.matchScore } : {}),
          ...(input.matchReason !== undefined ? { matchReason: input.matchReason } : {}),
        },
        include: {
          property: true,
        },
      });

      await tx.activity.create({
        data: {
          organizationId,
          leadId,
          userId: actorUserId,
          type: ActivityType.PROPERTY_MATCH,
          title: `Property ${input.status.toLowerCase()}`,
          description: `${property.projectName} (${property.title}) marked as ${input.status}`,
        },
      });

      return linked;
    });
  },

  async getLeadProperties(organizationId: string, leadId: string) {
    const lead = await prisma.lead.findFirst({ where: { id: leadId, organizationId } });
    if (!lead) {
      throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }

    return prisma.leadProperty.findMany({
      where: { organizationId, leadId },
      include: { property: true },
      orderBy: { createdAt: 'desc' },
    });
  },

  async unlinkPropertyFromLead(organizationId: string, leadId: string, propertyId: string) {
    const existing = await prisma.leadProperty.findFirst({
      where: { organizationId, leadId, propertyId },
    });
    if (!existing) {
      throw new AppError('Shortlisted property link not found', 404, 'LEAD_PROPERTY_NOT_FOUND');
    }

    await prisma.leadProperty.delete({ where: { id: existing.id } });
  },
};
