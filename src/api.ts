export type Accent = 'violet' | 'cyan' | 'magenta' | 'amber' | 'emerald';

export interface Privacy {
  messagePermission: 'contacts' | 'everyone' | 'nobody';
  statusVisibility: 'contacts' | 'everyone';
  showOnline: boolean;
  readReceipts: boolean;
  allowCalls: boolean;
}

export interface User {
  id: string;
  handle: string;
  displayName: string;
  bio?: string;
  avatarUrl?: string | null;
  birthday?: string | null;
  location?: string;
  pronouns?: string;
  accent?: Accent;
  birthdayStar?: boolean;
  createdAt?: string;
  privacy?: Privacy;
  online?: boolean;
  lastSeen?: string | null;
  email?: string;
  isContact?: boolean;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  sender: { id: string; displayName: string; avatarUrl: string | null; accent: Accent; birthdayStar?: boolean };
  body: string;
  kind: 'text' | 'image' | 'video' | 'system';
  mediaUrl: string | null;
  mediaType: 'image' | 'video' | null;
  aiGenerated?: boolean;
  createdAt: string;
  mine: boolean;
  readCount: number;
  readByMe: boolean;
}

export interface Conversation {
  id: string;
  type: 'direct' | 'group';
  name: string;
  avatarUrl: string | null;
  description?: string;
  theme?: string;
  ownerId: string;
  members: User[];
  memberCount: number;
  peerId: string | null;
  peerOnline: boolean;
  lastMessage: Message | null;
  unread: number;
  updatedAt: string;
}

export interface StatusItem {
  id: string;
  kind: 'text' | 'image' | 'video';
  text: string;
  caption: string;
  mediaUrl: string | null;
  mediaType: 'image' | 'video' | null;
  background: string;
  createdAt: string;
  expiresAt?: string;
  mine: boolean;
  viewed: boolean;
  viewCount?: number;
  user: User;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  createdAt: string;
  actor?: User | null;
}

export interface BirthdayInfo {
  appName: string;
  tagline: string;
  star: User | null;
  birthday: string | null;
  next: { date: string; daysUntil: number; isToday: boolean; isSeason: boolean } | null;
  portraitUrl: string;
  bbUrl: string;
  crewCount: number;
}

export interface AiStatus {
  configured: boolean;
  mode: 'provider' | 'offline';
  model: string;
  provider: string;
  features: string[];
}

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers || {}),
    },
    ...options,
  });
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json().catch(() => ({})) : null;
  if (!res.ok) {
    throw new ApiError((data && data.error) || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

const get = <T = any>(path: string) => request<T>(path);
const post = <T = any>(path: string, body?: any) =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const patch = <T = any>(path: string, body?: any) =>
  request<T>(path, { method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body) });
const del = <T = any>(path: string) => request<T>(path, { method: 'DELETE' });

export const api = {
  me: () => get<{ user: User; stats: any }>('/api/auth/me'),
  login: (email: string, password: string) => post<{ user: User }>('/api/auth/login', { email, password }),
  register: (payload: { email: string; password: string; displayName: string; handle?: string; birthday?: string }) =>
    post<{ user: User }>('/api/auth/register', payload),
  logout: () => post('/api/auth/logout'),
  birthday: () => get<BirthdayInfo>('/api/birthday'),
  overview: () => get<any>('/api/overview'),

  updateProfile: (payload: any) => patch<{ user: User }>('/api/profile', payload),
  uploadAvatar: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    form.append('purpose', 'avatar');
    return request<{ user: User }>('/api/profile/avatar', { method: 'POST', body: form });
  },
  changePassword: (current: string, next: string) => post('/api/profile/password', { current, next }),

  people: () => get<{ contacts: any[]; suggestions: User[] }>('/api/people'),
  searchUsers: (q: string) => get<{ results: User[] }>(`/api/users/search?q=${encodeURIComponent(q)}`),
  addContact: (handle: string) => post<{ user: User }>('/api/people', { handle }),
  removeContact: (userId: string) => del(`/api/people/${userId}`),
  favoriteContact: (contactId: string) => post<{ favorite: boolean }>(`/api/people/${contactId}/favorite`),

  conversations: () => get<{ conversations: Conversation[] }>('/api/conversations'),
  conversation: (id: string) => get<{ conversation: Conversation; messages: Message[] }>(`/api/conversations/${id}`),
  createDirect: (userId: string) => post<{ conversation: Conversation }>('/api/conversations', { type: 'direct', userId }),
  createGroup: (payload: { name: string; memberIds: string[]; description?: string; theme?: string }) =>
    post<{ conversation: Conversation }>('/api/conversations', { type: 'group', ...payload }),
  addMembers: (id: string, memberIds: string[]) => post(`/api/conversations/${id}/members`, { memberIds }),
  leaveConversation: (id: string) => post(`/api/conversations/${id}/leave`),
  sendMessage: (id: string, payload: { body?: string; kind?: string; mediaUrl?: string; mediaType?: string; aiGenerated?: boolean }) =>
    post<{ message: Message }>(`/api/conversations/${id}/messages`, payload),
  markRead: (id: string) => post(`/api/conversations/${id}/read`),
  typing: (id: string) => post(`/api/conversations/${id}/typing`).catch(() => null),

  statuses: () => get<{ statuses: StatusItem[] }>('/api/statuses'),
  postStatus: (payload: { kind: string; text?: string; caption?: string; mediaUrl?: string; mediaType?: string; background?: string }) =>
    post<{ status: StatusItem }>('/api/statuses', payload),
  viewStatus: (id: string) => post(`/api/statuses/${id}/view`),
  deleteStatus: (id: string) => del(`/api/statuses/${id}`),

  notifications: () => get<{ notifications: Notification[]; unread: number }>('/api/notifications'),
  readNotifications: (ids?: string[]) => post('/api/notifications/read', ids ? { ids } : {}),

  callsHistory: () => get<{ calls: any[] }>('/api/calls/history'),
  startCall: (conversationId: string, kind: 'audio' | 'video') => post<{ call: any; ringing: number }>('/api/calls', { conversationId, kind }),
  answerCall: (id: string, accept: boolean) => post(`/api/calls/${id}/answer`, { accept }),
  callSignal: (id: string, payload: { to?: string; type: 'offer' | 'answer' | 'ice'; payload: any }) =>
    post<{ ok: boolean; delivered: boolean }>(`/api/calls/${id}/signal`, payload),
  endCall: (id: string) => post(`/api/calls/${id}/end`),

  aiStatus: () => get<AiStatus>('/api/ai/status'),
  aiChat: (message: string) => post<{ mode: string; model: string; reply: string; error: string | null }>('/api/ai/chat', { message }),
  aiHistory: () => get<{ messages: any[] }>('/api/ai/history'),
  aiWish: (payload: { recipientName?: string; tone?: string; details?: string; senderName?: string }) =>
    post<{ mode: string; model: string; text: string; error: string | null }>('/api/ai/wish', payload),
  aiSuggest: (conversationId: string) =>
    post<{ mode: string; model: string; suggestions: string[]; error: string | null }>('/api/ai/suggest', { conversationId }),
  aiSummary: (conversationId: string) =>
    post<{ mode: string; model: string; summary: string; error: string | null }>('/api/ai/summary', { conversationId }),

  upload: (file: File, purpose: 'status' | 'message' | 'group' | 'avatar') => {
    const form = new FormData();
    form.append('file', file);
    form.append('purpose', purpose);
    return request<{ url: string; mediaType: 'image' | 'video'; size: number; mime: string }>('/api/upload', {
      method: 'POST',
      body: form,
    });
  },
};

export { ApiError };

export const timeAgo = (iso?: string | null) => {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

export const clockTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';

export const initials = (name?: string) =>
  (name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');
