import { randomUUID } from 'node:crypto';
import request from 'supertest';
import twilio from 'twilio';
import { CommunicationStatus, SiteVisitReminderStatus } from '@prisma/client';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/prisma';
import { twilioSmsAdapter } from '../../src/integrations/sms/twilioSms.adapter';
import { twilioWhatsAppAdapter } from '../../src/integrations/whatsapp/twilioWhatsapp.adapter';
import { siteVisitReminderService } from '../../src/services/siteVisitReminder.service';
import { AppError } from '../../src/utils/AppError';

describe('Site visit reminders', () => {
  let organizationId = '';
  const originalEnv = { ...env };
  const app = createApp();
  const sid = `SM${randomUUID().replaceAll('-', '')}`;
  let whatsappConfigured: jest.SpyInstance;
  let smsConfigured: jest.SpyInstance;
  let whatsappSend: jest.SpyInstance;

  beforeAll(async () => {
    const org = await prisma.organization.create({ data: { name: `Reminder ${randomUUID()}`, slug: `reminder-${randomUUID()}` } });
    organizationId = org.id;
    env.SITE_VISIT_REMINDER_MINUTES = 60;
    env.WEBHOOK_BASE_URL = 'https://reminder.example.test';
    env.TWILIO_ACCOUNT_SID = 'AC-reminder-fixture';
    env.TWILIO_AUTH_TOKEN = 'reminder-test-token';
    env.TWILIO_SITE_VISIT_CONTENT_SID = `HX${randomUUID().replaceAll('-', '')}`;
    whatsappConfigured = jest.spyOn(twilioWhatsAppAdapter, 'isConfigured').mockReturnValue(true);
    smsConfigured = jest.spyOn(twilioSmsAdapter, 'isConfigured').mockReturnValue(false);
    whatsappSend = jest.spyOn(twilioWhatsAppAdapter, 'sendMessage').mockResolvedValue({
      provider: 'twilio_whatsapp', providerMessageId: sid, status: 'SENT', rawStatus: 'sent', sentAt: new Date(),
    });
  });
  afterAll(async () => {
    whatsappConfigured.mockRestore(); smsConfigured.mockRestore(); whatsappSend.mockRestore();
    Object.assign(env, originalEnv);
    if (organizationId) await prisma.organization.delete({ where: { id: organizationId } });
    await prisma.$disconnect();
  });

  async function visitFixture(options: { consent?: boolean; status?: 'SCHEDULED' | 'CANCELLED' } = {}) {
    const suffix = randomUUID();
    const lead = await prisma.lead.create({ data: { organizationId, fullName: `Reminder lead ${suffix}`,
      phone: `+1202${suffix.replaceAll('-', '').slice(0, 7)}`, email: `reminder-${suffix}@example.test`,
      consentWhatsApp: options.consent ?? true, consentSms: false, consentEmail: false } });
    if (options.consent ?? true) await prisma.consentHistory.create({ data: {
      organizationId, leadId: lead.id, channel: 'WHATSAPP', allowed: true,
    } });
    const property = await prisma.property.create({ data: { organizationId, title: `Visit home ${suffix}`,
      projectName: `Visit project ${suffix}`, location: 'Fixture City', propertyType: 'APARTMENT', price: 100000 } });
    const scheduledAt = new Date(Date.now() + 30 * 60_000);
    const visit = await prisma.siteVisit.create({ data: { organizationId, leadId: lead.id, propertyId: property.id,
      scheduledAt, status: options.status ?? 'SCHEDULED' } });
    return { lead, visit, scheduledAt };
  }

  it('schedules and sends one reminder before the visit, idempotently', async () => {
    const { visit } = await visitFixture();
    await Promise.all([siteVisitReminderService.runCycle(), siteVisitReminderService.runCycle()]);
    const reminders = await prisma.siteVisitReminder.findMany({ where: { siteVisitId: visit.id } });
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ status: SiteVisitReminderStatus.SENT, channel: 'WHATSAPP', provider: 'twilio_whatsapp' });
    expect(whatsappSend).toHaveBeenCalledTimes(1);
    expect(whatsappSend).toHaveBeenCalledWith(expect.objectContaining({ contentSid: env.TWILIO_SITE_VISIT_CONTENT_SID,
      statusCallback: expect.stringContaining(reminders[0].id) }));
  });

  it('confirms delivery only from a signed callback and tolerates replay', async () => {
    const { visit } = await visitFixture();
    const messageSid = `SM${randomUUID().replaceAll('-', '')}`;
    whatsappSend.mockResolvedValueOnce({ provider: 'twilio_whatsapp', providerMessageId: messageSid,
      status: 'DELIVERED', sentAt: new Date() });
    await siteVisitReminderService.runCycle();
    const reminder = await prisma.siteVisitReminder.findFirstOrThrow({ where: { siteVisitId: visit.id } });
    expect(reminder.deliveredAt).toBeNull();
    const path = `/api/v1/webhooks/reminders/${reminder.id}/status`;
    const body = { AccountSid: env.TWILIO_ACCOUNT_SID!, MessageSid: messageSid, MessageStatus: 'delivered' };
    expect((await request(app).post(path).type('form').send(body)).status).toBe(403);
    const signature = twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN!, `${env.WEBHOOK_BASE_URL}${path}`, body);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await request(app).post(path).set('x-twilio-signature', signature).type('form').send(body)).status).toBe(204);
    }
    expect(await prisma.siteVisitReminder.findUnique({ where: { id: reminder.id } }))
      .toMatchObject({ status: 'DELIVERED', providerMessageId: messageSid, deliveredAt: expect.any(Date) });
    expect(await prisma.communication.count({ where: { organizationId, providerMessageId: messageSid, status: 'DELIVERED' } })).toBe(1);
  });

  it('keeps the reminder blocked when consent is missing', async () => {
    const { visit } = await visitFixture({ consent: false });
    await siteVisitReminderService.runCycle();
    const reminder = await prisma.siteVisitReminder.findFirstOrThrow({ where: { siteVisitId: visit.id } });
    expect(reminder.status).toBe(SiteVisitReminderStatus.BLOCKED);
    expect(reminder.failureReason).toMatch(/opted-in channel/i);
  });

  it('cancels pending reminders after a visit is cancelled', async () => {
    const { visit, scheduledAt } = await visitFixture();
    await prisma.siteVisitReminder.create({ data: { organizationId, siteVisitId: visit.id, scheduledAt,
      sendAt: new Date(Date.now() + 20 * 60_000), channel: 'WHATSAPP' } });
    await prisma.siteVisit.update({ where: { id: visit.id }, data: { status: 'CANCELLED' } });
    await siteVisitReminderService.runCycle();
    const reminder = await prisma.siteVisitReminder.findFirstOrThrow({ where: { siteVisitId: visit.id } });
    expect(reminder.status).toBe(SiteVisitReminderStatus.CANCELLED);
    expect(whatsappSend).not.toHaveBeenCalled();
  });

  it('cancels the old schedule and sends only once for the replacement', async () => {
    const { visit, scheduledAt } = await visitFixture();
    const old = await prisma.siteVisitReminder.create({ data: { organizationId, siteVisitId: visit.id, scheduledAt,
      sendAt: new Date(), channel: 'WHATSAPP' } });
    const replacement = new Date(scheduledAt.getTime() + 60_000);
    await prisma.siteVisit.update({ where: { id: visit.id }, data: { scheduledAt: replacement, status: 'RESCHEDULED' } });
    whatsappSend.mockResolvedValueOnce({ provider: 'twilio_whatsapp', providerMessageId: `SM${randomUUID().replaceAll('-', '')}`,
      status: 'SENT', sentAt: new Date() });
    await siteVisitReminderService.runCycle();
    expect(await prisma.siteVisitReminder.findUnique({ where: { id: old.id } })).toMatchObject({ status: 'CANCELLED' });
    expect(await prisma.siteVisitReminder.findUnique({ where: { siteVisitId_scheduledAt: { siteVisitId: visit.id, scheduledAt: replacement } } }))
      .toMatchObject({ status: 'SENT' });
    expect(whatsappSend).toHaveBeenCalledTimes(1);
  });

  it('recovers an interrupted dispatch through its signed callback without resending', async () => {
    const { visit, scheduledAt } = await visitFixture();
    const now = new Date();
    const reminder = await prisma.siteVisitReminder.create({ data: { organizationId, siteVisitId: visit.id, scheduledAt,
      sendAt: new Date(now.getTime() - 12 * 60_000), attemptedAt: new Date(now.getTime() - 11 * 60_000),
      status: 'PROCESSING', attempts: 1, channel: 'WHATSAPP' } });
    await siteVisitReminderService.runCycle(now);
    expect(whatsappSend).not.toHaveBeenCalled();
    expect(await prisma.siteVisitReminder.findUnique({ where: { id: reminder.id } })).toMatchObject({ status: 'BLOCKED' });
    const path = `/api/v1/webhooks/reminders/${reminder.id}/status`;
    const body = { AccountSid: env.TWILIO_ACCOUNT_SID!, MessageSid: `SM${randomUUID().replaceAll('-', '')}`, MessageStatus: 'delivered' };
    const signature = twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN!, `${env.WEBHOOK_BASE_URL}${path}`, body);
    expect((await request(app).post(path).set('x-twilio-signature', signature).type('form').send(body)).status).toBe(204);
    expect(await prisma.siteVisitReminder.findUnique({ where: { id: reminder.id } }))
      .toMatchObject({ status: 'DELIVERED', providerMessageId: body.MessageSid, attempts: 1 });
  });

  it('records provider failures and retries without marking delivery', async () => {
    const { visit } = await visitFixture();
    whatsappSend.mockRejectedValueOnce(new AppError('Rate limited', 502, 'TWILIO_WHATSAPP_ERROR', { status: 429 }));
    const now = new Date();
    await siteVisitReminderService.runCycle(now);
    const failed = await prisma.siteVisitReminder.findFirstOrThrow({ where: { siteVisitId: visit.id } });
    expect(failed.status).toBe(SiteVisitReminderStatus.PENDING);
    expect(failed.failureReason).toContain('rate limit');
    whatsappSend.mockResolvedValueOnce({ provider: 'twilio_whatsapp', providerMessageId: `SM${randomUUID()}`,
      status: 'SENT', rawStatus: 'sent', sentAt: new Date() });
    await siteVisitReminderService.runCycle(now);
    expect(whatsappSend).toHaveBeenCalledTimes(1);
    await siteVisitReminderService.runCycle(new Date(now.getTime() + 60_000));
    const sent = await prisma.siteVisitReminder.findFirstOrThrow({ where: { siteVisitId: visit.id } });
    expect(sent.status).toBe(SiteVisitReminderStatus.SENT);
    expect(sent.attempts).toBe(2);
    expect(await prisma.communication.count({ where: { organizationId, leadId: visit.leadId, status: CommunicationStatus.SENT } })).toBe(1);
  });
});
