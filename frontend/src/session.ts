import { create } from 'zustand';
import type { Role } from '@cockpit/protocol';

export interface Me {
  sessionId: string;
  token: string;
  role: Role;
  name: string;
  /** server clock minus browser clock, so data age is judged by the server's time */
  clockOffset: number;
}

const KEY = 'hw.session';
const load = (): Me | null => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Me | null;
  } catch {
    return null;
  }
};

export const useSession = create<{ me: Me | null; signIn: (me: Me) => void; signOut: () => void }>((set) => ({
  me: load(),
  signIn(me) {
    sessionStorage.setItem(KEY, JSON.stringify(me));
    set({ me });
  },
  signOut() {
    sessionStorage.removeItem(KEY);
    sessionStorage.removeItem('hw.incident');
    set({ me: null });
  },
}));

export const getToken = (): string | undefined => useSession.getState().me?.token;
export const serverNow = (): number => Date.now() + (useSession.getState().me?.clockOffset ?? 0);
