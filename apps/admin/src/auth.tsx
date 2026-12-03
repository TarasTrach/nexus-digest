import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { getToken, login as apiLogin, setToken, LOGOUT_EVENT } from './api/client';

interface AuthContextValue {
  token: string | null;
  signIn: (password: string) => Promise<void>;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTok] = useState<string | null>(getToken());

  // A 401 anywhere clears the token and bumps us back to the login screen.
  useEffect(() => {
    const onLogout = () => setTok(null);
    window.addEventListener(LOGOUT_EVENT, onLogout);
    return () => window.removeEventListener(LOGOUT_EVENT, onLogout);
  }, []);

  const signIn = useCallback(async (password: string) => {
    await apiLogin(password);
    setTok(getToken());
  }, []);

  const signOut = useCallback(() => {
    setToken(null);
    setTok(null);
  }, []);

  const value = useMemo<AuthContextValue>(() => ({ token, signIn, signOut }), [token, signIn, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
