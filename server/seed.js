import crypto from 'node:crypto';
import { db, id, nowIso, save, findUserByHandle } from './store.js';
import { hashPassword } from './auth.js';

const CREW = [
  { handle: 'lavish', displayName: 'Lavish', accent: 'violet', birthdayStar: true, bio: 'Birthday star. Building LAVI CLOUD. Neon, night drives, good playlists.' },
  { handle: 'maya', displayName: 'Maya', accent: 'cyan', bio: 'Party co-host. I own the playlist and the cake logistics.' },
  { handle: 'rhea', displayName: 'Rhea', accent: 'magenta', bio: 'Decor, lights, and the surprise nobody is supposed to know about.' },
  { handle: 'kai', displayName: 'Kai', accent: 'amber', bio: 'Camera in one hand, confetti in the other.' },
];

function birthdayForSeed() {
  const override = process.env.LAVISH_BIRTHDAY;
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) return override;
  const now = new Date();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, '0');
  return `2001-${month}-${day}`;
}

export function seedIfEmpty() {
  if (db.users.length > 0) return;

  const created = [];
  for (const person of CREW) {
    const { salt, hash } = hashPassword(crypto.randomBytes(24).toString('hex'));
    const user = {
      id: id('usr'),
      email: `${person.handle}@lavicloud.app`,
      handle: person.handle,
      displayName: person.displayName,
      bio: person.bio,
      avatarUrl: null,
      accent: person.accent,
      birthday: person.birthdayStar ? birthdayForSeed() : null,
      location: 'LAVI CLOUD',
      pronouns: '',
      birthdayStar: !!person.birthdayStar,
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
    created.push(user);
  }

  const [lavish, maya, rhea, kai] = created;

  for (const member of created) {
    for (const other of created) {
      if (member.id === other.id) continue;
      db.contacts.push({ id: id('con'), ownerId: member.id, contactUserId: other.id, createdAt: nowIso(), favorite: other.id === lavish.id });
    }
  }

  const crew = {
    id: id('cnv'),
    type: 'group',
    name: "Lavish's Birthday Crew",
    avatarUrl: null,
    ownerId: maya.id,
    memberIds: created.map((u) => u.id),
    createdAt: nowIso(),
    updatedAt: nowIso(),
    theme: 'violet',
    description: 'Cake, lights, playlist, surprise. Coordinate here.',
  };
  db.conversations.push(crew);

  const direct = {
    id: id('cnv'),
    type: 'direct',
    name: null,
    ownerId: lavish.id,
    memberIds: [lavish.id, maya.id],
    createdAt: nowIso(),
    updatedAt: nowIso(),
    theme: 'cyan',
  };
  db.conversations.push(direct);

  const script = [
    [maya.id, crew.id, 'Birthday protocol is live. Decor crew check in.'],
    [rhea.id, crew.id, 'Lights are sorted — violet and cyan, full cinematic.'],
    [kai.id, crew.id, 'Camera charged. I am getting the entrance shot at 8.'],
    [lavish.id, crew.id, 'I am pretending I have not seen this chat.'],
    [maya.id, direct.id, 'You are not allowed to plan your own birthday. Stand down.'],
    [lavish.id, direct.id, 'Fine. But there better be cake.'],
  ];

  for (const [senderId, conversationId, body] of script) {
    db.messages.push({
      id: id('msg'),
      conversationId,
      senderId,
      body,
      kind: 'text',
      mediaUrl: null,
      mediaType: null,
      createdAt: nowIso(),
      readBy: [senderId],
    });
  }

  db.statuses.push({
    id: id('sts'),
    userId: maya.id,
    kind: 'text',
    text: 'Three days of prep. Zero leaks. The crew is locked in.',
    caption: '',
    mediaUrl: null,
    mediaType: null,
    background: 'violet',
    createdAt: nowIso(),
    expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString(),
    viewers: [],
  });

  save();
}

/** New members join the birthday crew so the app is alive from the first second. */
export function onboardUser(user) {
  const lavish = findUserByHandle('lavish');
  const maya = findUserByHandle('maya');
  const crew = db.conversations.find((c) => c.type === 'group' && c.name === "Lavish's Birthday Crew");
  const seeded = db.users.filter((u) => u.id !== user.id && (u.birthdayStar || ['maya', 'rhea', 'kai'].includes(u.handle)));

  for (const person of seeded) {
    if (!db.contacts.some((c) => c.ownerId === user.id && c.contactUserId === person.id)) {
      db.contacts.push({ id: id('con'), ownerId: user.id, contactUserId: person.id, createdAt: nowIso(), favorite: !!person.birthdayStar });
    }
    if (!db.contacts.some((c) => c.ownerId === person.id && c.contactUserId === user.id)) {
      db.contacts.push({ id: id('con'), ownerId: person.id, contactUserId: user.id, createdAt: nowIso(), favorite: false });
    }
  }

  if (crew && !crew.memberIds.includes(user.id)) {
    crew.memberIds.push(user.id);
    crew.updatedAt = nowIso();
    db.messages.push({
      id: id('msg'),
      conversationId: crew.id,
      senderId: maya ? maya.id : user.id,
      body: `${user.displayName} just joined the crew. Welcome in — the plan is pinned in the status tab.`,
      kind: 'system',
      mediaUrl: null,
      mediaType: null,
      createdAt: nowIso(),
      readBy: [maya ? maya.id : user.id],
    });
  }

  if (lavish) {
    const direct = db.conversations.find(
      (c) => c.type === 'direct' && c.memberIds.length === 2 && c.memberIds.includes(lavish.id) && c.memberIds.includes(user.id),
    );
    if (!direct) {
      const conv = {
        id: id('cnv'),
        type: 'direct',
        name: null,
        ownerId: lavish.id,
        memberIds: [lavish.id, user.id],
        createdAt: nowIso(),
        updatedAt: nowIso(),
        theme: 'violet',
      };
      db.conversations.push(conv);
      db.messages.push({
        id: id('msg'),
        conversationId: conv.id,
        senderId: lavish.id,
        body: `Hey ${user.displayName} — thanks for joining the birthday specials. Drop a status so the crew knows you are here.`,
        kind: 'text',
        mediaUrl: null,
        mediaType: null,
        createdAt: nowIso(),
        readBy: [lavish.id],
      });
    }
  }

  db.notifications.push({
    id: id('ntf'),
    userId: user.id,
    type: 'welcome',
    title: 'Welcome to LAVI CLOUD',
    body: 'You are in the birthday crew. Say hi in the group chat.',
    link: '/chats',
    actorId: maya ? maya.id : null,
    read: false,
    createdAt: nowIso(),
  });

  save();
}
