import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { ActivityType, CommunicationChannel, CommunicationDirection, CommunicationStatus, UserRole } from '@prisma/client';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';
import { hasCurrentConsent } from './consent.service';

type GmailAttachment = { filename: string; mimeType: string; data: Buffer };
const gmailSendScope = 'https://www.googleapis.com/auth/gmail.send';
export const gmailReadScope = 'https://www.googleapis.com/auth/gmail.readonly';
const gmailOAuthScopes = `openid email ${gmailSendScope}`;
const oauthScopes = () => env.GMAIL_SYNC_LABEL ? `${gmailOAuthScopes} ${gmailReadScope}` : gmailOAuthScopes;

const base64Url = (value: Buffer | string): string => Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const encryptionKey = (): Buffer => {
  const configured = env.GMAIL_TOKEN_ENCRYPTION_KEY;
  if (!configured) throw new AppError('Gmail token encryption is not configured', 503, 'GMAIL_ENCRYPTION_NOT_CONFIGURED');
  const key = /^[0-9a-f]{64}$/i.test(configured) ? Buffer.from(configured, 'hex') : Buffer.from(configured, 'base64');
  if (key.length !== 32) throw new AppError('GMAIL_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes', 503, 'GMAIL_ENCRYPTION_KEY_INVALID');
  return key;
};

const encrypt = (value: string): string => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64')).join('.');
};

const decrypt = (value: string): string => {
  const [ivText, tagText, ciphertextText] = value.split('.');
  if (!ivText || !tagText || !ciphertextText) throw new AppError('Stored Gmail token is invalid', 500, 'GMAIL_TOKEN_INVALID');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivText, 'base64'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextText, 'base64')), decipher.final()]).toString('utf8');
};

const isPlaceholder = (value?: string | null): boolean => !value || /^(your-|replace-with-|changeme|example)/i.test(value.trim());
const gmailConfigured = (): boolean => Boolean(!isPlaceholder(env.GMAIL_CLIENT_ID) && !isPlaceholder(env.GMAIL_CLIENT_SECRET) && !isPlaceholder(env.GMAIL_REDIRECT_URI));
const assertOAuthConfigured = () => {
  if (!gmailConfigured()) throw new AppError('Gmail OAuth credentials are not configured in .env', 503, 'GMAIL_NOT_CONFIGURED');
  encryptionKey();
};
export const requestGoogle = async (url: string, init: RequestInit, accessToken: string): Promise<any> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000), ...init, headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}`, ...(init.headers ?? {}) } });
  const text = await response.text();
  let body: any = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (response.status === 401) throw new AppError('Gmail has rejected the connection. Reconnect Gmail and try again.', 409, 'GMAIL_RECONNECT_REQUIRED');
  if (!response.ok) throw new AppError('Gmail API request failed', 502, 'GMAIL_API_ERROR', { status: response.status });
  return body;
};

const loadBrochureAttachment = async (organizationId: string, propertyId?: string): Promise<GmailAttachment | null> => {
  if (!propertyId) return null;
  const property = await prisma.property.findFirst({ where: { id: propertyId, organizationId }, select: { title: true, brochureUrl: true } });
  if (!property) throw new AppError('Property not found', 404, 'PROPERTY_NOT_FOUND');
  if (!property.brochureUrl) throw new AppError('Property has no brochure available', 400, 'BROCHURE_NOT_AVAILABLE');
  const response = await fetch(property.brochureUrl);
  if (!response.ok) throw new AppError('Unable to fetch the property brochure', 502, 'BROCHURE_FETCH_FAILED');
  const filename = decodeURIComponent(new URL(property.brochureUrl).pathname.split('/').pop() || `${property.title || 'property'}-brochure.pdf`);
  return { filename, mimeType: response.headers.get('content-type')?.split(';')[0] || 'application/pdf', data: Buffer.from(await response.arrayBuffer()) };
};

const exchangeToken = async (params: URLSearchParams) => {
  assertOAuthConfigured();
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: params });
  const body: any = await response.json();
  if (!response.ok && params.get('grant_type') === 'refresh_token' && body.error === 'invalid_grant') {
    throw new AppError('Gmail authorization has expired or been revoked. Reconnect Gmail and try again.', 409, 'GMAIL_RECONNECT_REQUIRED');
  }
  if (!response.ok || !body.access_token) throw new AppError(body?.error_description || 'Gmail OAuth token exchange failed', 502, 'GMAIL_OAUTH_ERROR');
  return body;
};

const oauthState = (organizationId: string, userId: string): string => jwt.sign({ organizationId, userId, purpose: 'gmail_oauth' }, env.JWT_ACCESS_SECRET, { expiresIn: '10m' });

export const gmailService = {
  isConfigured() {
    try {
      if (!gmailConfigured()) return false;
      encryptionKey();
      return true;
    } catch {
      return false;
    }
  },

  authorizationUrl(organizationId: string, userId: string) {
    assertOAuthConfigured();
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', env.GMAIL_CLIENT_ID!);
    url.searchParams.set('redirect_uri', env.GMAIL_REDIRECT_URI!);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('scope', oauthScopes());
    url.searchParams.set('state', oauthState(organizationId, userId));
    return url.toString();
  },

  async completeAuthorization(code: string, state: string) {
    assertOAuthConfigured();
    let decoded: any;
    try { decoded = jwt.verify(state, env.JWT_ACCESS_SECRET); } catch { throw new AppError('Invalid or expired Gmail OAuth state', 400, 'GMAIL_OAUTH_STATE_INVALID'); }
    if (decoded.purpose !== 'gmail_oauth' || typeof decoded.userId !== 'string' || typeof decoded.organizationId !== 'string') {
      throw new AppError('Invalid Gmail OAuth state', 400, 'GMAIL_OAUTH_STATE_INVALID');
    }
    const manager = await prisma.user.findFirst({ where: { id: decoded.userId, organizationId: decoded.organizationId,
      role: UserRole.MANAGER, isActive: true }, select: { id: true } });
    if (!manager) throw new AppError('A workspace manager must authorize Gmail', 403, 'FORBIDDEN');
    const tokens = await exchangeToken(new URLSearchParams({ code, client_id: env.GMAIL_CLIENT_ID!, client_secret: env.GMAIL_CLIENT_SECRET!, redirect_uri: env.GMAIL_REDIRECT_URI!, grant_type: 'authorization_code' }));
    const scope = tokens.scope ?? oauthScopes();
    if (!scope.split(/\s+/).includes(gmailSendScope)) {
      throw new AppError('Gmail permission to send email was not granted', 403, 'GMAIL_SEND_SCOPE_REQUIRED');
    }
    const profile = await requestGoogle('https://openidconnect.googleapis.com/v1/userinfo', {}, tokens.access_token);
    const emailAddress = typeof profile.email === 'string' ? profile.email : '';
    if (!emailAddress || profile.email_verified !== true) {
      throw new AppError('Google did not return a verified email address', 502, 'GMAIL_EMAIL_UNAVAILABLE');
    }
    const existing = await prisma.gmailConnection.findUnique({ where: { organizationId: decoded.organizationId } });
    const existingRefreshToken = existing && existing.emailAddress?.toLowerCase() === emailAddress.toLowerCase()
      ? existing.encryptedRefreshToken : null;
    const refreshToken = tokens.refresh_token
      ? encrypt(tokens.refresh_token)
      : existingRefreshToken;
    if (!refreshToken) throw new AppError('Google did not return a refresh token; reconnect with consent', 502, 'GMAIL_REFRESH_TOKEN_MISSING');
    const connection = {
      emailAddress: emailAddress.toLowerCase(), scope, encryptedAccessToken: encrypt(tokens.access_token), encryptedRefreshToken: refreshToken,
      accessTokenExpiresAt: new Date(Date.now() + Number(tokens.expires_in ?? 3600) * 1000),
    };
    await prisma.gmailConnection.upsert({
      where: { organizationId: decoded.organizationId },
      create: { organizationId: decoded.organizationId, ...connection },
      update: connection,
    });
    return { emailAddress };
  },

  async getConnection(organizationId: string) {
    return prisma.gmailConnection.findUnique({ where: { organizationId }, select: { emailAddress: true, scope: true } });
  },

  async accessToken(organizationId: string, requiredScope?: string) {
    assertOAuthConfigured();
    const connection = await prisma.gmailConnection.findUnique({ where: { organizationId } });
    if (!connection) throw new AppError('Gmail has not been connected for this organization', 409, 'GMAIL_NOT_CONNECTED');
    if (requiredScope && !connection.scope?.split(/\s+/).includes(requiredScope)) {
      throw new AppError('Reconnect Gmail and approve read-only access to sync replies.', 409, 'GMAIL_READ_SCOPE_REQUIRED');
    }
    if (connection.accessTokenExpiresAt && connection.accessTokenExpiresAt.getTime() > Date.now() + 60_000) return { token: decrypt(connection.encryptedAccessToken), connection };
    const refreshToken = decrypt(connection.encryptedRefreshToken);
    const tokens = await exchangeToken(new URLSearchParams({ client_id: env.GMAIL_CLIENT_ID!, client_secret: env.GMAIL_CLIENT_SECRET!, refresh_token: refreshToken, grant_type: 'refresh_token' }));
    const updated = await prisma.gmailConnection.update({ where: { id: connection.id }, data: { encryptedAccessToken: encrypt(tokens.access_token), ...(tokens.refresh_token ? { encryptedRefreshToken: encrypt(tokens.refresh_token) } : {}), accessTokenExpiresAt: new Date(Date.now() + Number(tokens.expires_in ?? 3600) * 1000) } });
    return { token: tokens.access_token, connection: updated };
  },

  async sendEmail(organizationId: string, userId: string | null, input: { leadId: string; to: string; subject: string; body: string; propertyId?: string }) {
    const lead = await prisma.lead.findFirst({ where: { id: input.leadId, organizationId } });
    if (!lead) throw new AppError('Lead not found', 404, 'LEAD_NOT_FOUND');
    if (!lead.consentEmail || !await hasCurrentConsent(organizationId, lead.id, CommunicationChannel.EMAIL)) throw new AppError('Lead has not provided current email consent', 400, 'EMAIL_OPT_OUT');
    if (lead.email?.toLowerCase() !== input.to.toLowerCase()) throw new AppError('Use the email address on the lead’s contact record', 400, 'EMAIL_RECIPIENT_MISMATCH');
    const auth = await this.accessToken(organizationId);
    const attachment = await loadBrochureAttachment(organizationId, input.propertyId);
    const subject = input.subject.replace(/[\r\n]+/g, ' ');
    const raw = attachment
      ? (() => { const boundary = `estateflow-${crypto.randomUUID()}`; return [`From: ${auth.connection.emailAddress ?? ''}`, `To: ${input.to}`, `Subject: ${subject}`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`, '', `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', '', input.body, `--${boundary}`, `Content-Type: ${attachment.mimeType}; name="${attachment.filename}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${attachment.filename}"`, '', attachment.data.toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? '', `--${boundary}--`, ''].join('\r\n'); })()
      : [`From: ${auth.connection.emailAddress ?? ''}`, `To: ${input.to}`, `Subject: ${subject}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', '', input.body].join('\r\n');
    const sent = await requestGoogle('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ raw: base64Url(raw) }) }, auth.token);
    const sentAt = new Date();
    const communication = await prisma.$transaction(async (tx) => {
      const comm = await tx.communication.create({ data: { organizationId, leadId: lead.id, userId, channel: CommunicationChannel.EMAIL, direction: CommunicationDirection.OUTBOUND, status: CommunicationStatus.SENT, provider: 'gmail', gmailRelevance: 'RELEVANT', providerMessageId: sent.id, threadId: sent.threadId ?? null, subject, body: input.body, fromAddress: auth.connection.emailAddress, toAddress: input.to, sentAt } });
      await tx.lead.update({ where: { id: lead.id }, data: { lastContactAt: sentAt } });
      await tx.activity.create({ data: { organizationId, leadId: lead.id, userId, type: ActivityType.EMAIL, title: 'Email sent', description: input.subject, metadata: { providerMessageId: sent.id, threadId: sent.threadId ?? null } } });
      return comm;
    });
    return communication;
  },
};
