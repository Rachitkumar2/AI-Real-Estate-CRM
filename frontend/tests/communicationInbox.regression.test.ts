import assert from 'node:assert/strict';
import { conversationHistory, retainSelectedConversation, shouldScrollToLatest } from '../src/utils/communicationHistory';
import type { CommunicationEvent } from '../src/types/api';

const apiBaseUrl = process.env.CRM_API_BASE_URL || 'http://localhost:5000/api/v1';

const main = async () => {
  const loginResponse = await fetch(`${apiBaseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'manager@apex.test', password: 'Password@123' }),
  });
  assert.equal(loginResponse.status, 200, 'manager login should work against the local API');
  const login = await loginResponse.json() as { data: { accessToken: string } };
  const headers = { Authorization: `Bearer ${login.data.accessToken}` };

  const leadsResponse = await fetch(`${apiBaseUrl}/leads?search=Test%20Lead&limit=100`, { headers });
  assert.equal(leadsResponse.status, 200, 'Test Lead should be available');
  const leads = await leadsResponse.json() as { data: Array<{ id: string }> };
  assert.ok(leads.data[0], 'Test Lead must exist for the inbox regression');

  const historyResponse = await fetch(`${apiBaseUrl}/communications/lead/${leads.data[0].id}`, { headers });
  assert.equal(historyResponse.status, 200, 'lead communication history should load');
  const historyEnvelope = await historyResponse.json() as { data: CommunicationEvent[] };
  const history = historyEnvelope.data;
  assert.ok(history.every((event) => event.kind === 'COMMUNICATION' && ['WHATSAPP', 'SMS', 'EMAIL'].includes(event.channel)), 'lead history must contain messages only');
  for (let index = 1; index < history.length; index += 1) assert.ok(new Date(history[index - 1].timestamp).getTime() <= new Date(history[index].timestamp).getTime(), 'central messages must be oldest first');

  const activitiesResponse = await fetch(`${apiBaseUrl}/communications/inbox?channel=ACTIVITY&page=1&limit=100`, { headers });
  assert.equal(activitiesResponse.status, 200, 'dedicated Activities tab should load');
  const activitiesEnvelope = await activitiesResponse.json() as { data: CommunicationEvent[] };
  const whatsappActivities = activitiesEnvelope.data.filter((event) => event.kind === 'ACTIVITY' && event.type === 'WHATSAPP');
  const linkedWhatsAppActivities = whatsappActivities.filter((event) => event.linkedCommunicationId);
  assert.ok(linkedWhatsAppActivities.some((event) => event.subject === 'WhatsApp message received'));
  assert.ok(linkedWhatsAppActivities.some((event) => event.subject === 'WhatsApp message sent'));

  const visible = conversationHistory(history);
  assert.equal(visible.some((event) => event.kind === 'ACTIVITY'), false, 'central conversation must contain messages only');
  assert.equal(visible.filter((event) => event.kind === 'COMMUNICATION' && event.channel === 'WHATSAPP').length, history.filter((event) => event.kind === 'COMMUNICATION' && event.channel === 'WHATSAPP').length);
  assert.ok(activitiesEnvelope.data.some((event) => event.subject === 'Lead created'), 'Lead created must remain available in Activities');

  const inboxResponse = await fetch(`${apiBaseUrl}/communications/inbox?channel=ALL&page=1&limit=100`, { headers });
  assert.equal(inboxResponse.status, 200, 'inbox summaries should load');
  const inboxEnvelope = await inboxResponse.json() as { data: CommunicationEvent[] };
  const inbox = inboxEnvelope.data;
  assert.ok(inbox.length > 0, 'inbox should contain conversation summaries');
  assert.deepEqual(inbox.map((event) => event.conversationKey).filter(Boolean).length, new Set(inbox.map((event) => event.conversationKey).filter(Boolean)).size, 'conversation keys should be unique');
  for (let index = 1; index < inbox.length; index += 1) assert.ok(new Date(inbox[index - 1].timestamp).getTime() >= new Date(inbox[index].timestamp).getTime(), 'inbox must be newest first');
  const selected = inbox[inbox.length - 1];
  const retained = retainSelectedConversation([...inbox].reverse(), selected);
  assert.equal(retained?.conversationKey, selected.conversationKey, 'selected conversation must survive reordering');
  assert.equal(shouldScrollToLatest(true, false), true, 'opening a conversation should scroll to the latest message');
  assert.equal(shouldScrollToLatest(false, true), true, 'a refresh should remain pinned when already near the bottom');
  assert.equal(shouldScrollToLatest(false, false), false, 'refresh must preserve the view when the user scrolled up');
  console.log('Frontend inbox regression passed: inbound/outbound linked WhatsApp Activities suppressed; Lead created retained.');
};

main().catch((error) => { console.error(error); process.exitCode = 1; });
