import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.cwd();
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'lavi-cloud.json');

function emptyDb() {
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    users: [],
    sessions: [],
    contacts: [],
    conversations: [],
    messages: [],
    statuses: [],
    notifications: [],
    calls: [],
    aiMessages: [],
  };
}

function readDb() {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const base = emptyDb();
    return { ...base, ...parsed };
  } catch {
    return emptyDb();
  }
}

export const db = readDb();

let flushTimer = null;
let dirty = false;

/** Persist the whole store atomically (tmp file + rename). */
export function save() {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushNow();
  }, 40);
}

export function flushNow() {
  if (!dirty) return;
  dirty = false;
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  } catch (err) {
    console.error('[store] persist failed', err.message);
  }
}

process.on('exit', flushNow);
process.on('SIGTERM', () => {
  flushNow();
  process.exit(0);
});

export function id(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(9).toString('base64url')}`;
}

export function nowIso() {
  return new Date().toISOString();
}

/* ------------------------------- lookups ------------------------------- */

export const findUser = (userId) => db.users.find((u) => u.id === userId) || null;
export const findUserByEmail = (email) =>
  db.users.find((u) => u.email && u.email.toLowerCase() === String(email).toLowerCase()) || null;
export const findUserByHandle = (handle) =>
  db.users.find((u) => u.handle && u.handle.toLowerCase() === String(handle).toLowerCase()) || null;

export function publicUser(user, viewerId) {
  if (!user) return null;
  const isSelf = viewerId === user.id;
  return {
    id: user.id,
    handle: user.handle,
    displayName: user.displayName,
    bio: user.bio || '',
    avatarUrl: user.avatarUrl || null,
    birthday: user.birthday || null,
    location: user.location || '',
    pronouns: user.pronouns || '',
    accent: user.accent || 'violet',
    birthdayStar: !!user.birthdayStar,
    isAiHost: !!user.isAiHost,
    createdAt: user.createdAt,
    privacy: user.privacy,
    online: isOnline(user.id),
    lastSeen: user.lastSeen || null,
    ...(isSelf ? { email: user.email } : {}),
  };
}

/* ------------------------------ presence ------------------------------ */

const connections = new Map(); // userId -> Set<res>

export function isOnline(userId) {
  const set = connections.get(userId);
  return !!set && set.size > 0;
}

export function addConnection(userId, res) {
  if (!connections.has(userId)) connections.set(userId, new Set());
  connections.get(userId).add(res);
}

export function removeConnection(userId, res) {
  const set = connections.get(userId);
  if (!set) return;
  set.delete(res);
  if (set.size === 0) connections.delete(userId);
}

export function connectionsFor(userId) {
  return connections.get(userId) || new Set();
}

export function sendTo(userId, event, data) {
  const set = connections.get(userId);
  if (!set) return false;
  let delivered = false;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) {
    try {
      res.write(payload);
      delivered = true;
    } catch {
      set.delete(res);
    }
  }
  return delivered;
}

export function onlineUserIds() {
  return [...connections.keys()];
}
