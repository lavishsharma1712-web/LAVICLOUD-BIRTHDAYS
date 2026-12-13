/**
 * LAVI AI — provider integration with an explicitly labelled offline composer.
 *
 * A real provider is used whenever OPENAI_API_KEY is configured (any
 * OpenAI-compatible endpoint via AI_BASE_URL / AI_MODEL). Without a key the
 * routes still work, but every response reports mode: "offline" so the client
 * can label it honestly instead of pretending it came from a model.
 */

const API_KEY = process.env.OPENAI_API_KEY || process.env.AI_API_KEY || '';
const BASE_URL = (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const MODEL = process.env.AI_MODEL || 'gpt-4o-mini';

export function aiStatus() {
  return {
    configured: !!API_KEY,
    mode: API_KEY ? 'provider' : 'offline',
    model: API_KEY ? MODEL : 'lavi-local-composer',
    provider: API_KEY ? new URL(BASE_URL).host : 'local',
    features: ['birthday-wish', 'reply-suggestions', 'chat-recap', 'assistant'],
  };
}

export async function complete({ system, messages, maxTokens = 420, temperature = 0.8 }) {
  if (!API_KEY) return { mode: 'offline', text: null, model: 'lavi-local-composer' };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        temperature,
        max_tokens: maxTokens,
        messages: [{ role: 'system', content: system }, ...messages],
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return {
        mode: 'error',
        text: null,
        model: MODEL,
        error: `Provider responded ${res.status}${detail ? `: ${detail.slice(0, 180)}` : ''}`,
      };
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim() || '';
    if (!text) return { mode: 'error', text: null, model: MODEL, error: 'Provider returned an empty completion.' };
    return { mode: 'provider', text, model: MODEL };
  } catch (err) {
    return {
      mode: 'error',
      text: null,
      model: MODEL,
      error: err.name === 'AbortError' ? 'Provider request timed out.' : `Provider request failed: ${err.message}`,
    };
  }
}

/* --------------------------- offline composer --------------------------- */

const TONES = {
  heartfelt: {
    open: ['Happy birthday, {name}.', '{name} — today the whole sky is yours.', 'It is finally here, {name}.'],
    body: [
      'I keep thinking about how much lighter every room gets when you walk in, and today is the one day the universe gets to celebrate that back.',
      'You have a way of making ordinary days feel like something worth remembering. Today is our turn to make one for you.',
      'Years pass, calendars change, and somehow you keep becoming a better version of the person everyone already admired.',
    ],
    close: ['Here is to the best year yet.', 'Wishing you soft joy and loud laughter.', 'With you, always.'],
  },
  playful: {
    open: ['Happy birthday, {name}!', 'Alert the group chat: {name} has levelled up.', '{name}, you are legally the main character today.'],
    body: [
      'Cake first, responsibilities never. The birthday crew has been planning this and you are not allowed to peek.',
      'You get one free pass for every questionable decision this year. Use them wisely. Or do not.',
      'Statistics show that people born today are 100% more likely to be you, which is a great statistic.',
    ],
    close: ['Cake is mandatory.', 'See you on the dance floor.', 'Do not check the group chat, we swear.'],
  },
  cinematic: {
    open: ['{name}, this is your opening scene.', 'Happy birthday, {name}. Cue the lights.', 'Tonight belongs to {name}.'],
    body: [
      'Some people arrive in a room; you arrive in a whole atmosphere. Neon, static, the good kind of noise.',
      'Every great story has a chapter where the hero finally gets celebrated. This is that chapter.',
      'The credits never roll on you. Only new episodes, better lighting, louder sound.',
    ],
    close: ['Roll the credits, start the year.', 'Lights up. Story on.', 'Endless encore.'],
  },
  short: {
    open: ['Happy birthday, {name}.', '{name}!', 'Big day, {name}.'],
    body: ['Glad you exist. Genuinely.', 'You make the world less boring.', 'Celebrating you today, exactly as you are.'],
    close: ['Love you.', 'Cake time.', 'Onwards.'],
  },
};

function pick(list, seed) {
  return list[seed % list.length];
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function offlineWish({ recipientName = 'Lavish', tone = 'heartfelt', details = '', senderName = '' } = {}) {
  const set = TONES[tone] || TONES.heartfelt;
  const seed = hashString(`${recipientName}|${tone}|${details}|${Date.now() % 1000}`);
  const parts = [pick(set.open, seed), pick(set.body, seed + 1)];
  if (details) parts.push(details.trim().replace(/\.$/, '') + '.');
  parts.push(pick(set.close, seed + 2));
  if (senderName) parts.push(`— ${senderName}`);
  return parts.join(' ');
}

export function offlineSuggestions(recent = []) {
  const last = recent[recent.length - 1]?.body || '';
  const lower = last.toLowerCase();
  if (/cake|food|dinner|restaurant|menu/.test(lower)) {
    return ['I am bringing the cake, no arguments.', 'Save me a slice with extra frosting.', 'I can be there by 7 — need anything else?'];
  }
  if (/\?$/.test(last.trim())) {
    return ['Yes, count me in.', 'Give me ten minutes and I will confirm.', 'Let me check and get right back to you.'];
  }
  if (/party|plan|surprise|decor|lights|music/.test(lower)) {
    return ['The lights and playlist are handled.', 'Send me the final plan and I will lock it in.', 'This is going to be unreal — what time do we start?'];
  }
  return ['Say less, I am on it.', 'That sounds perfect for Lavish.', 'Adding this to the birthday plan now.'];
}

export function offlineRecap(messages = [], { groupName = 'this chat' } = {}) {
  const people = [...new Set(messages.map((m) => m.senderName).filter(Boolean))];
  const topics = messages
    .map((m) => (m.body || '').trim())
    .filter((b) => b.length > 0)
    .slice(-8);
  const lines = [
    `Recap of ${groupName}: ${messages.length} message${messages.length === 1 ? '' : 's'} from ${people.length || 1} ${people.length === 1 ? 'person' : 'people'}.`,
    people.length ? `Voices in the thread: ${people.slice(0, 6).join(', ')}.` : '',
    topics.length ? `Recent beats: ${topics.slice(-3).map((t) => `“${t.slice(0, 70)}${t.length > 70 ? '…' : ''}”`).join(' · ')}` : 'No messages to summarise yet.',
    'Open actions: confirm the time, lock the cake, and share the plan with the crew.',
  ];
  return lines.filter(Boolean).join('\n');
}

export async function generateWish(params) {
  const { recipientName = 'Lavish', tone = 'heartfelt', details = '', senderName = '' } = params;
  const result = await complete({
    system:
      'You are LAVI AI, a warm, cinematic birthday-wish writer inside a private birthday app. ' +
      'Write short, human, specific birthday messages. No emojis unless asked, no clichés like "another year older", ' +
      'no quotation marks around the message, 60-90 words, one paragraph plus an optional sign-off line.',
    messages: [
      {
        role: 'user',
        content:
          `Write a birthday message for ${recipientName}. Tone: ${tone}.` +
          (details ? ` Personal details to weave in: ${details}.` : '') +
          (senderName ? ` Sign it as ${senderName}.` : ''),
      },
    ],
    maxTokens: 320,
    temperature: 0.9,
  });
  if (result.text) return { ...result, text: result.text };
  if (result.mode === 'error') return result;
  return { ...result, text: offlineWish(params) };
}

export async function suggestReplies({ messages = [], contactName = 'them' }) {
  const transcript = messages
    .slice(-8)
    .map((m) => `${m.senderName || 'Someone'}: ${m.body || '[media]'}`)
    .join('\n');
  const result = await complete({
    system:
      'You write 3 short chat reply suggestions for the user in a private birthday app. ' +
      'Reply with exactly three lines, each a ready-to-send message under 18 words, no numbering, no quotes.',
    messages: [{ role: 'user', content: `Recent conversation with ${contactName}:\n${transcript}\n\nThree replies:` }],
    maxTokens: 160,
    temperature: 0.9,
  });
  if (result.text) {
    const lines = result.text
      .split('\n')
      .map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 3);
    if (lines.length) return { ...result, suggestions: lines };
  }
  if (result.mode === 'error') return result;
  return { ...result, suggestions: offlineSuggestions(messages) };
}

export async function summarizeChat({ messages = [], groupName = 'this chat' }) {
  const transcript = messages
    .slice(-40)
    .map((m) => `${m.senderName || 'Someone'}: ${m.body || '[media]'}`)
    .join('\n');
  const result = await complete({
    system:
      'You summarise group chats for a birthday app. Reply in at most 5 short lines: what is decided, what is pending, who is doing what.',
    messages: [{ role: 'user', content: `Chat "${groupName}":\n${transcript}\n\nSummary:` }],
    maxTokens: 260,
    temperature: 0.5,
  });
  if (result.text) return result;
  if (result.mode === 'error') return result;
  return { ...result, text: offlineRecap(messages, { groupName }) };
}

export async function assistantReply({ message = '', history = [], context = '' }) {
  const result = await complete({
    system:
      'You are LAVI AI inside LAVI CLOUD - BIRTHDAY SPECIALS, a private birthday app for Lavish. ' +
      'Be concise, warm and practical: help plan the birthday, draft messages, suggest gifts, organise the crew. ' +
      'You cannot see other users private data. Answer in under 120 words unless asked for a list.' +
      (context ? ` App context: ${context}` : ''),
    messages: [...history.slice(-8).map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: message }],
    maxTokens: 400,
    temperature: 0.7,
  });
  if (result.text) return result;
  if (result.mode === 'error') return result;
  const fallback = [
    'Here is a plan I can help with right now:',
    '1. Lock the date and time for the birthday moment.',
    '2. Split the crew into cake, decor and playlist.',
    '3. Draft the invite in the birthday group and let me tighten the wording.',
    '',
    `You said: “${String(message).slice(0, 120)}”. Add an AI provider key in Settings to get live model answers here.`,
  ].join('\n');
  return { ...result, text: fallback };
}
