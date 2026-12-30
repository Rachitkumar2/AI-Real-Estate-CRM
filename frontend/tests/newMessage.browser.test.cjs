const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

const origin = process.env.CRM_FRONTEND_URL || 'http://localhost:5173';
const buyer = { id: 'buyer', fullName: 'Cedar Buyer', phone: '+919811223366', email: 'cedar@example.test', owner: { name: 'Assigned Agent' } };
const incomplete = { id: 'missing', fullName: 'Missing Contacts', phone: '', email: null };
const foreign = { id: 'foreign', fullName: 'Outside Workspace Buyer' };
const item = (id, channel, body, lead = buyer) => ({
  id, channel, body, lead, kind: 'COMMUNICATION', direction: 'OUTBOUND', status: 'QUEUED',
  conversationKey: `${channel}:${lead.id}`, timestamp: new Date().toISOString(),
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function fixture(browser, role, gmailUnavailable) {
  const page = await browser.newPage({ viewport: { width: role === 'AGENT' ? 390 : 1440, height: 850 } });
  const messages = [item('existing-wa', 'WHATSAPP', 'Earlier WhatsApp message')];
  const requests = [];
  const gate = deferred();
  let nextFailure;
  await page.addInitScript(() => sessionStorage.setItem('estateflow.accessToken', 'new-message-browser-fixture'));
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const channel = searchParams.get('channel');
    const leadId = searchParams.get('leadId');
    let data;
    if (pathname.endsWith('/auth/me')) data = { id: role.toLowerCase(), name: 'Inbox Tester', role };
    else if (pathname.endsWith('/capabilities')) {
      data = {
        whatsappConfigured: true, smsConfigured: true, gmailConfigured: true, gmailConnected: !gmailUnavailable,
        gmailStatusUnavailable: gmailUnavailable,
      };
    } else if (pathname.endsWith('/leads')) {
      const search = searchParams.get('search').toLowerCase();
      data = [buyer, incomplete].filter((lead) => !search || lead.fullName.toLowerCase().includes(search)
        || lead.email?.includes(search) || (search.replace(/\D/g, '') && lead.phone.includes(search.replace(/\D/g, ''))));
    } else if (pathname.endsWith(`/leads/${buyer.id}`)) data = buyer;
    else if (pathname.endsWith(`/leads/${foreign.id}`)) {
      return route.fulfill({ status: 404, json: { error: { message: 'Lead not found' } } });
    } else if (pathname.endsWith('/inbox')) {
      const byConversation = new Map();
      for (const entry of messages) {
        if ((channel === 'ALL' || channel === entry.channel) && (!leadId || entry.lead.id === leadId)) {
          byConversation.set(entry.conversationKey, entry);
        }
      }
      data = [...byConversation.values()];
    } else if (pathname.endsWith(`/communications/lead/${buyer.id}`)) {
      data = messages.filter((entry) => entry.channel === channel);
    } else if (pathname.endsWith('/send')) {
      const message = request.postDataJSON();
      const destination = pathname.split('/').at(-2).toUpperCase();
      requests.push({ channel: destination, ...message });
      const failure = nextFailure;
      nextFailure = undefined;
      if (role === 'MANAGER' && requests.length === 1) await gate.promise;
      if (failure === 'http') return route.fulfill({ status: 502, json: { error: { message: 'Provider did not accept the message' } } });
      data = item(`message-${requests.length}`, destination, message.body);
      if (failure === 'status') data.status = 'FAILED';
      if (destination === 'EMAIL') data.status = 'SENT';
      messages.push(data);
    } else return route.abort();
    await route.fulfill({ json: { success: true, data } });
  });
  return { page, requests, release: gate.resolve, failNext: (failure) => { nextFailure = failure; } };
}

async function openDialog(page, target = page.locator('header').filter({ has: page.getByRole('heading', { name: 'Communication Inbox' }) })) {
  await target.getByRole('button', { name: 'New Message', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New Message' });
  await dialog.getByRole('searchbox', { name: 'Search leads' }).waitFor();
  return dialog;
}

async function chooseLead(dialog, query, name = buyer.fullName) {
  await dialog.getByRole('searchbox', { name: 'Search leads' }).fill(query);
  const match = dialog.getByRole('button', { name: new RegExp(name) });
  await match.click();
}

async function assertOpened(page, channel, body) {
  await page.waitForURL(`**/inbox?channel=${channel}&leadId=${buyer.id}`);
  const history = page.getByRole('region', { name: 'Conversation history' });
  await history.getByText(body, { exact: true }).waitFor();
  const list = page.getByRole('region', { name: 'Conversations', exact: true });
  await list.getByRole('button', { name: /Cedar Buyer/, pressed: true }).waitFor();
  assert.equal(await list.locator('button:has(time)').count(), 1);
  return history;
}

async function testManager(browser) {
  const { page, requests, release, failNext } = await fixture(browser, 'MANAGER', false);
  try {
    await page.goto(`${origin}/inbox`, { waitUntil: 'domcontentloaded' });
    let dialog = await openDialog(page);
    const buyerResult = dialog.getByRole('button', { name: /Cedar Buyer.*Assigned to Assigned Agent/ });
    await buyerResult.waitFor();
    assert.match(await buyerResult.innerText(), /\+919811223366/);
    assert.match(await buyerResult.innerText(), /cedar@example\.test/);
    await chooseLead(dialog, '98112-23366');
    await dialog.getByLabel('Channel', { exact: true }).selectOption('WHATSAPP');
    await dialog.getByText(`Recipient phone · ${buyer.phone}`).waitFor();
    const message = dialog.getByLabel('Message', { exact: true });
    await message.fill('WhatsApp from New Message');
    assert.equal(requests.length, 0);
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await dialog.getByRole('button', { name: 'Sending…', exact: true }).waitFor();
    assert.ok(await dialog.getByRole('button', { name: 'Close new message' }).isDisabled());
    await dialog.locator('form').evaluate((form) => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await page.keyboard.press('Escape');
    assert.ok(await dialog.isVisible());
    release();
    const history = await assertOpened(page, 'WHATSAPP', 'WhatsApp from New Message');
    await history.getByText('Earlier WhatsApp message').waitFor();
    assert.deepEqual(requests, [{ channel: 'WHATSAPP', leadId: buyer.id, body: 'WhatsApp from New Message' }]);
    await page.getByText('Message submitted. Check the timeline for delivery status.').waitFor();

    dialog = await openDialog(page);
    await chooseLead(dialog, 'cedar@example.test');
    await dialog.getByLabel('Channel', { exact: true }).selectOption('EMAIL');
    assert.equal(await dialog.getByLabel('Recipient email').inputValue(), buyer.email);
    assert.equal(await dialog.getByLabel('Recipient email').getAttribute('readonly'), '');
    await dialog.getByLabel('Message', { exact: true }).fill('Email body');
    assert.ok(await dialog.getByRole('button', { name: 'Send', exact: true }).isDisabled());
    await dialog.getByLabel('Subject', { exact: true }).fill('Email subject');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await assertOpened(page, 'EMAIL', 'Email body');
    assert.deepEqual(requests.at(-1), { channel: 'EMAIL', leadId: buyer.id, to: buyer.email, subject: 'Email subject', body: 'Email body' });

    dialog = await openDialog(page);
    await chooseLead(dialog, 'Missing Contacts', incomplete.fullName);
    await dialog.getByText('Add an email address to this lead.').waitFor();
    await dialog.getByLabel('Subject', { exact: true }).fill('Required subject');
    await dialog.getByLabel('Message', { exact: true }).fill('Blocked message');
    assert.ok(await dialog.getByRole('button', { name: 'Send', exact: true }).isDisabled());
    await dialog.getByLabel('Channel', { exact: true }).selectOption('SMS');
    await dialog.getByLabel('Message', { exact: true }).fill('Blocked SMS');
    await dialog.getByText('Add a phone number to this lead.').waitFor();
    assert.ok(await dialog.getByRole('button', { name: 'Send', exact: true }).isDisabled());
    await dialog.getByRole('button', { name: 'Change lead' }).click();
    await chooseLead(dialog, 'Cedar');
    await dialog.getByLabel('Message', { exact: true }).fill('SMS with provider errors');
    failNext('http');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await dialog.getByRole('alert').getByText('Provider did not accept the message').waitFor();
    assert.equal(await dialog.getByLabel('Message', { exact: true }).inputValue(), 'SMS with provider errors');
    failNext('status');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await dialog.getByRole('alert').getByText('SMS reported that the message failed.').waitFor();
    assert.equal(await dialog.getByRole('status').count(), 0);
    assert.equal(new URL(page.url()).searchParams.get('channel'), 'EMAIL');
  } finally {
    release();
    await page.close();
  }
}

async function testAgent(browser) {
  const { page, requests } = await fixture(browser, 'AGENT', true);
  try {
    await page.goto(`${origin}/inbox?channel=SMS`, { waitUntil: 'domcontentloaded' });
    const centre = page.getByRole('region', { name: 'Selected conversation' });
    await centre.getByText('No conversations', { exact: true }).waitFor();
    const dialog = await openDialog(page, centre);
    await dialog.getByRole('searchbox', { name: 'Search leads' }).fill(foreign.fullName);
    await dialog.getByText('No matching leads.').waitFor();
    await chooseLead(dialog, 'cedar');
    await dialog.getByLabel('Channel', { exact: true }).selectOption('EMAIL');
    await dialog.getByText('Gmail connection status is unavailable. Refresh and try again.').waitFor();
    assert.ok(await dialog.getByRole('button', { name: 'Send', exact: true }).isDisabled());
    await dialog.getByLabel('Channel', { exact: true }).selectOption('SMS');
    await dialog.getByLabel('Message', { exact: true }).fill('SMS with Gmail unavailable');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await assertOpened(page, 'SMS', 'SMS with Gmail unavailable');
    assert.deepEqual(requests, [{ channel: 'SMS', leadId: buyer.id, body: 'SMS with Gmail unavailable' }]);
    await page.getByText('Gmail: Status unavailable').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  } finally {
    await page.close();
  }
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
  try {
    await testManager(browser);
    await testAgent(browser);
    console.log('New Message browser regression passed for Manager and Agent, all channels, contact validation, duplicate protection, conversation reuse and provider failures.');
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
