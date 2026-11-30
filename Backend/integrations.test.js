const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('./models/User');
const Task = require('./models/Task');
const service = require('./services/integrations');
Object.assign(process.env, { JWT_SECRET: 'integration-test-only', INTEGRATION_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'), APP_BASE_URL: 'http://localhost:5173', GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', GOOGLE_REDIRECT_URI: 'http://localhost:5173/api/integrations/google/callback', TWILIO_ACCOUNT_SID: 'test', TWILIO_AUTH_TOKEN: 'test', TWILIO_WHATSAPP_FROM: '+14155551234', TWILIO_WHATSAPP_CONTENT_SID: 'HXtest' });

test('encrypted tokens round trip, randomize ciphertext and reject tampering', () => {
  const encrypted = service.seal('secret');
  assert.equal(service.unseal(encrypted), 'secret');
  assert.notEqual(service.seal('secret'), encrypted);
  const parts = encrypted.split('.'); parts[2] = Buffer.from('tampered').toString('base64url');
  assert.throws(() => service.unseal(parts.join('.')));
});

test('workers deduplicate sends across concurrency, retries and ambiguous provider failures', async t => {
  const user = { whatsapp: { optedInAt: new Date(), phone: service.seal('+254712345678') } };
  const task = { _id: 'task', user: 'owner', title: 'Due', deadline: new Date(new Date().toISOString().slice(0, 10)) };
  let claimed = false, sends = 0;
  t.mock.method(User, 'findById', async () => user);
  t.mock.method(Task, 'find', () => [task]);
  t.mock.method(Task, 'findOne', async () => task);
  t.mock.method(Task, 'findOneAndUpdate', async (query, update) => {
    assert.equal(query.status.$ne, 'Completed');
    assert.equal(query.completed.$ne, true);
    assert.equal(query.deadline, task.deadline);
    assert.equal(update.$addToSet.whatsappReminderDates, task.deadline.toISOString().slice(0, 10));
    if (claimed) return null;
    claimed = true; return task;
  });
  t.mock.method(global, 'fetch', async () => { sends++; throw new Error('timeout after provider acceptance'); });
  await Promise.all([service.sendDueReminders(), service.sendDueReminders()]);
  await service.sendDueReminders();
  assert.equal(sends, 1);
  claimed = false; user.whatsapp.optedInAt = null;
  await service.sendDueReminders();
  assert.equal(claimed, false);
  assert.equal(sends, 1);
});

test('calendar create recovers conflicts with the same deterministic event ID', async t => {
  const user = { _id: 'owner', googleCalendar: { refreshToken: service.seal('refresh'), accessToken: service.seal('access'), expiresAt: new Date(Date.now() + 3600000) } };
  const task = { _id: '507f1f77bcf86cd799439011', title: 'Due', status: 'Pending', deadline: new Date('2026-11-30') };
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => { calls.push({ url, ...options }); return { ok: calls.length > 1, status: calls.length === 1 ? 409 : 200, json: async () => ({}) }; });
  t.mock.method(Task, 'updateOne', async () => ({}));
  assert.equal(await service.syncTask(task, user), true);
  const eventId = JSON.parse(calls[0].body).id;
  assert.match(eventId, /^[0-9a-f]{64}$/);
  assert.equal(calls[1].method, 'PATCH');
  assert.ok(calls[1].url.endsWith(eventId));
});

const app = express(); app.use(express.json()); app.use('/api/integrations', require('./routes/integrationRoutes'));
const server = app.listen(0, '127.0.0.1');
after(() => server.close());
test('OAuth callback rejects missing browser binding and consumed state before exchanging tokens', async t => {
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  let consumes = 0;
  t.mock.method(User, 'findOneAndUpdate', async () => { consumes++; return null; });
  const state = jwt.sign({ purpose: 'google-calendar', userId: 'owner', nonce: 'nonce' }, process.env.JWT_SECRET, { expiresIn: '10m' });
  const url = `http://127.0.0.1:${server.address().port}/api/integrations/google/callback?code=test&state=${state}`;
  const response = await fetch(url, { redirect: 'manual' });
  assert.equal(response.status, 302); assert.equal(consumes, 0);
  assert.ok(response.headers.get('location').endsWith('calendar=error'));
  const replay = await fetch(url, { redirect: 'manual', headers: { Cookie: 'calendar_state=nonce' } });
  assert.equal(consumes, 1); assert.ok(replay.headers.get('location').endsWith('calendar=error'));
});
