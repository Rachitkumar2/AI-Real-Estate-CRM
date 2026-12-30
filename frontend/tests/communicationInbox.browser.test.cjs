const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

const origin = process.env.CRM_FRONTEND_URL || 'http://localhost:5173';
const lead = { id: 'same-lead', fullName: 'Shared Customer', email: 'lead@example.test', phone: '+12025550175' };
const otherLead = { id: 'other-lead', fullName: 'Foreign History Row' };

function item(channel, id, body, time, contact = lead) {
  return { channel, id, body, lead: contact, direction: channel === 'EMAIL' ? 'OUTBOUND' : 'INBOUND', conversationKey: `${channel}:${contact.id}`,
    kind: channel === 'CALL' || channel === 'ACTIVITY' ? channel : 'COMMUNICATION', timestamp: `2026-12-30T12:0${time}:00Z` };
}

const wa = item('WHATSAPP', 'wa-1', 'Only WhatsApp message', 5);
const sms = item('SMS', 'sms-1', 'Only SMS message', 4);
const email = item('EMAIL', 'email-1', 'Only email message', 3);
const call = item('CALL', 'call-1', 'Only phone call record', 2);
const activity = item('ACTIVITY', 'activity-1', 'Only CRM note', 1);
const foreignEmail = item('EMAIL', 'foreign-email-1', 'Another lead’s email', 0, otherLead);
const allItems = [wa, sms, email, call, activity];

function deferred() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
  const page = await browser.newPage();
  const capabilities = { whatsappConfigured: true, smsConfigured: true, gmailConfigured: true, gmailConnected: true };
  const requestedHistory = [];
  const sends = [];
  let smsExists = false;
  let paused;
  const gates = [];

  function pauseNext(kind, channel) {
    const gate = { kind, channel, started: deferred(), release: deferred(), finished: deferred() };
    gates.push(gate);
    paused = gate;
    return gate;
  }

  try {
    await page.addInitScript(() => sessionStorage.setItem('estateflow.accessToken', 'browser-fixture-only'));
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const channel = url.searchParams.get('channel');
      const { pathname } = url;
      let kind;
      let data;
      if (pathname.endsWith('/auth/me')) data = { id: 'manager', name: 'Inbox Tester', role: 'MANAGER' };
      else if (pathname.endsWith('/capabilities')) data = capabilities;
      else if (pathname.endsWith('/inbox')) {
        kind = 'list';
        // Simulate a response containing stale rows alongside rows for the requested channel.
        data = channel === 'SMS' ? (smsExists ? [wa, sms] : [wa]) : channel === 'EMAIL' ? [wa, email]
          : channel === 'WHATSAPP' ? [wa] : channel === 'CALL' ? [call, wa]
            : channel === 'ACTIVITY' ? [activity, wa] : allItems;
      } else if (pathname.endsWith(`/lead/${lead.id}`)) {
        kind = 'history';
        requestedHistory.push(channel);
        data = [...allItems, foreignEmail];
      } else if (pathname.endsWith('/send')) {
        sends.push(pathname);
        data = { status: pathname.includes('/email/') ? 'SENT' : 'QUEUED' };
      } else return route.abort();

      const gate = paused && paused.kind === kind && paused.channel === channel ? paused : undefined;
      if (gate) {
        paused = undefined;
        gate.started.resolve();
        await gate.release.promise;
      }
      try { await route.fulfill({ json: { success: true, data } }); }
      catch (error) { if (!gate) throw error; }
      finally { gate?.finished.resolve(); }
    });

    await page.goto(`${origin}/communications?gmail=connected`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL(`${origin}/inbox`);
    await page.getByRole('status').filter({ hasText: 'Gmail connected successfully.' }).waitFor();

    await page.goto(`${origin}/inbox?channel=EMAIL&gmail=error`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL(`${origin}/inbox?channel=EMAIL`);
    await page.getByRole('alert').filter({ hasText: 'Gmail connection failed. Please try connecting again.' }).waitFor();
    await page.getByRole('group', { name: 'Filter by channel' }).getByRole('button', { name: 'Email', exact: true, pressed: true }).waitFor();

    await page.goto(`${origin}/inbox`, { waitUntil: 'domcontentloaded' });
    const list = page.getByRole('region', { name: 'Conversations', exact: true });
    const centre = page.getByRole('region', { name: 'Selected conversation', exact: true });
    const history = centre.getByRole('region', { name: 'Conversation history', exact: true });
    const tabs = page.getByRole('group', { name: 'Filter by channel' });
    const tab = (label) => tabs.getByRole('button', { name: label, exact: true }).click();
    const rows = list.locator('button:has(time)');
    const assertConversation = async (expected) => {
      await history.getByText(expected.body, { exact: true }).waitFor();
      assert.equal(await history.getByRole('article').count(), 1);
      assert.equal(await centre.getByText(foreignEmail.body, { exact: true }).count(), 0);
      for (const other of allItems.filter((entry) => entry !== expected)) {
        assert.equal(await centre.getByText(other.body, { exact: true }).count(), 0);
      }
      assert.equal(await rows.count(), 1);
      assert.equal(await rows.first().getAttribute('aria-pressed'), 'true');
    };

    await tab('WhatsApp');
    await assertConversation(wa);
    await centre.getByLabel('Message', { exact: true }).fill('WhatsApp-only draft');
    await tab('SMS');
    assert.equal(await centre.getByText(wa.body, { exact: true }).count(), 0);
    await centre.getByText('No conversations', { exact: true }).waitFor();
    await list.getByText('There are no records in this channel.', { exact: true }).waitFor();
    assert.equal(await history.count(), 0);
    assert.equal(await centre.getByRole('button', { name: 'Send', exact: true }).count(), 0);
    assert.equal(await page.getByRole('link', { name: 'Open Customer 360' }).count(), 0);
    await tab('Email');
    await assertConversation(email);
    await centre.getByLabel('Subject', { exact: true }).fill('Email composer fixture');
    await centre.getByLabel('Message', { exact: true }).fill('The Email tab must use the Gmail send endpoint.');
    await centre.getByRole('button', { name: 'Send', exact: true }).click();
    await centre.getByText('Email sent.', { exact: true }).waitFor();
    assert.deepEqual(sends, ['/api/v1/communications/email/send']);

    smsExists = true;
    await tab('SMS');
    await assertConversation(sms);
    assert.equal(await centre.getByLabel('Subject', { exact: true }).count(), 0);
    assert.equal(await centre.getByLabel('Message', { exact: true }).inputValue(), '');
    await centre.getByLabel('Message', { exact: true }).fill('SMS composer fixture');
    await centre.getByRole('button', { name: 'Send', exact: true }).click();
    await centre.getByText('Message submitted. Check the timeline for delivery status.', { exact: true }).waitFor();
    assert.deepEqual(sends, ['/api/v1/communications/email/send', '/api/v1/communications/sms/send']);
    const lateHistory = pauseNext('history', 'WHATSAPP');
    const historyRequest = page.waitForRequest((request) => request.url().includes(`/lead/${lead.id}?channel=WHATSAPP`));
    await tab('WhatsApp');
    await historyRequest;
    await lateHistory.started.promise;
    assert.equal(await centre.getByText(sms.body, { exact: true }).count(), 0);
    const lateList = pauseNext('list', 'SMS');
    const listRequest = page.waitForRequest((request) => request.url().includes('/inbox?channel=SMS'));
    await tab('SMS');
    await listRequest;
    await lateList.started.promise;
    await tab('Email');
    await assertConversation(email);
    lateHistory.release.resolve();
    lateList.release.resolve();
    await Promise.all([lateHistory.finished.promise, lateList.finished.promise]);
    await assertConversation(email);

    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await assertConversation(email);
    await tab('WhatsApp');
    await assertConversation(wa);
    assert.equal(await centre.getByLabel('Message', { exact: true }).inputValue(), '');
    await centre.getByLabel('Message', { exact: true }).fill('WhatsApp composer fixture');
    await centre.getByRole('button', { name: 'Send', exact: true }).click();
    await centre.getByText('Message submitted. Check the timeline for delivery status.', { exact: true }).waitFor();
    assert.equal(sends.at(-1), '/api/v1/communications/whatsapp/send');
    await tab('Calls');
    await assertConversation(call);
    await tab('Activities');
    await assertConversation(activity);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await tabs.getByRole('button', { name: 'All', exact: true, pressed: true }).waitFor();
    await history.getByText(wa.body, { exact: true }).waitFor();
    assert.equal(await rows.count(), 5);
    assert.equal(await history.getByRole('article').count(), 1);
    assert.ok(requestedHistory.every(Boolean), 'The Inbox must never request history by lead ID alone');
    console.log('Browser regression passed: scoped lists, empty SMS, mixed Email payload, same-lead histories, delayed responses, composer, and refresh.');
  } finally {
    gates.forEach((gate) => gate.release.resolve());
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
