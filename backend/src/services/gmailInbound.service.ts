import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { gmailReadScope, gmailService, requestGoogle } from './gmail.service';

const inbox = 'https://gmail.googleapis.com/gmail/v1/users/me';
const addressSchema = z.string().email().max(254);
const activeSyncs = new Map<string, Promise<SyncResult>>();
type SyncResult = { imported: number; ambiguous: number; scanned: number; more: boolean };
type Part = { mimeType?: string; filename?: string; body?: { data?: string }; parts?: Part[] };

function plainText(part: unknown, depth = 0): string {
  if (!part || typeof part !== 'object' || depth > 12) return '';
  const content = part as Part;
  if (content.filename) return '';
  if (content.mimeType === 'text/plain' && typeof content.body?.data === 'string') {
    return Buffer.from(content.body.data, 'base64url').toString('utf8').slice(0, 20000);
  }
  return (Array.isArray(content.parts) ? content.parts : []).map((child) => plainText(child, depth + 1)).filter(Boolean).join('\n').slice(0, 20000);
}

const messageSchema = z.object({
  id: z.string().min(1).max(255),
  threadId: z.string().min(1).max(255),
  internalDate: z.string().regex(/^\d{1,15}$/),
  snippet: z.string().optional(),
  labelIds: z.array(z.string()).default([]),
  payload: z.object({ headers: z.array(z.object({ name: z.string(), value: z.string() })).default([]) }).passthrough(),
});

async function existingLead(tx: Prisma.TransactionClient, organizationId: string, sender: string, threadId: string) {
  // Use the known conversation only if the reply address agrees with the stored contact.
  const thread = await tx.communication.findMany({ where: { organizationId, threadId, provider: 'gmail',
    gmailRelevance: 'RELEVANT', lead: { email: { equals: sender, mode: 'insensitive' } } },
    select: { leadId: true }, distinct: ['leadId'], take: 2 });
  if (thread.length) return { id: thread.length === 1 ? thread[0].leadId : null, ambiguous: thread.length > 1 };
  const leads = await tx.lead.findMany({ where: { organizationId, email: { equals: sender, mode: 'insensitive' } },
    select: { id: true }, take: 2 });
  return { id: leads.length === 1 ? leads[0].id : null, ambiguous: leads.length > 1 };
}

async function importMessage(organizationId: string, mailbox: string, labelId: string, raw: unknown) {
  const parsed = messageSchema.safeParse(raw);
 if (!parsed.success) {
  logger.warn({
    issues: parsed.error.issues.map(({ path, code }) => ({
      path,
      code
    }))
  }, 'GMAIL_DEBUG: Validation failed');
  return null;
}
  const message = parsed.data;
  if (!message.labelIds.includes(labelId) ||
    message.labelIds.some((label) =>
      ['SENT', 'DRAFT', 'SPAM', 'TRASH'].includes(label))) {
  logger.warn({
    labelIds: message.labelIds,
    expectedLabelId: labelId
  }, 'GMAIL_DEBUG: Message skipped by label filter');
  return null;
}
  const header = (name: string) => message.payload.headers.find((entry) => entry.name.toLowerCase() === name)?.value ?? '';
  const from = header('from').trim();
  const address = addressSchema.safeParse((from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase());
  if (!address.success || address.data === mailbox.toLowerCase()) {
  logger.warn({
    validAddress: address.success,
    selfSent: address.success &&
      address.data === mailbox.toLowerCase()
  }, 'GMAIL_DEBUG: Sender rejected');
  return null;
}
  const sender = address.data;
  const name = from.replace(/<[^<>]+>\s*$/, '').trim().replace(/^"|"$/g, '').replace(/[\r\n]+/g, ' ').slice(0, 120);
  const sentAt = new Date(Number(message.internalDate));
  const subject = header('subject').replace(/[\r\n]+/g, ' ').slice(0, 300) || null;
  const body = plainText(message.payload).trim() || message.snippet?.slice(0, 20000) || '';
  const key = { organizationId, provider: 'gmail', providerMessageId: message.id };

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        if (await tx.communication.findUnique({ where: { organizationId_provider_providerMessageId: key }, select: { id: true } })) return null;
        const match = await existingLead(tx, organizationId, sender, message.threadId);
        let leadId = match.id;
        if (!leadId && !match.ambiguous) {
          const workspace = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { currency: true } });
          const lead = await tx.lead.create({ data: { organizationId, email: sender, phone: '', fullName: name || sender,
            currency: workspace.currency, source: 'EMAIL', stageHistories: { create: { organizationId, toStage: 'NEW', reason: 'Created from labeled Gmail intake' } } }, select: { id: true } });
          leadId = lead.id;
        }
        await tx.communication.create({ data: { ...key, leadId, channel: 'EMAIL', direction: 'INBOUND', status: 'RECEIVED',
          gmailRelevance: 'RELEVANT', isAmbiguousMatch: match.ambiguous, threadId: message.threadId, fromAddress: sender,
          toAddress: mailbox, sentAt, subject, body } });
        if (leadId) await tx.lead.updateMany({ where: { id: leadId, organizationId, OR: [{ lastContactAt: null }, { lastContactAt: { lt: sentAt } }] }, data: { lastContactAt: sentAt } });
        return match.ambiguous ? 'ambiguous' : 'imported';
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !['P2002', 'P2034'].includes(error.code) || attempt >= 2) throw error;
    }
  }
}

async function syncMailbox(organizationId: string, labelName: string): Promise<SyncResult> {
  const account = await prisma.gmailConnection.findUnique({ where: { organizationId }, select: { emailAddress: true } });
  if (!account?.emailAddress) throw new AppError('Connect an authorized test mailbox first.', 409, 'GMAIL_NOT_CONNECTED');
  const count = await prisma.gmailConnection.count({ where: { emailAddress: { equals: account.emailAddress, mode: 'insensitive' } } });
  if (count !== 1) throw new AppError('Use a mailbox connected to a single workspace.', 409, 'GMAIL_SHARED_MAILBOX');
  const { token, connection } = await gmailService.accessToken(organizationId, gmailReadScope);
  if (connection.emailAddress?.toLowerCase() !== account.emailAddress.toLowerCase()) {
    throw new AppError('Gmail was reconnected. Start a fresh sync.', 409, 'GMAIL_CONNECTION_CHANGED');
  }
  const labels = z.object({ labels: z.array(z.object({ id: z.string(), name: z.string(), type: z.string() })).default([]) })
    .parse(await requestGoogle(`${inbox}/labels`, {}, token));
  const label = labels.labels.find(({ name, type }) => type === 'user' && name === labelName);
  if (!label) throw new AppError('Create the configured CRM label in the test mailbox, then retry.', 409, 'GMAIL_SYNC_LABEL_MISSING');

  const result = { imported: 0, ambiguous: 0, scanned: 0, more: false };
  let pageToken: string | undefined;
  for (let page = 0; page < 3; page += 1) {
    const params = new URLSearchParams({ labelIds: label.id, maxResults: '50', q: 'newer_than:30d', ...(pageToken ? { pageToken } : {}) });
    const response = z.object({ messages: z.array(z.object({ id: z.string() })).default([]), nextPageToken: z.string().optional() })
      .parse(await requestGoogle(`${inbox}/messages?${params}`, {}, token));
    const known = new Set((await prisma.communication.findMany({ where: { organizationId, provider: 'gmail',
      providerMessageId: { in: response.messages.map(({ id }) => id) } }, select: { providerMessageId: true } })).map(({ providerMessageId }) => providerMessageId));
    for (const { id } of response.messages) {
     if (known.has(id)) {
  logger.info('GMAIL_DEBUG: Message already exists in database');
  continue;
}
      const changed = await importMessage(organizationId, account.emailAddress, label.id,
        await requestGoogle(`${inbox}/messages/${encodeURIComponent(id)}?format=full`, {}, token));
      if (changed) result[changed] += 1;
    }
    result.scanned += response.messages.length;
    pageToken = response.nextPageToken;
    if (!pageToken) break;
  }
  result.more = Boolean(pageToken);
  await prisma.gmailConnection.updateMany({ where: { organizationId, emailAddress: connection.emailAddress }, data: { lastSyncedAt: new Date(), lastSyncError: null } });
  return result;
}

export function syncGmailInbound(organizationId: string) {
  if (!env.GMAIL_SYNC_LABEL) throw new AppError('Email intake is disabled.', 404, 'ROUTE_NOT_FOUND');
  const current = activeSyncs.get(organizationId);
  if (current) return current;
  const sync = syncMailbox(organizationId, env.GMAIL_SYNC_LABEL).catch((error: unknown) => {
    if (error instanceof AppError) throw error;
    throw new AppError('Unable to sync the labeled Gmail inbox.', 502, 'GMAIL_SYNC_FAILED');
  }).finally(() => activeSyncs.delete(organizationId));
  activeSyncs.set(organizationId, sync);
  return sync;
}

export function startGmailInboundWorker() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const accounts = await prisma.gmailConnection.findMany({ where: { scope: { contains: gmailReadScope } }, select: { organizationId: true } });
      for (const { organizationId } of accounts) {
        try { await syncGmailInbound(organizationId); }
        catch (error) { logger.warn({ organizationId, code: error instanceof AppError ? error.code : 'GMAIL_SYNC_FAILED' }, 'Gmail inbox sync deferred'); }
      }
    } catch {
      logger.warn('Unable to load connected Gmail inboxes');
    } finally { running = false; }
  };
  const timer = setInterval(() => { void tick(); }, env.GMAIL_SYNC_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
