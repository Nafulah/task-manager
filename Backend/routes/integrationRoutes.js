const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../models/User');
const Task = require('../models/Task');
const auth = require('../middleware/auth');
const integrations = require('../services/integrations');
const router = express.Router();

router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.get('/settings', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    let phone = '';
    try { if (user?.whatsapp?.phone) phone = integrations.unseal(user.whatsapp.phone); } catch {}
    res.json({ googleCalendarConnected: !!user?.googleCalendar?.refreshToken, googleCalendarConfigured: integrations.configured(), whatsappOptedIn: !!user?.whatsapp?.optedInAt, whatsappPhone: phone, whatsappConfigured: !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_WHATSAPP_FROM && process.env.TWILIO_WHATSAPP_CONTENT_SID && integrations.encryptionConfigured()) });
  } catch { res.status(503).json({ msg: 'Unable to load integration settings.' }); }
});
router.get('/google/connect', auth, async (req, res) => {
  try {
    const nonce = crypto.randomBytes(32).toString('hex');
    const url = integrations.oauthUrl(req.user.id, nonce);
    await User.updateOne({ _id: req.user.id }, { $set: { googleOAuthState: nonce } });
    res.cookie('calendar_state', nonce, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/integrations/google', maxAge: 600000 });
    res.set('Cache-Control', 'no-store').json({ url });
  }
  catch (error) { res.status(503).json({ msg: error.message }); }
});
router.get('/google/callback', async (req, res) => {
  const redirectToApp = result => {
    const destination = new URL('/dashboard', process.env.APP_BASE_URL);
    destination.searchParams.set('calendar', result);
    return res.redirect(destination.toString());
  };
  const fail = () => {
    try { return redirectToApp('error'); } catch { return res.status(503).send('Google Calendar connection failed.'); }
  };
  try {
    const state = jwt.verify(req.query.state, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('calendar_state='))?.slice(15);
    if (state.purpose !== 'google-calendar' || !state.userId || !state.nonce || cookie !== state.nonce || typeof req.query.code !== 'string') return fail();
    const owner = await User.findOneAndUpdate({ _id: state.userId, googleOAuthState: state.nonce }, { $unset: { googleOAuthState: 1 } });
    if (!owner) return fail();
    res.clearCookie('calendar_state', { path: '/api/integrations/google' });
    const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: req.query.code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: process.env.GOOGLE_REDIRECT_URI, grant_type: 'authorization_code' }), signal: AbortSignal.timeout(15000) });
    const token = await response.json().catch(() => ({}));
    if (!response.ok || !token.access_token) return fail();
    const user = await User.findById(state.userId);
    if (!user) return fail();
    const refreshToken = token.refresh_token;
    if (!refreshToken) return fail();
    user.googleCalendar = { accessToken: integrations.seal(token.access_token), refreshToken: integrations.seal(refreshToken), expiresAt: new Date(Date.now() + token.expires_in * 1000), connectedAt: new Date() };
    await user.save();
    integrations.syncAll(user).catch(error => console.error('Google Calendar initial sync failed:', error.message));
    return redirectToApp('connected');
  } catch { return fail(); }
});
router.post('/google/sync', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user?.googleCalendar?.refreshToken) return res.status(409).json({ msg: 'Connect Google Calendar first.' });
    res.json(await integrations.syncAll(user));
  } catch { res.status(503).json({ msg: 'Unable to sync Google Calendar.' }); }
});
router.delete('/google', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (user) {
      const tasks = await Task.find({ user: user._id, googleEventId: { $exists: true } });
      for (const task of tasks) await integrations.deleteTaskEvent(task, user);
    }
    if (user?.googleCalendar?.refreshToken) {
      try { await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: integrations.unseal(user.googleCalendar.refreshToken) }), signal: AbortSignal.timeout(10000) }); } catch {}
    }
    await Task.updateMany({ user: req.user.id }, { $unset: { googleEventId: 1 } });
    if (user) { user.googleCalendar = undefined; user.googleOAuthState = undefined; await user.save(); }
    res.sendStatus(204);
  } catch { res.status(503).json({ msg: 'Unable to disconnect Google Calendar.' }); }
});
router.put('/whatsapp', auth, async (req, res) => {
  const { optedIn, phone } = req.body;
  if (typeof optedIn !== 'boolean') return res.status(400).json({ msg: 'Choose whether to opt in to WhatsApp reminders.' });
  if (optedIn && (typeof phone !== 'string' || !/^\+[1-9]\d{7,14}$/.test(phone))) return res.status(400).json({ msg: 'Enter a phone number in international format, such as +254712345678.' });
  if (optedIn && !integrations.encryptionConfigured()) return res.status(503).json({ msg: 'Secure integration storage is not configured.' });
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ msg: 'User not found.' });
    user.whatsapp = optedIn ? { phone: integrations.seal(phone), optedInAt: new Date() } : { phone: '', optedInAt: undefined };
    await user.save();
    res.json({ whatsappOptedIn: optedIn, whatsappPhone: optedIn ? phone : '' });
  } catch { res.status(503).json({ msg: 'Unable to save WhatsApp preferences.' }); }
});
module.exports = router;
