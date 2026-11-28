import React, { createContext, useContext } from 'react';

export interface SessionUser { id: number; first_name: string; last_name: string; email: string; role: string }
export interface Session {
  user: SessionUser;
  settings: Record<string, any>;
  refresh: () => void;
  logout: () => void;
  open: (modal: string, props?: any) => void;
  theme: 'light' | 'dark';
  setTheme: (t: 'light' | 'dark') => void;
}
export const SessionCtx = createContext<Session>(null as any);
export const useSession = () => useContext(SessionCtx);

export function can(user: SessionUser, what: 'admin' | 'write' | 'accounting') {
  if (what === 'admin') return user.role === 'Administrator';
  if (what === 'write') return user.role !== 'Read only';
  if (what === 'accounting') return user.role !== 'Read only' && user.role !== 'Maintenance';
  return true;
}

export const GlobalModalCtx = createContext<(name: string, props?: any) => void>(() => undefined);
export function useOpen() {
  return useContext(SessionCtx).open;
}
export type { React };
