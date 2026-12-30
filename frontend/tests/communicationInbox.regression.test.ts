import assert from 'node:assert/strict';
import { conversationHistory, conversationKey, inboxConversations, retainSelectedConversation, shouldScrollToLatest } from '../src/utils/communicationHistory';
import type { CommunicationEvent } from '../src/types/api';

const apiBaseUrl = process.env.CRM_API_BASE_URL || 'http://localhost:5000/api/v1';

const main = async () => {
  const loginResponse = await fetch(`${apiBaseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'manager@horizon.test', password: 'Password@123' }),
  });
  assert.equal(loginResponse.status, 200, 'manager login should work against the local API');
  const login = await loginResponse.json() as { data: { accessToken: string } };
  const headers = { Authorization: `Bearer ${login.data.accessToken}` };

  const leadsResponse = await fetch(`${apiBaseUrl}/leads?search=Priya%20Mehta&limit=100`, { headers });
  assert.equal(leadsResponse.status, 200, 'Test Lead should be available');
  const leads = await leadsResponse.json() as { data: Array<{ id: string }> };
  assert.ok(leads.data[0], 'Seeded Priya lead must exist for the inbox regression');

  const historyResponse = await fetch(`${apiBaseUrl}/communications/lead/${leads.data[0].id}`, { headers });
  assert.equal(historyResponse.status, 200, 'lead communication history should load');
  const historyEnvelope = await historyResponse.json() as { data: CommunicationEvent[] };
  const history = historyEnvelope.data;
  assert.ok(history.every((event) => event.kind === 'COMMUNICATION' && ['WHATSAPP', 'SMS', 'EMAIL'].includes(event.channel)), 'lead history must contain messages only');
  for (let index = 1; index < history.length; index += 1) assert.ok(new Date(history[index - 1].timestamp).getTime() <= new Date(history[index].timestamp).getTime(), 'central messages must be oldest first');

  const activitiesResponse = await fetch(`${apiBaseUrl}/communications/inbox?channel=ACTIVITY&page=1&limit=100`, { headers });
  assert.equal(activitiesResponse.status, 200, 'dedicated Activities tab should load');
  const activitiesEnvelope = await activitiesResponse.json() as { data: CommunicationEvent[] };
  assert.ok(activitiesEnvelope.data.every((event) => event.kind === 'ACTIVITY' && !['WHATSAPP', 'SMS', 'EMAIL', 'CALL'].includes(event.type ?? '')));

  const visible = conversationHistory(history);
  assert.equal(visible.some((event) => event.kind === 'ACTIVITY'), false, 'central conversation must contain messages only');
  assert.equal(visible.filter((event) => event.kind === 'COMMUNICATION' && event.channel === 'WHATSAPP').length, history.filter((event) => event.kind === 'COMMUNICATION' && event.channel === 'WHATSAPP').length);
  const whatsappResponse = await fetch(`${apiBaseUrl}/communications/lead/${leads.data[0].id}?channel=WHATSAPP`, { headers });
  assert.equal(whatsappResponse.status, 200);
  const whatsapp = await whatsappResponse.json() as { data: CommunicationEvent[] };
  assert.ok(whatsapp.data.length && whatsapp.data.every((event) => event.channel === 'WHATSAPP'));
  assert.deepEqual(conversationHistory([...whatsapp.data, ...whatsapp.data], 'WHATSAPP'), whatsapp.data);

  const messageChannels = ['WHATSAPP', 'SMS', 'EMAIL'] as const;
  for (const channel of messageChannels) {
    const scoped = await fetch(`${apiBaseUrl}/communications/lead/${leads.data[0].id}?channel=${channel}`, { headers });
    assert.equal(scoped.status, 200);
    const { data } = await scoped.json() as { data: CommunicationEvent[] };
    assert.deepEqual(data, conversationHistory(history, channel, leads.data[0].id));
    if (process.env.CRM_EXPECT_ALL_MESSAGE_CHANNELS === '1') assert.ok(data.length, `Expected fixture history for ${channel}`);
    const list = await fetch(`${apiBaseUrl}/communications/inbox?channel=${channel}&leadId=${leads.data[0].id}`, { headers });
    assert.equal(list.status, 200);
    const { data: rows } = await list.json() as { data: CommunicationEvent[] };
    const eligible = inboxConversations(rows, channel);
    assert.deepEqual(rows, eligible);
    assert.equal(eligible.length, data.length ? 1 : 0);
    if (eligible.length) assert.equal(conversationKey(eligible[0]), `${channel}:${leads.data[0].id}`);
  }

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
  const sameLead = messageChannels.map((channel) => ({ ...whatsapp.data[0], id: channel, channel }));
  assert.deepEqual(inboxConversations([sameLead[0]], 'SMS'), [], 'A stale WhatsApp summary cannot select an SMS conversation');
  assert.deepEqual(inboxConversations(sameLead, 'EMAIL'), [sameLead[2]], 'Only email summaries can enter an Email view');
  assert.deepEqual(conversationHistory([...sameLead, { ...sameLead[2], id: 'foreign', lead: { id: 'different-lead', fullName: 'Other lead' } }], 'EMAIL', leads.data[0].id), [sameLead[2]]);
  console.log('Frontend inbox regression passed: endpoint and UI scope agree per channel and lead, and stale or foreign rows are excluded.');
};

main().catch((error) => { console.error(error); process.exitCode = 1; });
