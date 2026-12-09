import { createContext, useContext } from 'react';
import type { SessionInfo } from './api';

export const SessionCtx = createContext<SessionInfo | null>(null);
export const useSession = () => useContext(SessionCtx)!;
