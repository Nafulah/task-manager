const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Task = require('../models/Task');

const ALGORITHM = 'aes-256-gcm';
function encryptionKey() {
  const key = Buffer.from(process.env.INTEGRATION_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) throw new Error('Google token encryption is not configured.');
  return key;
}
function encryptionConfigured() { return Buffer.from(process.env.INTEGRATION_ENCRYPTION_KEY || '', 'base64').length === 32; }
function seal(value) {
  if (!value) return undefined;
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv(ALGORITHM, encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64url')).join('.');
}
function unseal(value) {
  if (!value) return '';
  const [iv, tag, data] = value.split('.');
  const decipher = crypto.createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
function configured() {
  try {
    const frontend = new URL(process.env.APP_BASE_URL);
    return ['http:', 'https:'].includes(frontend.protocol) && !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI && encryptionConfigured());
  } catch { return false; }
}
function oauthUrl(userId, nonce) {
  if (!configured()) throw new Error('Google Calendar is not configured by the administrator.');
  const state = jwt.sign({ purpose: 'google-calendar', userId: String(userId), nonce }, process.env.JWT_SECRET, { expiresIn: '10m' });
  const query = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: process.env.GOOGLE_REDIRECT_URI, response_type: 'code', scope: 'https://www.googleapis.com/auth/calendar.events', access_type: 'offline', prompt: 'consent', state });
  return `https://accounts.google.com/o/oauth2/v2/auth?${query}`;
}
async function refresh(user) {
  const google = user.googleCalendar || {};
  let access = unseal(google.accessToken);
  if (access && google.expiresAt && +google.expiresAt > Date.now() + 60000) return access;
  const refreshToken = unseal(google.refreshToken);
  if (!refreshToken) throw new Error('Google Calendar authorization has expired. Reconnect your account.');
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, refresh_token: refreshToken, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(15000) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.access_token) throw new Error('Could not refresh Google Calendar authorization. Reconnect your account.');
  user.googleCalendar.accessToken = seal(result.access_token);
  user.googleCalendar.expiresAt = new Date(Date.now() + result.expires_in * 1000);
  await user.save();
  return result.access_token;
}
async function googleRequest(user, url, options = {}) {
  const response = await fetch(url, { ...options, headers: { Authorization: `Bearer ${await refresh(user)}`, 'Content-Type': 'application/json', ...options.headers }, signal: AbortSignal.timeout(15000) });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(`Google Calendar request failed (${response.status}).`); error.status = response.status; throw error; }
  return data;
}
function eventFor(task) {
  const day = task.deadline.toISOString().slice(0, 10);
  return { summary: task.title, description: `${task.description || ''}\nStatus: ${task.status}`.trim(), start: { date: day }, end: { date: new Date(+task.deadline + 86400000).toISOString().slice(0, 10) } };
}
async function syncTask(task, user) {
  if (!user?.googleCalendar?.refreshToken) return;
  try {
    const base = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
    if (!task.deadline) {
      if (task.googleEventId) {
        try { await googleRequest(user, `${base}/${encodeURIComponent(task.googleEventId)}`, { method: 'DELETE' }); }
        catch (error) { if (![404, 410].includes(error.status)) throw error; }
        task.googleEventGeneration = (task.googleEventGeneration || 0) + 1;
      }
      task.googleEventId = undefined;
    } else if (task.googleEventId) {
      await googleRequest(user, `${base}/${encodeURIComponent(task.googleEventId)}`, { method: 'PATCH', body: JSON.stringify(eventFor(task)) });
    } else {
      const eventId = crypto.createHash('sha256').update(`${task._id}:${user.googleCalendar.connectedAt || ''}:${task.googleEventGeneration || 0}`).digest('hex');
      try {
        await googleRequest(user, base, { method: 'POST', body: JSON.stringify({ ...eventFor(task), id: eventId }) });
      } catch (error) {
        if (error.status && error.status !== 409) throw error;
        // A timed-out create may have succeeded at Google. Deterministic IDs let us recover it safely.
        await googleRequest(user, `${base}/${eventId}`, { method: 'PATCH', body: JSON.stringify(eventFor(task)) });
      }
      task.googleEventId = eventId;
    }
    await Task.updateOne({ _id: task._id, user: user._id }, task.googleEventId ? { $set: { googleEventId: task.googleEventId } } : { $unset: { googleEventId: 1 }, $set: { googleEventGeneration: task.googleEventGeneration || 0 } });
    return true;
  } catch (error) { console.error('Google Calendar task sync failed:', error.message); return false; }
}
async function syncAll(user) {
  const tasks = await Task.find({ user: user._id });
  let failed = 0;
  for (const task of tasks) if (await syncTask(task, user) === false) failed++;
  return { synced: tasks.length - failed, failed };
}
async function deleteTaskEvent(task, user) {
  if (!task.googleEventId || !user?.googleCalendar?.refreshToken) return;
  try { await googleRequest(user, `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(task.googleEventId)}`, { method: 'DELETE' }); }
  catch (error) { console.error('Google Calendar event removal failed:', error.message); }
}

async function sendWhatsApp(user, task) {
  if (!user?.whatsapp?.optedInAt || !user.whatsapp.phone) return false;
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_WHATSAPP_FROM: from, TWILIO_WHATSAPP_CONTENT_SID: contentSid } = process.env;
  if (!sid || !token || !from || !contentSid) throw new Error('WhatsApp reminders are not configured by the administrator.');
  const body = new URLSearchParams({ From: from.startsWith('whatsapp:') ? from : `whatsapp:${from}`, To: `whatsapp:${unseal(user.whatsapp.phone)}`, ContentSid: contentSid, ContentVariables: JSON.stringify({ '1': task.title, '2': task.deadline.toISOString().slice(0, 10) }) });
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`WhatsApp provider rejected the reminder (${response.status}).`);
  return true;
}

async function sendDueReminders() {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN || !process.env.TWILIO_WHATSAPP_FROM || !process.env.TWILIO_WHATSAPP_CONTENT_SID || !encryptionConfigured()) return;
  const now = new Date();
  // Dates are due at 23:59:59.999 UTC; retain a permanent claim per task/date.
  const day = new Date(now.toISOString().slice(0, 10));
  const eligible = { status: { $ne: 'Completed' }, completed: { $ne: true }, deadline: { $gte: day, $lt: new Date(+day + 86400000) } };
  const candidates = await Task.find(eligible);
  for (const task of candidates) {
    const user = await User.findById(task.user);
    if (!user?.whatsapp?.optedInAt || !user.whatsapp.phone) continue;
    const key = task.deadline.toISOString().slice(0, 10);
    const claimed = await Task.findOneAndUpdate({ ...eligible, _id: task._id, deadline: task.deadline,
      whatsappReminderDates: { $ne: key }, whatsappReminderSentAt: null, whatsappReminderClaimedAt: null },
      { $addToSet: { whatsappReminderDates: key } }, { new: true });
    if (!claimed) continue;
    try {
      // Recheck edits and opt-out immediately before the external side effect.
      const current = await Task.findOne({ ...eligible, _id: claimed._id, deadline: claimed.deadline });
      if (current) await sendWhatsApp(await User.findById(claimed.user), current);
    } catch (error) {
      console.error('WhatsApp reminder failed:', error.message);
      // Never retry an ambiguous send, including after a process crash.
    }
  }
}

module.exports = { configured, encryptionConfigured, oauthUrl, syncTask, syncAll, deleteTaskEvent, sendDueReminders, seal, unseal };
