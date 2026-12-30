import { createHash, randomBytes } from 'node:crypto';
import { LeadSource, Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { publicEnquiryIdentifier, type PublicEnquiry } from '../validators/publicEnquiry.validator';
import { leadService } from './lead.service';

const routeSchema = z.record(publicEnquiryIdentifier, z.string().uuid());

function configuredRoutes() {
  let config: unknown;
  try {
    config = JSON.parse(env.PUBLIC_ENQUIRY_ROUTES ?? '{}');
  } catch {
    throw new AppError('Enquiry intake is temporarily unavailable', 503, 'ENQUIRY_NOT_CONFIGURED');
  }
  const routes = routeSchema.safeParse(config);
  if (!routes.success) throw new AppError('Enquiry intake is temporarily unavailable', 503, 'ENQUIRY_NOT_CONFIGURED');
  return routes.data;
}

function configuredAliasFor(organizationId: string, routes: Record<string, string>) {
  return Object.keys(routes).find((identifier) => routes[identifier] === organizationId);
}

async function workspaceFor(identifier: string) {
  const configured = configuredRoutes();
  const where = Object.hasOwn(configured, identifier) ? { id: configured[identifier] } : { publicEnquirySlug: identifier };
  const workspace = await prisma.organization.findUnique({ where, select: { id: true, currency: true } });
  if (!workspace) throw new AppError('Enquiry form not found', 404, 'ENQUIRY_FORM_NOT_FOUND');
  return workspace;
}

export async function getWorkspaceEnquiryLink(organizationId: string, enable = false): Promise<{ identifier: string | null }> {
  const configured = configuredRoutes();
  const alias = configuredAliasFor(organizationId, configured);
  if (alias) return { identifier: alias };

  const workspace = await prisma.organization.findUnique({ where: { id: organizationId }, select: { publicEnquirySlug: true } });
  if (!workspace) throw new AppError('Workspace not found', 404, 'WORKSPACE_NOT_FOUND');
  if (workspace.publicEnquirySlug || !enable) return { identifier: workspace.publicEnquirySlug };

  const identifier = `enquiry-${randomBytes(18).toString('hex')}`;
  const result = await prisma.organization.updateMany({
    where: { id: organizationId, publicEnquirySlug: null },
    data: { publicEnquirySlug: identifier },
  });
  if (result.count === 1) return { identifier };
  // Concurrent enable requests must return the one link saved for the workspace.
  return getWorkspaceEnquiryLink(organizationId);
}

export async function getPublicEnquiryForm(identifier: string) {
  const { currency } = await workspaceFor(identifier);
  return { currency };
}

export async function submitPublicEnquiry(identifier: string, enquiry: PublicEnquiry) {
  const { id: organizationId, currency } = await workspaceFor(identifier);
  if (enquiry.website) return;
  const { fullName, phone, email, location, propertyType, property, minBudget, maxBudget, message } = enquiry;
  const key = createHash('sha256').update(JSON.stringify([
    organizationId, fullName.toLowerCase(), phone, email, location.toLowerCase(), propertyType, minBudget, maxBudget, message,
    ...(property ? [property.toLowerCase()] : []),
  ])).digest('hex');

  for (let attempt = 0; ; attempt += 1) {
    try {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.lead.findUnique({ where: { publicEnquiryKey: key }, select: { id: true } });
        if (existing) return;

        // A public submitter cannot establish ownership of an existing CRM record.
        await leadService.createLead(organizationId, null, {
          fullName, phone, email, location, propertyType, minBudget, maxBudget,
          source: LeadSource.PUBLIC_ENQUIRY, currency, allowDuplicate: true,
          ...(property ? { preferences: { propertyInterest: property } } : {}),
        }, tx, { key, message: property ? `Property of interest — ${property}\n\n${message}` : message });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
      if (error.code === 'P2002' &&
          await prisma.lead.findUnique({ where: { publicEnquiryKey: key }, select: { id: true } })) return;
      if (error.code !== 'P2034' || attempt >= 2) throw error;
    }
  }
}
