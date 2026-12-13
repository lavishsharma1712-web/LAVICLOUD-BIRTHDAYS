import { createContext, useContext } from 'react';
import type { AiStatus, BirthdayInfo, User } from './api';

export type View = 'dashboard' | 'chats' | 'statuses' | 'people' | 'notifications' | 'profile' | 'ai';

export interface AppState {
  user: User;
  setUser: (user: User) => void;
  birthday: BirthdayInfo | null;
  ai: AiStatus | null;
  view: View;
  navigate: (view: View) => void;
  notify: (message: string, kind?: 'info' | 'error' | 'success') => void;
  refreshBadges: () => void;
}

export const AppCtx = createContext<AppState | null>(null);

export function useApp() {
  const ctx = useContext(AppCtx);
  if (!ctx) throw new Error('AppCtx missing');
  return ctx;
}
