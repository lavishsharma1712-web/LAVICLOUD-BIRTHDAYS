import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  db,
  id,
  nowIso,
  save,
  findUser,
  findUserByEmail,
  findUserByHandle,
  publicUser,
  addConnection,
  removeConnection,
  sendTo,
  isOnline,
  onlineUserIds,
  UPLOAD_DIR,
} from './store.js';
import {
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  cookieOptions,
  sessionCookieName,
  requireAuth,
  optionalAuth,
  rateLimit,
  clientKey,
} from './auth.js';
import { seedIfEmpty, onboardUser } from './seed.js';
import { aiStatus, generateWish, suggestReplies, summarizeChat, assistantReply } from './ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);
const BB_URL = process.env.BB_SITE_URL || 'https://n0mxo14fcf.dev.ap-jt.com/';

seedIfEmpty();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self' blob:",
      "font-src 'self' data:",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  );
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

/* ------------------------------- helpers ------------------------------- */

const byCreated = (a, b) => new Date(a.createdAt) - new Date(b.createdAt);

function pub(user, viewerId) {
  const base = publicUser(user, viewerId);
  if (!base) return null;
  if (viewerId !== user.id && user.privacy && user.privacy.showOnline === false) {
    base.online = false;
    base.lastSeen = null;
  }
  return base;
}

function messageView(m, viewerId) {
  const sender = findUser(m.senderId);
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    sender: sender
      ? { id: sender.id, displayName: sender.displayName, avatarUrl: sender.avatarUrl, accent: sender.accent, birthdayStar: !!sender.birthdayStar }
      : { id: m.senderId, displayName: 'Unknown', avatarUrl: null, accent: 'violet' },
    body: m.body || '',
    kind: m.kind || 'text',
    mediaUrl: m.mediaUrl || null,
    mediaType: m.mediaType || null,
    aiGenerated: !!m.aiGenerated,
    createdAt: m.createdAt,
    mine: m.senderId === viewerId,
    readCount: (m.readBy || []).length,
    readByMe: (m.readBy || []).includes(viewerId),
  };
}

function conversationView(conv, viewerId) {
  const members = conv.memberIds.map((uid) => pub(findUser(uid), viewerId)).filter(Boolean);
  const messages = db.messages.filter((m) => m.conversationId === conv.id).sort(byCreated);
  const last = messages[messages.length - 1] || null;
  const unread = messages.filter((m) => m.senderId !== viewerId && !(m.readBy || []).includes(viewerId)).length;
  const peer = conv.type === 'direct' ? members.find((m) => m.id !== viewerId) : null;
  return {
    id: conv.id,
    type: conv.type,
    name: conv.type === 'group' ? conv.name : peer ? peer.displayName : 'Private chat',
    avatarUrl: conv.type === 'group' ? conv.avatarUrl : peer ? peer.avatarUrl : null,
    description: conv.description || '',
    theme: conv.theme || 'violet',
    ownerId: conv.ownerId,
    members,
    memberCount: members.length,
    peerId: peer ? peer.id : null,
    peerOnline: peer ? peer.online : false,
    lastMessage: last ? messageView(last, viewerId) : null,
    unread,
    updatedAt: conv.updatedAt || conv.createdAt,
  };
}

function memberConversation(conversationId, userId) {
  const conv = db.conversations.find((c) => c.id === conversationId);
  if (!conv) return { error: 'Conversation not found.', status: 404 };
  if (!conv.memberIds.includes(userId)) return { error: 'You are not part of this conversation.', status: 403 };
  return { conv };
}

function areContacts(a, b) {
  return db.contacts.some((c) => c.ownerId === a && c.contactUserId === b);
}

function notify(userId, { type, title, body, link = null, actorId = null }) {
  if (userId === actorId) return null;
  const notification = {
    id: id('ntf'),
    userId,
    type,
    title,
    body,
    link,
    actorId,
    read: false,
    createdAt: nowIso(),
  };
  db.notifications.push(notification);
  const mine = db.notifications.filter((n) => n.userId === userId);
  if (mine.length > 250) {
    const drop = new Set(mine.slice(0, mine.length - 250).map((n) => n.id));
    db.notifications = db.notifications.filter((n) => !drop.has(n.id));
  }
  save();
  sendTo(userId, 'notification', notification);
  return notification;
}

function contactIds(userId) {
  return db.contacts.filter((c) => c.ownerId === userId).map((c) => c.contactUserId);
}

function findDirectConversation(a, b) {
  return db.conversations.find(
    (c) => c.type === 'direct' && c.memberIds.length === 2 && c.memberIds.includes(a) && c.memberIds.includes(b),
  );
}

function ensureDirectConversation(a, b) {
  const existing = findDirectConversation(a, b);
  if (existing) return existing;
  const conv = {
    id: id('cnv'),
    type: 'direct',
    name: null,
    ownerId: a,
    memberIds: [a, b],
    createdAt: nowIso(),
    updatedAt: nowIso(),
    theme: 'violet',
  };
  db.conversations.push(conv);
  save();
  return conv;
}

function broadcastPresence(userId) {
  const user = findUser(userId);
  if (!user) return;
  const payload = { userId, online: isOnline(userId), lastSeen: user.lastSeen };
  for (const contactId of contactIds(userId)) sendTo(contactId, 'presence', payload);
  for (const conv of db.conversations.filter((c) => c.memberIds.includes(userId))) {
    for (const memberId of conv.memberIds) {
      if (memberId !== userId) sendTo(memberId, 'presence', payload);
    }
  }
}

function nextBirthday(birthdayIso) {
  if (!birthdayIso) return null;
  const parts = String(birthdayIso).split('-').map(Number);
  const [, month, day] = parts;
  if (!month || !day) return null;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let target = Date.UTC(now.getUTCFullYear(), month - 1, day);
  if (target < today) target = Date.UTC(now.getUTCFullYear() + 1, month - 1, day);
  const daysUntil = Math.round((target - today) / 86400000);
  return {
    date: new Date(target).toISOString().slice(0, 10),
    daysUntil,
    isToday: daysUntil === 0,
    isSeason: daysUntil <= 7,
  };
}

function star() {
  return db.users.find((u) => u.birthdayStar) || db.users[0] || null;
}

function birthdayPayload(viewer) {
  const person = star();
  const info = nextBirthday(person?.birthday);
  return {
    appName: 'LAVI CLOUD',
    tagline: 'BIRTHDAY SPECIALS',
    star: person ? pub(person, viewer?.id || null) : null,
    birthday: person?.birthday || null,
    next: info,
    portraitUrl: person?.avatarUrl || '/media/lavish-birthday.svg',
    bbUrl: BB_URL,
    crewCount: db.users.length,
  };
}

/* -------------------------------- uploads ------------------------------- */

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 32 * 1024 * 1024, files: 1 },
});

const MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

function storeUpload(file) {
  const ext = MIME_EXT[file.mimetype];
  if (!ext) return { error: 'Unsupported file type. Use JPG, PNG, WEBP, GIF, AVIF, MP4, WEBM or MOV.' };
  const name = `${Date.now().toString(36)}-${crypto.randomBytes(9).toString('hex')}${ext}`;
  const target = path.join(UPLOAD_DIR, name);
  fs.writeFileSync(target, file.buffer, { mode: 0o600 });
  return {
    url: `/uploads/${name}`,
    mediaType: file.mimetype.startsWith('video/') ? 'video' : 'image',
    size: file.size,
    mime: file.mimetype,
  };
}

/* --------------------------------- health -------------------------------- */

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'lavi-cloud-birthday-specials',
    users: db.users.length,
    conversations: db.conversations.length,
    messages: db.messages.length,
    ai: aiStatus().mode,
    time: nowIso(),
  });
});

app.get('/api/birthday', optionalAuth, (req, res) => {
  res.json(birthdayPayload(req.user));
});

/* ---------------------------------- auth -------------------------------- */

app.post('/api/auth/register', (req, res) => {
  const key = clientKey(req, 'register');
  if (!rateLimit({ key, limit: 12, windowMs: 60 * 60 * 1000 })) {
    return res.status(429).json({ error: 'Too many sign-ups from this network. Try again later.' });
  }
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const displayName = String(req.body?.displayName || '').trim();
  const rawHandle = String(req.body?.handle || '').trim().toLowerCase();
  const birthday = String(req.body?.birthday || '').trim();

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  if (displayName.length < 2) return res.status(400).json({ error: 'Tell us your name (2+ characters).' });
  if (findUserByEmail(email)) return res.status(409).json({ error: 'That email is already registered. Sign in instead.' });

  let handle = (rawHandle || displayName).toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 24);
  if (!handle || handle.length < 3) handle = `lavi${crypto.randomBytes(3).toString('hex')}`;
  if (findUserByHandle(handle)) handle = `${handle}${crypto.randomBytes(2).toString('hex')}`;

  const { salt, hash } = hashPassword(password);
  const user = {
    id: id('usr'),
    email,
    handle,
    displayName: displayName.slice(0, 60),
    bio: '',
    avatarUrl: null,
    accent: 'violet',
    birthday: /^\d{4}-\d{2}-\d{2}$/.test(birthday) ? birthday : null,
    location: '',
    pronouns: '',
    birthdayStar: false,
    createdAt: nowIso(),
    passwordSalt: salt,
    passwordHash: hash,
    privacy: {
      messagePermission: 'contacts',
      statusVisibility: 'contacts',
      showOnline: true,
      readReceipts: true,
      allowCalls: true,
    },
    lastSeen: nowIso(),
  };
  db.users.push(user);
  onboardUser(user);
  save();

  const session = createSession(user.id, req);
  res.cookie(sessionCookieName, session.token, cookieOptions(req));
  res.status(201).json({ user: pub(user, user.id) });
});

app.post('/api/auth/login', (req, res) => {
  const key = clientKey(req, 'login');
  if (!rateLimit({ key, limit: 25, windowMs: 10 * 60 * 1000 })) {
    return res.status(429).json({ error: 'Too many attempts. Wait a few minutes and try again.' });
  }
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = findUserByEmail(email) || findUserByHandle(email);
  if (!user || !verifyPassword(password, user)) {
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  }
  user.lastSeen = nowIso();
  const session = createSession(user.id, req);
  save();
  res.cookie(sessionCookieName, session.token, cookieOptions(req));
  res.json({ user: pub(user, user.id) });
});

app.post('/api/auth/logout', (req, res) => {
  destroySession(req.cookies?.[sessionCookieName]);
  res.clearCookie(sessionCookieName, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const user = req.user;
  const conversations = db.conversations.filter((c) => c.memberIds.includes(user.id));
  const unreadMessages = db.messages.filter(
    (m) => conversations.some((c) => c.id === m.conversationId) && m.senderId !== user.id && !(m.readBy || []).includes(user.id),
  ).length;
  res.json({
    user: pub(user, user.id),
    stats: {
      conversations: conversations.length,
      groups: conversations.filter((c) => c.type === 'group').length,
      contacts: contactIds(user.id).length,
      unreadMessages,
      unreadNotifications: db.notifications.filter((n) => n.userId === user.id && !n.read).length,
      statuses: db.statuses.filter((s) => s.userId === user.id).length,
    },
  });
});

/* -------------------------------- profile ------------------------------- */

app.patch('/api/profile', requireAuth, (req, res) => {
  const user = req.user;
  const body = req.body || {};

  if (typeof body.displayName === 'string') {
    const name = body.displayName.trim();
    if (name.length < 2) return res.status(400).json({ error: 'Display name must be at least 2 characters.' });
    user.displayName = name.slice(0, 60);
  }
  if (typeof body.handle === 'string') {
    const handle = body.handle.trim().toLowerCase().replace(/[^a-z0-9._]/g, '');
    if (handle.length < 3) return res.status(400).json({ error: 'Handle must be at least 3 characters (a-z, 0-9, . or _).' });
    const clash = findUserByHandle(handle);
    if (clash && clash.id !== user.id) return res.status(409).json({ error: 'That handle is taken.' });
    user.handle = handle.slice(0, 24);
  }
  if (typeof body.bio === 'string') user.bio = body.bio.slice(0, 240);
  if (typeof body.location === 'string') user.location = body.location.slice(0, 80);
  if (typeof body.pronouns === 'string') user.pronouns = body.pronouns.slice(0, 30);
  if (typeof body.birthday === 'string') {
    user.birthday = /^\d{4}-\d{2}-\d{2}$/.test(body.birthday) ? body.birthday : null;
  }
  if (typeof body.accent === 'string' && ['violet', 'cyan', 'magenta', 'amber', 'emerald'].includes(body.accent)) {
    user.accent = body.accent;
  }
  if (body.privacy && typeof body.privacy === 'object') {
    const p = body.privacy;
    if (['contacts', 'everyone', 'nobody'].includes(p.messagePermission)) user.privacy.messagePermission = p.messagePermission;
    if (['contacts', 'everyone'].includes(p.statusVisibility)) user.privacy.statusVisibility = p.statusVisibility;
    if (typeof p.showOnline === 'boolean') user.privacy.showOnline = p.showOnline;
    if (typeof p.readReceipts === 'boolean') user.privacy.readReceipts = p.readReceipts;
    if (typeof p.allowCalls === 'boolean') user.privacy.allowCalls = p.allowCalls;
  }
  save();
  res.json({ user: pub(user, user.id) });
});

app.post('/api/profile/avatar', requireAuth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose an image to upload.' });
  const stored = storeUpload(req.file);
  if (stored.error) return res.status(400).json({ error: stored.error });
  if (stored.mediaType !== 'image') return res.status(400).json({ error: 'Profile photos must be images.' });
  req.user.avatarUrl = stored.url;
  save();
  res.json({ user: pub(req.user, req.user.id) });
});

app.post('/api/profile/password', requireAuth, (req, res) => {
  const current = String(req.body?.current || '');
  const next = String(req.body?.next || '');
  if (!verifyPassword(current, req.user)) return res.status(401).json({ error: 'Current password is incorrect.' });
  if (next.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  const { salt, hash } = hashPassword(next);
  req.user.passwordSalt = salt;
  req.user.passwordHash = hash;
  save();
  res.json({ ok: true });
});

/* -------------------------------- people -------------------------------- */

app.get('/api/people', requireAuth, (req, res) => {
  const viewer = req.user;
  const contacts = db.contacts
    .filter((c) => c.ownerId === viewer.id)
    .map((c) => {
      const person = findUser(c.contactUserId);
      if (!person) return null;
      const conv = findDirectConversation(viewer.id, person.id);
      const last = conv
        ? db.messages.filter((m) => m.conversationId === conv.id).sort(byCreated).slice(-1)[0]
        : null;
      return {
        contactId: c.id,
        favorite: !!c.favorite,
        conversationId: conv ? conv.id : null,
        lastMessageAt: last ? last.createdAt : null,
        user: pub(person, viewer.id),
      };
    })
    .filter(Boolean)
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.user.displayName.localeCompare(b.user.displayName));

  const contactIdsSet = new Set(contactIds(viewer.id));
  const suggestions = db.users
    .filter((u) => u.id !== viewer.id && !contactIdsSet.has(u.id))
    .slice(0, 8)
    .map((u) => pub(u, viewer.id));

  res.json({ contacts, suggestions });
});

app.get('/api/users/search', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q.length < 2) return res.json({ results: [] });
  const results = db.users
    .filter((u) => u.id !== req.user.id)
    .filter((u) => u.handle.includes(q) || u.displayName.toLowerCase().includes(q) || (u.email || '').toLowerCase() === q)
    .slice(0, 12)
    .map((u) => ({ ...pub(u, req.user.id), isContact: areContacts(req.user.id, u.id) }));
  res.json({ results });
});

app.post('/api/people', requireAuth, (req, res) => {
  const handle = String(req.body?.handle || '').trim().replace(/^@/, '');
  const target = handle ? findUserByHandle(handle) || findUserByEmail(handle) : null;
  if (!target) return res.status(404).json({ error: 'No one found with that handle.' });
  if (target.id === req.user.id) return res.status(400).json({ error: 'You are already your own favourite person.' });
  if (areContacts(req.user.id, target.id)) return res.status(409).json({ error: 'Already in your circle.' });

  db.contacts.push({ id: id('con'), ownerId: req.user.id, contactUserId: target.id, createdAt: nowIso(), favorite: false });
  db.contacts.push({ id: id('con'), ownerId: target.id, contactUserId: req.user.id, createdAt: nowIso(), favorite: false });
  save();
  notify(target.id, {
    type: 'contact',
    title: 'New connection',
    body: `${req.user.displayName} added you to their birthday circle.`,
    link: '/people',
    actorId: req.user.id,
  });
  res.status(201).json({ user: pub(target, req.user.id) });
});

app.delete('/api/people/:userId', requireAuth, (req, res) => {
  const targetId = req.params.userId;
  db.contacts = db.contacts.filter(
    (c) => !((c.ownerId === req.user.id && c.contactUserId === targetId) || (c.ownerId === targetId && c.contactUserId === req.user.id)),
  );
  save();
  res.json({ ok: true });
});

app.post('/api/people/:contactId/favorite', requireAuth, (req, res) => {
  const contact = db.contacts.find((c) => c.id === req.params.contactId && c.ownerId === req.user.id);
  if (!contact) return res.status(404).json({ error: 'Contact not found.' });
  contact.favorite = !contact.favorite;
  save();
  res.json({ favorite: contact.favorite });
});

/* ----------------------------- conversations ---------------------------- */

app.get('/api/conversations', requireAuth, (req, res) => {
  const list = db.conversations
    .filter((c) => c.memberIds.includes(req.user.id))
    .map((c) => conversationView(c, req.user.id))
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  res.json({ conversations: list });
});

app.post('/api/conversations', requireAuth, (req, res) => {
  const type = req.body?.type === 'group' ? 'group' : 'direct';
  const viewer = req.user;

  if (type === 'direct') {
    const target = findUser(String(req.body?.userId || ''));
    if (!target || target.id === viewer.id) return res.status(400).json({ error: 'Pick someone to message.' });
    const permission = target.privacy?.messagePermission || 'contacts';
    if (permission === 'nobody') return res.status(403).json({ error: `${target.displayName} is not accepting new messages.` });
    if (permission === 'contacts' && !areContacts(viewer.id, target.id)) {
      return res.status(403).json({ error: `${target.displayName} only accepts messages from contacts. Add them first.` });
    }
    const conv = ensureDirectConversation(viewer.id, target.id);
    return res.status(201).json({ conversation: conversationView(conv, viewer.id) });
  }

  const name = String(req.body?.name || '').trim();
  if (name.length < 2) return res.status(400).json({ error: 'Give the group a name.' });
  const memberIds = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
  const allowed = memberIds.filter((mid) => mid !== viewer.id && findUser(mid) && areContacts(viewer.id, mid));
  const unique = [...new Set([viewer.id, ...allowed])];
  if (unique.length < 2) return res.status(400).json({ error: 'Add at least one contact to the group.' });

  const conv = {
    id: id('cnv'),
    type: 'group',
    name: name.slice(0, 60),
    description: String(req.body?.description || '').slice(0, 160),
    avatarUrl: null,
    ownerId: viewer.id,
    memberIds: unique,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    theme: ['violet', 'cyan', 'magenta', 'amber'].includes(req.body?.theme) ? req.body.theme : 'violet',
  };
  db.conversations.push(conv);
  db.messages.push({
    id: id('msg'),
    conversationId: conv.id,
    senderId: viewer.id,
    body: `${viewer.displayName} created this group.`,
    kind: 'system',
    mediaUrl: null,
    mediaType: null,
    createdAt: nowIso(),
    readBy: [viewer.id],
  });
  save();
  for (const memberId of unique) {
    if (memberId === viewer.id) continue;
    notify(memberId, {
      type: 'group',
      title: 'Added to a group',
      body: `${viewer.displayName} added you to ${conv.name}.`,
      link: '/chats',
      actorId: viewer.id,
    });
    sendTo(memberId, 'conversation:new', { conversationId: conv.id });
  }
  res.status(201).json({ conversation: conversationView(conv, viewer.id) });
});

app.get('/api/conversations/:id', requireAuth, (req, res) => {
  const found = memberConversation(req.params.id, req.user.id);
  if (found.error) return res.status(found.status).json({ error: found.error });
  const messages = db.messages.filter((m) => m.conversationId === found.conv.id).sort(byCreated);
  res.json({
    conversation: conversationView(found.conv, req.user.id),
    messages: messages.map((m) => messageView(m, req.user.id)),
  });
});

app.post('/api/conversations/:id/members', requireAuth, (req, res) => {
  const found = memberConversation(req.params.id, req.user.id);
  if (found.error) return res.status(found.status).json({ error: found.error });
  const conv = found.conv;
  if (conv.type !== 'group') return res.status(400).json({ error: 'Only groups can take new members.' });
  const ids = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
  const added = ids.filter((mid) => findUser(mid) && !conv.memberIds.includes(mid) && areContacts(req.user.id, mid));
  if (!added.length) return res.status(400).json({ error: 'No new contacts to add.' });
  conv.memberIds.push(...added);
  conv.updatedAt = nowIso();
  db.messages.push({
    id: id('msg'),
    conversationId: conv.id,
    senderId: req.user.id,
    body: `${req.user.displayName} added ${added.map((a) => findUser(a).displayName).join(', ')}.`,
    kind: 'system',
    mediaUrl: null,
    mediaType: null,
    createdAt: nowIso(),
    readBy: [req.user.id],
  });
  save();
  for (const memberId of conv.memberIds) {
    if (memberId === req.user.id) continue;
    sendTo(memberId, 'conversation:new', { conversationId: conv.id });
  }
  res.json({ conversation: conversationView(conv, req.user.id) });
});

app.post('/api/conversations/:id/leave', requireAuth, (req, res) => {
  const found = memberConversation(req.params.id, req.user.id);
  if (found.error) return res.status(found.status).json({ error: found.error });
  found.conv.memberIds = found.conv.memberIds.filter((m) => m !== req.user.id);
  save();
  res.json({ ok: true });
});

app.post('/api/conversations/:id/messages', requireAuth, (req, res) => {
  const found = memberConversation(req.params.id, req.user.id);
  if (found.error) return res.status(found.status).json({ error: found.error });
  const conv = found.conv;
  const body = String(req.body?.body || '').trim().slice(0, 4000);
  const kind = ['text', 'image', 'video'].includes(req.body?.kind) ? req.body.kind : 'text';
  const mediaUrl = typeof req.body?.mediaUrl === 'string' && req.body.mediaUrl.startsWith('/uploads/') ? req.body.mediaUrl : null;
  const mediaType = ['image', 'video'].includes(req.body?.mediaType) ? req.body.mediaType : null;

  if (kind === 'text' && !body) return res.status(400).json({ error: 'Write something first.' });
  if (kind !== 'text' && !mediaUrl) return res.status(400).json({ error: 'Upload the media first.' });

  const message = {
    id: id('msg'),
    conversationId: conv.id,
    senderId: req.user.id,
    body,
    kind,
    mediaUrl,
    mediaType,
    aiGenerated: !!req.body?.aiGenerated,
    createdAt: nowIso(),
    readBy: [req.user.id],
  };
  db.messages.push(message);
  conv.updatedAt = message.createdAt;
  save();

  const view = messageView(message, req.user.id);
  for (const memberId of conv.memberIds) {
    if (memberId === req.user.id) continue;
    sendTo(memberId, 'message', messageView(message, memberId));
    notify(memberId, {
      type: 'message',
      title: conv.type === 'group' ? `${req.user.displayName} in ${conv.name}` : req.user.displayName,
      body: kind === 'text' ? body.slice(0, 120) : `Sent ${kind === 'video' ? 'a video' : 'a photo'}`,
      link: `/chats?c=${conv.id}`,
      actorId: req.user.id,
    });
  }
  res.status(201).json({ message: view });
});

app.post('/api/conversations/:id/read', requireAuth, (req, res) => {
  const found = memberConversation(req.params.id, req.user.id);
  if (found.error) return res.status(found.status).json({ error: found.error });
  let updated = 0;
  for (const message of db.messages) {
    if (message.conversationId !== found.conv.id) continue;
    if (!message.readBy) message.readBy = [];
    if (!message.readBy.includes(req.user.id)) {
      message.readBy.push(req.user.id);
      updated += 1;
    }
  }
  for (const notification of db.notifications) {
    if (notification.userId === req.user.id && notification.link === `/chats?c=${found.conv.id}`) notification.read = true;
  }
  save();
  if (updated && req.user.privacy?.readReceipts !== false) {
    for (const memberId of found.conv.memberIds) {
      if (memberId === req.user.id) continue;
      sendTo(memberId, 'read', { conversationId: found.conv.id, userId: req.user.id });
    }
  }
  res.json({ ok: true, updated });
});

app.post('/api/conversations/:id/typing', requireAuth, (req, res) => {
  const found = memberConversation(req.params.id, req.user.id);
  if (found.error) return res.status(found.status).json({ error: found.error });
  for (const memberId of found.conv.memberIds) {
    if (memberId === req.user.id) continue;
    sendTo(memberId, 'typing', {
      conversationId: found.conv.id,
      userId: req.user.id,
      displayName: req.user.displayName,
    });
  }
  res.json({ ok: true });
});

/* -------------------------------- statuses ------------------------------ */

app.get('/api/statuses', requireAuth, (req, res) => {
  const viewer = req.user;
  const contacts = new Set(contactIds(viewer.id));
  const now = Date.now();
  const visible = db.statuses
    .filter((s) => new Date(s.expiresAt).getTime() > now)
    .filter((s) => {
      if (s.userId === viewer.id) return true;
      const owner = findUser(s.userId);
      if (!owner) return false;
      if (owner.privacy?.statusVisibility === 'everyone') return true;
      return contacts.has(owner.id);
    })
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((s) => ({
      id: s.id,
      kind: s.kind,
      text: s.text || '',
      caption: s.caption || '',
      mediaUrl: s.mediaUrl || null,
      mediaType: s.mediaType || null,
      background: s.background || 'violet',
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      mine: s.userId === viewer.id,
      viewed: (s.viewers || []).includes(viewer.id),
      viewCount: (s.viewers || []).length,
      user: pub(findUser(s.userId), viewer.id),
    }));
  res.json({ statuses: visible });
});

app.post('/api/statuses', requireAuth, (req, res) => {
  const kind = ['text', 'image', 'video'].includes(req.body?.kind) ? req.body.kind : 'text';
  const text = String(req.body?.text || '').trim().slice(0, 400);
  const caption = String(req.body?.caption || '').trim().slice(0, 200);
  const mediaUrl = typeof req.body?.mediaUrl === 'string' && req.body.mediaUrl.startsWith('/uploads/') ? req.body.mediaUrl : null;
  const mediaType = ['image', 'video'].includes(req.body?.mediaType) ? req.body.mediaType : null;

  if (kind === 'text' && !text) return res.status(400).json({ error: 'Write something for your status.' });
  if (kind !== 'text' && !mediaUrl) return res.status(400).json({ error: 'Upload a photo or video first.' });

  const status = {
    id: id('sts'),
    userId: req.user.id,
    kind,
    text,
    caption,
    mediaUrl,
    mediaType,
    background: ['violet', 'cyan', 'magenta', 'amber'].includes(req.body?.background) ? req.body.background : 'violet',
    createdAt: nowIso(),
    expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString(),
    viewers: [],
  };
  db.statuses.push(status);
  save();

  for (const contactId of contactIds(req.user.id)) {
    sendTo(contactId, 'status:new', { statusId: status.id, userId: req.user.id });
    notify(contactId, {
      type: 'status',
      title: 'New status',
      body: `${req.user.displayName} posted a ${kind === 'text' ? 'status' : kind}.`,
      link: '/status',
      actorId: req.user.id,
    });
  }
  res.status(201).json({ status });
});

app.post('/api/statuses/:id/view', requireAuth, (req, res) => {
  const status = db.statuses.find((s) => s.id === req.params.id);
  if (!status) return res.status(404).json({ error: 'Status expired.' });
  if (!status.viewers) status.viewers = [];
  if (!status.viewers.includes(req.user.id)) {
    status.viewers.push(req.user.id);
    save();
    if (status.userId !== req.user.id) {
      sendTo(status.userId, 'status:view', { statusId: status.id, viewerId: req.user.id });
    }
  }
  res.json({ ok: true, viewers: status.viewers.length });
});

app.delete('/api/statuses/:id', requireAuth, (req, res) => {
  const before = db.statuses.length;
  db.statuses = db.statuses.filter((s) => !(s.id === req.params.id && s.userId === req.user.id));
  if (db.statuses.length === before) return res.status(404).json({ error: 'Status not found.' });
  save();
  res.json({ ok: true });
});

/* ------------------------------ notifications --------------------------- */

app.get('/api/notifications', requireAuth, (req, res) => {
  const items = db.notifications
    .filter((n) => n.userId === req.user.id)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 80)
    .map((n) => ({
      ...n,
      actor: n.actorId ? pub(findUser(n.actorId), req.user.id) : null,
    }));
  res.json({ notifications: items, unread: items.filter((n) => !n.read).length });
});

app.post('/api/notifications/read', requireAuth, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
  for (const notification of db.notifications) {
    if (notification.userId !== req.user.id) continue;
    if (!ids || ids.includes(notification.id)) notification.read = true;
  }
  save();
  res.json({ ok: true });
});

/* --------------------------------- calls -------------------------------- */

app.get('/api/calls/history', requireAuth, (req, res) => {
  const calls = db.calls
    .filter((c) => c.initiatorId === req.user.id || c.calleeIds.includes(req.user.id))
    .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))
    .slice(0, 30)
    .map((c) => {
      const otherId = c.initiatorId === req.user.id ? c.calleeIds[0] : c.initiatorId;
      const other = findUser(otherId);
      return {
        id: c.id,
        kind: c.kind,
        status: c.status,
        startedAt: c.startedAt,
        endedAt: c.endedAt,
        conversationId: c.conversationId,
        outgoing: c.initiatorId === req.user.id,
        peer: other ? pub(other, req.user.id) : null,
      };
    });
  res.json({ calls });
});

app.post('/api/calls', requireAuth, (req, res) => {
  const found = memberConversation(String(req.body?.conversationId || ''), req.user.id);
  if (found.error) return res.status(found.status).json({ error: found.error });
  const kind = req.body?.kind === 'audio' ? 'audio' : 'video';
  const targets = found.conv.memberIds.filter((m) => m !== req.user.id);
  if (!targets.length) return res.status(400).json({ error: 'Nobody else is in this conversation.' });

  const blocked = targets.filter((tid) => {
    const target = findUser(tid);
    return !target || target.privacy?.allowCalls === false || !isOnline(tid);
  });
  if (blocked.length === targets.length) {
    return res.status(409).json({
      error: 'Nobody can pick up right now. They must be online with calls enabled.',
    });
  }

  const call = {
    id: id('cal'),
    conversationId: found.conv.id,
    initiatorId: req.user.id,
    calleeIds: targets,
    kind,
    status: 'ringing',
    startedAt: nowIso(),
    endedAt: null,
    answeredBy: [],
  };
  db.calls.push(call);
  save();

  const payload = {
    call: {
      id: call.id,
      kind: call.kind,
      conversationId: call.conversationId,
      initiator: pub(req.user, null),
      status: call.status,
      startedAt: call.startedAt,
    },
    conversationName: found.conv.type === 'group' ? found.conv.name : req.user.displayName,
  };

  let delivered = 0;
  for (const targetId of targets) {
    if (sendTo(targetId, 'call:incoming', payload)) delivered += 1;
    notify(targetId, {
      type: 'call',
      title: `${kind === 'video' ? 'Video' : 'Voice'} call`,
      body: `${req.user.displayName} is calling${found.conv.type === 'group' ? ` in ${found.conv.name}` : ''}.`,
      link: '/chats',
      actorId: req.user.id,
    });
  }
  res.status(201).json({ call, ringing: delivered });
});

app.post('/api/calls/:id/answer', requireAuth, (req, res) => {
  const call = db.calls.find((c) => c.id === req.params.id);
  if (!call) return res.status(404).json({ error: 'Call not found.' });
  if (!call.calleeIds.includes(req.user.id)) return res.status(403).json({ error: 'You were not invited to this call.' });
  const accept = req.body?.accept !== false;
  call.status = accept ? 'active' : 'declined';
  if (accept && !call.answeredBy.includes(req.user.id)) call.answeredBy.push(req.user.id);
  if (!accept) call.endedAt = nowIso();
  save();
  sendTo(call.initiatorId, accept ? 'call:accepted' : 'call:declined', {
    callId: call.id,
    by: pub(req.user, null),
    status: call.status,
  });
  res.json({ call });
});

app.post('/api/calls/:id/signal', requireAuth, (req, res) => {
  const call = db.calls.find((c) => c.id === req.params.id);
  if (!call) return res.status(404).json({ error: 'Call not found.' });
  const participant = call.initiatorId === req.user.id || call.calleeIds.includes(req.user.id);
  if (!participant) return res.status(403).json({ error: 'Not your call.' });
  const to = String(req.body?.to || '');
  const type = ['offer', 'answer', 'ice'].includes(req.body?.type) ? req.body.type : null;
  if (!type) return res.status(400).json({ error: 'Unknown signal type.' });
  const target = call.initiatorId === req.user.id ? call.calleeIds[0] : call.initiatorId;
  const destination = findUser(to) ? to : target;
  const delivered = sendTo(destination, 'call:signal', {
    callId: call.id,
    type,
    from: req.user.id,
    payload: req.body?.payload || null,
  });
  res.json({ ok: true, delivered });
});

app.post('/api/calls/:id/end', requireAuth, (req, res) => {
  const call = db.calls.find((c) => c.id === req.params.id);
  if (!call) return res.status(404).json({ error: 'Call not found.' });
  if (call.initiatorId !== req.user.id && !call.calleeIds.includes(req.user.id)) {
    return res.status(403).json({ error: 'Not your call.' });
  }
  call.status = call.status === 'ringing' ? 'missed' : 'ended';
  call.endedAt = nowIso();
  save();
  const others = [call.initiatorId, ...call.calleeIds].filter((uid) => uid !== req.user.id);
  for (const otherId of others) {
    sendTo(otherId, 'call:ended', { callId: call.id, status: call.status });
  }
  res.json({ call });
});

app.get('/api/calls/:id', requireAuth, (req, res) => {
  const call = db.calls.find((c) => c.id === req.params.id);
  if (!call) return res.status(404).json({ error: 'Call not found.' });
  if (call.initiatorId !== req.user.id && !call.calleeIds.includes(req.user.id)) {
    return res.status(403).json({ error: 'Not your call.' });
  }
  res.json({
    call: {
      ...call,
      initiator: pub(findUser(call.initiatorId), req.user.id),
      callees: call.calleeIds.map((uid) => pub(findUser(uid), req.user.id)),
    },
  });
});

/* --------------------------------- upload ------------------------------- */

app.post('/api/upload', requireAuth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file received.' });
  const purpose = String(req.body?.purpose || 'message');
  if (!['avatar', 'status', 'message', 'group'].includes(purpose)) {
    return res.status(400).json({ error: 'Unknown upload purpose.' });
  }
  const stored = storeUpload(req.file);
  if (stored.error) return res.status(400).json({ error: stored.error });
  res.status(201).json(stored);
});

app.use('/uploads', requireAuth, express.static(UPLOAD_DIR, {
  index: false,
  dotfiles: 'deny',
  maxAge: '7d',
  setHeaders: (res) => res.setHeader('Cache-Control', 'private, max-age=604800'),
}));

/* ----------------------------------- AI --------------------------------- */

app.get('/api/ai/status', requireAuth, (_req, res) => {
  res.json(aiStatus());
});

app.get('/api/ai/history', requireAuth, (req, res) => {
  const history = db.aiMessages.filter((m) => m.userId === req.user.id).slice(-40);
  res.json({ messages: history });
});

app.post('/api/ai/chat', requireAuth, async (req, res) => {
  const key = clientKey(req, 'ai');
  if (!rateLimit({ key, limit: 40, windowMs: 10 * 60 * 1000 })) {
    return res.status(429).json({ error: 'LAVI AI is cooling down. Try again in a few minutes.' });
  }
  const message = String(req.body?.message || '').trim().slice(0, 2000);
  if (!message) return res.status(400).json({ error: 'Ask LAVI AI something.' });

  const history = db.aiMessages.filter((m) => m.userId === req.user.id).slice(-10);
  const context = `Birthday star: ${star()?.displayName || 'Lavish'}. Crew size: ${db.users.length}. Next birthday in ${nextBirthday(star()?.birthday)?.daysUntil ?? 'unknown'} days.`;

  const result = await assistantReply({
    message,
    history: history.map((m) => ({ role: m.role, content: m.content })),
    context,
  });

  db.aiMessages.push({ id: id('aim'), userId: req.user.id, role: 'user', content: message, createdAt: nowIso() });
  if (result.text) {
    db.aiMessages.push({ id: id('aim'), userId: req.user.id, role: 'assistant', content: result.text, createdAt: nowIso() });
  }
  save();
  res.json({
    mode: result.mode,
    model: result.model,
    reply: result.text || 'LAVI AI is unavailable right now.',
    error: result.error || null,
  });
});

app.post('/api/ai/wish', requireAuth, async (req, res) => {
  const result = await generateWish({
    recipientName: String(req.body?.recipientName || star()?.displayName || 'Lavish').slice(0, 60),
    tone: ['heartfelt', 'playful', 'cinematic', 'short'].includes(req.body?.tone) ? req.body.tone : 'heartfelt',
    details: String(req.body?.details || '').slice(0, 300),
    senderName: String(req.body?.senderName || req.user.displayName).slice(0, 60),
  });
  res.json({ mode: result.mode, model: result.model, text: result.text, error: result.error || null });
});

app.post('/api/ai/suggest', requireAuth, (req, res, next) => {
  const found = memberConversation(String(req.body?.conversationId || ''), req.user.id);
  if (found.error) return res.status(found.status).json({ error: found.error });
  const recent = db.messages.filter((m) => m.conversationId === found.conv.id).sort(byCreated).slice(-8);
  const messages = recent.map((m) => ({ senderName: findUser(m.senderId)?.displayName, body: m.body }));
  const peer = found.conv.type === 'direct'
    ? findUser(found.conv.memberIds.find((m) => m !== req.user.id))?.displayName
    : found.conv.name;
  suggestReplies({ messages, contactName: peer || 'the group' })
    .then((result) =>
      res.json({
        mode: result.mode,
        model: result.model,
        suggestions: result.suggestions || [],
        error: result.error || null,
      }),
    )
    .catch(next);
});

app.post('/api/ai/summary', requireAuth, (req, res, next) => {
  const found = memberConversation(String(req.body?.conversationId || ''), req.user.id);
  if (found.error) return res.status(found.status).json({ error: found.error });
  const messages = db.messages
    .filter((m) => m.conversationId === found.conv.id)
    .sort(byCreated)
    .slice(-40)
    .map((m) => ({ senderName: findUser(m.senderId)?.displayName, body: m.body }));
  summarizeChat({ messages, groupName: found.conv.name || 'this chat' })
    .then((result) =>
      res.json({ mode: result.mode, model: result.model, summary: result.text, error: result.error || null }),
    )
    .catch(next);
});

/* -------------------------------- realtime ------------------------------ */

app.get('/api/events', requireAuth, (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 3000\n\n`);
  res.write(`event: ready\ndata: ${JSON.stringify({ userId: req.user.id, online: onlineUserIds() })}\n\n`);

  addConnection(req.user.id, res);
  req.user.lastSeen = nowIso();
  broadcastPresence(req.user.id);

  const heartbeat = setInterval(() => {
    try {
      res.write(`event: ping\ndata: ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    removeConnection(req.user.id, res);
    req.user.lastSeen = nowIso();
    save();
    broadcastPresence(req.user.id);
  });
});

/* -------------------------------- dashboard ----------------------------- */

app.get('/api/overview', requireAuth, (req, res) => {
  const viewer = req.user;
  const conversations = db.conversations.filter((c) => c.memberIds.includes(viewer.id));
  const views = conversations.map((c) => conversationView(c, viewer.id)).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  const now = Date.now();
  const activeStatuses = db.statuses.filter((s) => new Date(s.expiresAt).getTime() > now);
  const recentMessages = db.messages
    .filter((m) => conversations.some((c) => c.id === m.conversationId))
    .sort(byCreated)
    .slice(-6)
    .reverse()
    .map((m) => messageView(m, viewer.id));

  res.json({
    birthday: birthdayPayload(viewer),
    stats: {
      conversations: views.length,
      groups: views.filter((v) => v.type === 'group').length,
      contacts: contactIds(viewer.id).length,
      unreadMessages: views.reduce((sum, v) => sum + v.unread, 0),
      unreadNotifications: db.notifications.filter((n) => n.userId === viewer.id && !n.read).length,
      statuses: activeStatuses.filter((s) => s.userId === viewer.id).length,
      crewOnline: onlineUserIds().filter((uid) => uid !== viewer.id && contactIds(viewer.id).includes(uid)).length,
    },
    conversations: views.slice(0, 5),
    recentMessages,
    statuses: activeStatuses
      .filter((s) => s.userId === viewer.id || contactIds(viewer.id).includes(s.userId))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 8)
      .map((s) => ({
        id: s.id,
        kind: s.kind,
        text: s.text || '',
        caption: s.caption || '',
        mediaUrl: s.mediaUrl || null,
        mediaType: s.mediaType || null,
        background: s.background || 'violet',
        createdAt: s.createdAt,
        mine: s.userId === viewer.id,
        viewed: (s.viewers || []).includes(viewer.id),
        user: pub(findUser(s.userId), viewer.id),
      })),
    calls: db.calls
      .filter((c) => c.initiatorId === viewer.id || c.calleeIds.includes(viewer.id))
      .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))
      .slice(0, 4)
      .map((c) => ({
        id: c.id,
        kind: c.kind,
        status: c.status,
        startedAt: c.startedAt,
        outgoing: c.initiatorId === viewer.id,
        peer: pub(findUser(c.initiatorId === viewer.id ? c.calleeIds[0] : c.initiatorId), viewer.id),
      })),
    ai: aiStatus(),
    crew: db.users.filter((u) => contactIds(viewer.id).includes(u.id)).slice(0, 6).map((u) => pub(u, viewer.id)),
  });
});

/* ------------------------------- static app ----------------------------- */

const distDir = path.join(ROOT, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, { index: false, maxAge: '1h', setHeaders: (res, filePath) => {
    if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
  } }));
}

app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  if (req.path.startsWith('/uploads/')) return next();
  const indexFile = path.join(distDir, 'index.html');
  if (fs.existsSync(indexFile)) return res.sendFile(indexFile);
  return res.status(503).send('LAVI CLOUD is building. Run npm run build first.');
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint not found.' }));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error('[api]', err?.message || err);
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'That file is too large (32MB max).' });
  res.status(500).json({ error: 'Something went wrong on our side.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`LAVI CLOUD - BIRTHDAY SPECIALS listening on http://0.0.0.0:${PORT}`);
  console.log(`AI mode: ${aiStatus().mode} (${aiStatus().model})`);
});
