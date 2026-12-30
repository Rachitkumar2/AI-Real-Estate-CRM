const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

const origin = process.env.CRM_FRONTEND_URL || 'http://localhost:5173';
const leadId = '12c57841-aef1-45e7-a5c2-4c8c9648fadb';
const profile = {
  id: leadId, fullName: 'Customer 360 Test Lead', phone: '+919876543210', email: 'lead@example.test',
  stage: 'QUALIFIED', priority: 'HIGH', source: 'REFERRAL', owner: { name: 'Assigned Agent' }, leadScore: 72,
  currency: 'INR', maxBudget: 9000000, location: 'Rajpur Road', propertyType: 'APARTMENT', intent: 'BUY',
  timeframe: 'Within 3 months', preferences: { parking: true }, tags: ['Follow-up'], createdAt: '2025-12-01T08:00:00Z',
};
const property = {
  id: '5ca7111e-01c0-4c3b-9acc-57e91e88d88d', title: 'Garden Residence', location: 'Rajpur Road',
  propertyType: 'APARTMENT', price: 8500000, currency: 'INR', brochureUrl: 'https://example.test/brochure.pdf',
};
const whatsapp = {
  id: 'wa-1', kind: 'COMMUNICATION', channel: 'WHATSAPP', lead: profile, body: 'Existing WhatsApp history',
  direction: 'INBOUND', timestamp: '2025-12-08T08:00:00Z',
};
const email = {
  ...whatsapp, id: 'email-1', channel: 'EMAIL', direction: 'OUTBOUND', body: 'Existing outbound email history',
};
const aiActions = {
  summary: 'SUMMARY', 'extract-requirements': 'REQUIREMENT_EXTRACTION', 'next-action': 'NEXT_ACTION',
  'suggest-task': 'SUGGESTED_TASK', 'match-properties': 'PROPERTY_MATCH', 'suggest-reply': 'SUGGESTED_REPLY',
};

async function openFixture(browser, role, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const lead = { ...profile };
  const calls = [];
  const sends = [];
  const aiRequests = [];
  const insights = [];
  const timeline = Array.from({ length: 8 }, (_, index) => ({
    kind: 'ACTIVITY', timestamp: `2025-12-0${8 - index}T08:00:00Z`,
    data: { id: `activity-${index}`, type: 'NOTE', title: `CRM note ${index + 1}` },
  }));
  await page.addInitScript(() => sessionStorage.setItem('estateflow.accessToken', 'customer360-fixture'));
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const payload = request.postDataJSON();
    const channel = searchParams.get('channel');
    let data;
    if (pathname.endsWith('/auth/me')) data = { id: 'user', name: role, role };
    else if (pathname.endsWith(`/leads/${leadId}`)) data = lead;
    else if (pathname.endsWith(`/leads/${leadId}/consent`)) {
      data = Object.fromEntries(['WHATSAPP', 'SMS', 'EMAIL', 'CALL'].map((channel) => [channel, { allowed: true, updatedAt: '2025-12-01T08:00:00Z' }]));
    } else if (pathname.endsWith('/settings/users')) data = [{ id: 'assigned-agent', name: 'Assigned Agent', role: 'AGENT', isActive: true }];
    else if (pathname.endsWith('/timeline')) data = timeline;
    else if (pathname.endsWith('/notes')) {
      data = { id: payload.meetingAt ? 'new-meeting' : 'new-note', type: 'NOTE', title: payload.title, description: payload.description,
        ...(payload.meetingAt ? { metadata: { activityKind: 'MEETING', meetingAt: payload.meetingAt } } : {}) };
      timeline.unshift({ kind: 'ACTIVITY', timestamp: payload.meetingAt || '2025-12-09T08:00:00Z', data });
    } else if (pathname.endsWith('/stage')) {
      assert.equal(pathname, `/api/v1/leads/${leadId}/stage`);
      lead.stage = payload.stage;
      lead.lostReason = payload.reason;
      data = lead;
    } else if (pathname.endsWith(`/leads/${leadId}/properties`)) data = [];
    else if (pathname.endsWith(`/properties/match/${leadId}`)) data = { matches: [{ property, reasons: ['Within budget'] }] };
    else if (pathname.endsWith('/ai/insights')) data = insights;
    else if (pathname.includes('/ai/leads/')) {
      const action = pathname.split('/').at(-1);
      const type = aiActions[action];
      assert.ok(type, `Unexpected AI action: ${action}`);
      aiRequests.push(action);
      const output = action === 'suggest-reply' ? { channel: payload.channel, draftMessage: 'AI draft for review', subject: 'Following up' } : {};
      data = { id: action, type, output, reviewStatus: 'REJECTED', createdAt: '2025-12-09T08:00:00Z' };
      insights.unshift(data);
    } else if (pathname.endsWith('/communications/capabilities')) {
      data = { whatsappConfigured: true, smsConfigured: true, exotelConfigured: true, gmailConfigured: true, gmailConnected: true };
    } else if (pathname.endsWith('/communications/inbox')) {
      assert.equal(searchParams.get('leadId'), leadId);
      data = [whatsapp, email].filter((item) => item.channel === channel);
    } else if (pathname.endsWith(`/communications/lead/${leadId}`)) data = [whatsapp, email].filter((item) => item.channel === channel);
    else if (pathname.endsWith('/calls')) {
      calls.push(payload);
      data = { status: 'INITIATED' };
    } else if (pathname.endsWith('/send')) {
      sends.push({ pathname, payload });
      data = { status: pathname.includes('/email/') ? 'SENT' : 'QUEUED' };
    } else throw new Error(`Unexpected request ${pathname}`);
    await route.fulfill({ json: { success: true, data } });
  });
  return { page, calls, sends, aiRequests };
}

async function openLead(page, id = leadId, name = profile.fullName) {
  await page.goto(`${origin}/leads/${id}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name, exact: true }).waitFor();
  await page.getByRole('link', { name: 'Back to leads' }).waitFor();
  await page.locator('#lead-overview').getByRole('heading', { name, exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Customer 360 overflows horizontally');
  const heading = await page.getByRole('heading', { name: 'Lead details', level: 1 }).boundingBox();
  assert.ok(heading.y + heading.height < 350, 'Page heading should appear near the top');
}

async function assertInbox(page, channel, id = leadId, name = profile.fullName) {
  await page.waitForURL(`**/inbox?channel=${channel}&leadId=${id}`);
  await page.getByRole('group', { name: 'Filter by channel' }).getByRole('button', {
    name: { WHATSAPP: 'WhatsApp', SMS: 'SMS', EMAIL: 'Email', CALL: 'Calls' }[channel], exact: true, pressed: true,
  }).waitFor();
  const centre = page.getByRole('region', { name: 'Selected conversation' });
  await centre.getByRole('heading', { name, exact: true }).waitFor();
  return centre;
}

async function testFixtures(browser) {
  const { page, sends, calls, aiRequests } = await openFixture(browser, 'MANAGER', 1440);
  try {
    await openLead(page);
    const contact = page.getByRole('navigation', { name: 'Contact customer' });
    assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).count(), 0);
    assert.equal(await page.getByLabel('Message', { exact: true }).count(), 0);
    assert.deepEqual(aiRequests, []);
    const list = page.getByRole('list', { name: 'Lead activity, newest first' });
    await list.getByText('CRM note 1').waitFor();
    assert.equal(await list.getByRole('listitem').count(), 5);
    await page.getByRole('button', { name: 'Show more activity' }).click();
    await list.getByText('CRM note 8').waitFor();
    assert.equal(await list.getByRole('listitem').count(), 8);
    const timestamps = await list.locator('time').evaluateAll((times) => times.map((time) => time.dateTime));
    assert.deepEqual(timestamps, [...timestamps].sort().reverse());
    await page.getByRole('button', { name: 'Show less' }).click();
    await page.getByText('Write a note', { exact: true }).click();
    await page.getByLabel('Agent note', { exact: true }).fill('New activity from Customer 360');
    await page.getByRole('button', { name: 'Add note', exact: true }).click();
    await list.getByText('New activity from Customer 360').waitFor();

    await page.getByText('Log a meeting', { exact: true }).click();
    await page.getByLabel('Meeting date and time (device time)').fill('2025-12-10T10:00');
    await page.getByLabel('Meeting notes').fill('Agreed to review floor plans');
    await page.getByRole('button', { name: 'Log meeting', exact: true }).click();
    await list.getByText('Agreed to review floor plans').waitFor();

    const stage = page.getByRole('region', { name: 'Lead lifecycle' }).getByRole('combobox');
    await stage.selectOption('BOOKED');
    await page.getByRole('button', { name: 'Save stage' }).click();
    await page.getByText('Lead stage updated.').waitFor();
    assert.equal(await stage.inputValue(), 'BOOKED');
    await stage.selectOption('LOST');
    assert.ok(await page.getByRole('button', { name: 'Save stage' }).isDisabled());
    await page.getByLabel('Reason for marking lost').fill('Customer changed plans');
    await page.getByRole('button', { name: 'Save stage' }).click();
    await page.getByText('Lost reason · Customer changed plans').waitFor();

    await contact.getByRole('link', { name: 'WhatsApp' }).click();
    let centre = await assertInbox(page, 'WHATSAPP');
    await centre.getByText(whatsapp.body, { exact: true }).waitFor();
    await page.getByRole('region', { name: 'Conversations', exact: true }).getByRole('button', { pressed: true, name: /Customer 360 Test Lead/ }).waitFor();
    assert.deepEqual(sends, []);
    await page.getByRole('link', { name: 'Open Customer 360' }).click();
    await contact.getByRole('link', { name: 'SMS' }).click();
    centre = await assertInbox(page, 'SMS');
    await centre.getByText('No history in this channel').waitFor();
    await centre.getByLabel('Message', { exact: true }).fill('A new SMS');
    await centre.getByRole('button', { name: 'Send', exact: true }).click();
    await centre.getByText('Message submitted. Check the timeline for delivery status.').waitFor();
    assert.deepEqual(sends[0], { pathname: '/api/v1/communications/sms/send', payload: { leadId, body: 'A new SMS' } });
    await page.getByRole('link', { name: 'Open Customer 360' }).click();
    await contact.getByRole('link', { name: 'Email' }).click();
    centre = await assertInbox(page, 'EMAIL');
    await centre.getByText(email.body, { exact: true }).waitFor();
    assert.equal(await centre.getByLabel('Recipient email').inputValue(), profile.email);
    await page.getByRole('link', { name: 'Open Customer 360' }).click();
    await contact.getByRole('link', { name: 'Call customer' }).click();
    centre = await assertInbox(page, 'CALL');
    assert.deepEqual(calls, []);
    await centre.getByRole('button', { name: 'Start call' }).click();
    await centre.getByText('Call status · Initiated').waitFor();
    assert.deepEqual(calls, [{ leadId, record: false }]);

    await page.getByRole('link', { name: 'Open Customer 360' }).click();
    await page.locator('#lead-properties summary').click();
    await page.getByRole('link', { name: 'Email property' }).click();
    centre = await assertInbox(page, 'EMAIL');
    assert.equal(await centre.getByLabel('Subject', { exact: true }).inputValue(), property.title);
    await centre.getByRole('button', { name: 'Send', exact: true }).click();
    await centre.getByText('Email sent.').waitFor();
    assert.equal(sends.at(-1).payload.propertyId, property.id);

    await page.getByRole('link', { name: 'Open Customer 360' }).click();
    for (const title of ['Summarize', 'Extract Requirements', 'Next Action', 'Suggest Task', 'AI Match Properties']) {
      const action = page.getByRole('button', { name: title, exact: true });
      await action.click();
      await action.waitFor();
    }
    await page.getByText('AI Suggested Reply', { exact: true }).click();
    await page.getByLabel('Reply channel').selectOption('EMAIL');
    await page.getByRole('button', { name: 'Draft Reply', exact: true }).click();
    await page.getByText('AI draft for review', { exact: true }).waitFor();
    assert.deepEqual(aiRequests, Object.keys(aiActions));
    assert.equal(sends.length, 2);
    await page.getByRole('link', { name: 'Review draft in Inbox' }).click();
    centre = await assertInbox(page, 'EMAIL');
    assert.equal(await centre.getByLabel('Message', { exact: true }).inputValue(), 'AI draft for review');
    await centre.getByLabel('Message', { exact: true }).fill('Reviewed and edited draft');
    await centre.getByRole('button', { name: 'Send', exact: true }).click();
    await centre.getByText('Email sent.').waitFor();
    assert.equal(sends.at(-1).payload.body, 'Reviewed and edited draft');
    assert.equal(sends.at(-1).payload.propertyId, undefined);
  } finally {
    await page.close();
  }

  for (const width of [820, 390]) {
    const { page: agent } = await openFixture(browser, 'AGENT', width);
    try {
      await openLead(agent);
      await agent.getByRole('link', { name: 'Activity', exact: true }).click();
      await agent.getByRole('heading', { name: 'Activity timeline' }).waitFor();
      await agent.getByRole('navigation', { name: 'Contact customer' }).getByRole('link', { name: 'SMS' }).click();
      await assertInbox(agent, 'SMS');
    } finally {
      await agent.close();
    }
  }
}

async function testLiveAccounts(browser, api, password) {
  const accounts = [
    ['manager@horizon.test', 'MANAGER', 'Priya Mehta'],
    ['agent.b@horizon.test', 'AGENT', 'Kabir Malhotra'],
  ];
  for (const [email, role, name] of accounts) {
    const login = await fetch(`${api}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200, `${role} login`);
    const { data: auth } = await login.json();
    assert.equal(auth.user.role, role);
    const leads = await fetch(`${api}/leads?search=${encodeURIComponent(name)}`, { headers: { Authorization: `Bearer ${auth.accessToken}` } });
    assert.equal(leads.status, 200);
    const { data } = await leads.json();
    const lead = data.find((candidate) => candidate.fullName === name);
    assert.ok(lead, `Expected seeded lead for ${role}`);
    if (role === 'AGENT') assert.equal(lead.ownerId, auth.user.id);
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      try {
        await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
        await page.addInitScript(({ accessToken }) => sessionStorage.setItem('estateflow.accessToken', accessToken), auth);
        await openLead(page, lead.id, name);
        await page.getByRole('navigation', { name: 'Contact customer' }).getByRole('link', { name: 'WhatsApp' }).click();
        await assertInbox(page, 'WHATSAPP', lead.id, name);
      } finally {
        await page.close();
      }
    }
  }
  console.log('Live API smoke passed with Manager and assigned Agent accounts on desktop and mobile.');
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
  try {
    await testFixtures(browser);
    console.log('Customer 360 browser regression passed: responsive role views, timeline, lifecycle, contact handoffs, calls, drafts and manual sending.');
    if (process.env.CRM_LIVE_API_URL && process.env.CRM_TEST_PASSWORD) {
      await testLiveAccounts(browser, process.env.CRM_LIVE_API_URL, process.env.CRM_TEST_PASSWORD);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
