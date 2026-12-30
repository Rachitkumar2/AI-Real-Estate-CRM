import { Prisma, LeadStage } from '@prisma/client';
import { prisma } from '../config/prisma';

export const leadRepository = {
  async findDuplicates(
    organizationId: string, phone: string, email?: string | null, excludeId?: string,
    db: Prisma.TransactionClient = prisma,
  ) {
    const orConditions: Prisma.LeadWhereInput[] = phone ? [{ phone }] : [];
    if (email) {
      orConditions.push({ email: { equals: email, mode: 'insensitive' } });
    }

    return db.lead.findMany({
      where: {
        organizationId,
        ...(excludeId ? { id: { not: excludeId } } : {}),
        OR: orConditions,
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        email: true,
        stage: true,
        ownerId: true,
      },
    });
  },

  async findById(organizationId: string, id: string) {
    return prisma.lead.findFirst({
      where: { id, organizationId },
      include: {
        owner: { select: { id: true, name: true, email: true, role: true } },
        properties: {
          include: {
            property: {
              select: {
                id: true,
                projectName: true,
                title: true,
                location: true,
                price: true,
                currency: true,
                availability: true,
              },
            },
          },
        },
        _count: {
          select: {
            communications: true,
            calls: true,
            tasks: true,
            siteVisits: true,
          },
        },
      },
    });
  },

  async findMany(
    organizationId: string,
    filters: {
      search?: string;
      ownerId?: string;
      source?: Prisma.EnumLeadSourceFilter | any;
      stage?: LeadStage;
      priority?: any;
      location?: string;
      locationExact?: 'true';
      locationMissing?: 'true';
      propertyId?: string;
      startDate?: Date;
      endDate?: Date;
      dueBefore?: Date;
      dueAfter?: Date;
    },
    pagination: { page: number; limit: number; sortBy: string; sortOrder: 'asc' | 'desc' }
  ) {
    const search = filters.search;
    const phoneSearch = search && /^[+\d()\s.-]+$/.test(search) ? search.replace(/\D/g, '') || search : search;
    const where: Prisma.LeadWhereInput = {
      organizationId,
      // Honor the historical noise marker only for imported Gmail records with no customer-channel evidence.
      NOT: {
        source: 'EMAIL',
        tags: { has: 'gmail-noise' },
        communications: {
          some: { organizationId, provider: 'gmail', direction: 'INBOUND' },
          none: { organizationId, OR: [{ provider: { not: 'gmail' } }, { gmailRelevance: 'RELEVANT' }] },
        },
        calls: { none: { organizationId } },
      },
      ...(filters.ownerId ? { ownerId: filters.ownerId } : {}),
      ...(filters.source ? { source: filters.source } : {}),
      ...(filters.stage ? { stage: filters.stage } : {}),
      ...(filters.priority ? { priority: filters.priority } : {}),
      ...(filters.location
        ? { location: { ...(filters.locationExact ? { equals: filters.location } : { contains: filters.location }), mode: 'insensitive' } }
        : {}),
      ...(filters.startDate || filters.endDate ? { createdAt: { gte: filters.startDate, lte: filters.endDate } } : {}),
      AND: [
        ...(filters.propertyId ? [{ OR: [
          { properties: { some: { propertyId: filters.propertyId } } },
          { siteVisits: { some: { propertyId: filters.propertyId } } },
        ] }] : []),
        ...(filters.locationMissing ? [{ OR: [{ location: null }, { location: '' }] }] : []),
      ],
      ...((filters.dueBefore || filters.dueAfter)
        ? {
            nextFollowUpAt: {
              ...(filters.dueBefore ? { lte: filters.dueBefore } : {}),
              ...(filters.dueAfter ? { gte: filters.dueAfter } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { fullName: { contains: search, mode: 'insensitive' } },
              { phone: { contains: phoneSearch } },
              { email: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (pagination.page - 1) * pagination.limit;

    const [items, total] = await Promise.all([
      prisma.lead.findMany({
        where,
        skip,
        take: pagination.limit,
        orderBy: [{ [pagination.sortBy]: pagination.sortOrder }, { id: 'asc' }],
        include: {
          owner: { select: { id: true, name: true, email: true, role: true } },
        },
      }),
      prisma.lead.count({ where }),
    ]);

    return { items, total };
  },
};
