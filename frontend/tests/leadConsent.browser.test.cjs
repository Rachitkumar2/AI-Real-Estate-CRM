const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

const origin = process.env.CRM_FRONTEND_URL || 'http://localhost:5173';
const lead = {
  id: '12c57841-aef1-45e7-a5c2-4c8c9648fadb', fullName: 'Consent Test Lead', email: 'updated@example.test',
  phone: '+12025550175', stage: 'NEW', leadScore: 0, priority: 'MEDIUM', createdAt: '2026-12-30T10:00:00Z',
};
const invalidated = {
  id: 'invalidated', channel: 'EMAIL', allowed: false, source: 'CONTACT_CHANGED',
  createdAt: '2026-12-30T10:01:00.000Z', actorName: 'Test Agent',
};

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const history = [invalidated];
  const mutations = [];
  const sends = [];

  try {
    await page.addInitScript(() => sessionStorage.setItem('estateflow.accessToken', 'lead-consent-fixture'));
    await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      let data;
      if (pathname.endsWith('/auth/me')) data = { id: 'agent', name: 'Test Agent', role: 'AGENT' };
      else if (pathname.endsWith(`/leads/${lead.id}`)) data = lead;
      else if (pathname.endsWith(`/leads/${lead.id}/consent`)) {
        if (request.method() === 'PATCH') {
          const payload = request.postDataJSON();
          mutations.push(payload);
          history.unshift({ id: String(mutations.length), channel: 'EMAIL', allowed: payload.EMAIL,
            source: payload.source, createdAt: `2026-12-30T10:0${mutations.length + 1}:00.000Z`, actorName: 'Test Agent' });
          data = { ...lead, consentEmail: payload.EMAIL };
        } else {
          const empty = { allowed: false, updatedAt: null, source: null };
          const { allowed, source, createdAt } = history[0];
          data = { EMAIL: { allowed, source, updatedAt: createdAt }, WHATSAPP: empty, SMS: empty, CALL: empty, history };
        }
      } else if (pathname.endsWith('/communications/capabilities')) data = { gmailConfigured: true, gmailConnected: true };
      else if (pathname.endsWith('/communications/inbox') || pathname.endsWith(`/communications/lead/${lead.id}`)) data = [];
      else if (pathname.endsWith('/communications/email/send')) {
        const payload = request.postDataJSON();
        if (!history[0].allowed) return route.fulfill({ status: 400, json: { success: false, error: { code: 'EMAIL_OPT_OUT', message: 'Lead has not provided current email consent' } } });
        sends.push(payload);
        data = { status: 'SENT' };
      } else if (pathname.endsWith(`/properties/match/${lead.id}`)) data = { matches: [] };
      else if (pathname.endsWith('/timeline') || pathname.endsWith('/properties') || pathname.endsWith('/ai/insights')) data = [];
      else return route.fulfill({ status: 404, json: { success: false } });
      await route.fulfill({ json: { success: true, data } });
    });

    await page.goto(`${origin}/leads/${lead.id}`);
    await page.getByRole('heading', { name: 'Lead details' }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Communication consent', exact: true }).count(), 0);
    await page.getByRole('navigation', { name: 'Contact customer' }).getByRole('link', { name: 'Email' }).click();
    const conversation = page.getByRole('region', { name: 'Selected conversation' });
    const compose = async (message) => {
      await conversation.getByLabel('Subject', { exact: true }).fill('Property update');
      await conversation.getByLabel('Message', { exact: true }).fill(message);
      await conversation.getByRole('button', { name: 'Send', exact: true }).click();
    };
    await compose('First message');
    await conversation.getByText('Lead has not provided current email consent').waitFor();
    await conversation.getByRole('button', { name: 'Record consent for this channel' }).click();
    const panel = page.getByRole('region', { name: 'Communication consent', exact: true });
    await panel.getByText('Fresh consent required after contact change').waitFor();
    await panel.getByText(lead.email, { exact: true }).waitFor();
    const grant = panel.getByRole('button', { name: 'Grant email consent' });
    assert.ok(await grant.isDisabled());
    await panel.getByLabel('Consent source').selectOption('EMAIL_REPLY');
    assert.ok(await grant.isDisabled());
    await panel.getByRole('checkbox').check();
    await grant.click();
    await conversation.getByText('Consent saved. Your draft is ready to send.').waitFor();
    assert.equal(await conversation.getByLabel('Message', { exact: true }).inputValue(), 'First message');
    await conversation.getByRole('button', { name: 'Send', exact: true }).click();
    await conversation.getByText('Email sent.', { exact: true }).waitFor();
    await compose('Second message');
    await conversation.getByText('Email sent.', { exact: true }).waitFor();
    assert.deepEqual(sends.map(({ body }) => body), ['First message', 'Second message']);
    assert.equal(mutations.length, 1);

    await page.getByRole('button', { name: 'Manage contact permissions' }).click();
    await panel.getByText('Consent granted', { exact: true }).waitFor();

    await panel.getByLabel('Consent source').selectOption('PHONE_CONVERSATION');
    await panel.getByRole('button', { name: 'Revoke email consent' }).click();
    await panel.getByText('Email consent revoked.', { exact: true }).waitFor();
    await panel.getByText('No current consent', { exact: true }).waitFor();
    await panel.getByText('Consent history', { exact: true }).click();
    const audit = panel.getByRole('list', { name: 'Consent history, newest first' });
    assert.deepEqual(await audit.getByRole('listitem').getByText(/Email · /).allTextContents(), ['Email · Revoked', 'Email · Granted', 'Email · Invalidated']);
    await audit.getByText('Email reply · Test Agent', { exact: true }).waitFor();
    assert.equal(await audit.locator('time').first().getAttribute('datetime'), '2026-12-30T10:03:00.000Z');
    assert.deepEqual(mutations, [
      { EMAIL: true, source: 'EMAIL_REPLY', expectedContact: lead.email },
      { EMAIL: false, source: 'PHONE_CONVERSATION', expectedContact: lead.email },
    ]);
    console.log('Lead consent browser regression passed.');
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
