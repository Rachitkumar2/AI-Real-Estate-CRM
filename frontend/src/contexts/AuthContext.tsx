import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { authApi, settingsApi, tokenStore } from '../services/api/client';
import type { AuthPayload, Organization, User } from '../types/api';

interface AuthContextValue {
  user: User | null;
  organization: Organization | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  passwordChanged: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { organizationName: string; name: string; email: string; password: string }) => Promise<void>;
  setWorkspace: (workspace: Organization) => void;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [passwordChanged, setPasswordChanged] = useState(false);

  useEffect(() => {
    const restoreSession = async () => {
      if (!tokenStore.getAccessToken()) {
        setIsLoading(false);
        return;
      }
      try {
        const currentUser = await authApi.me();
        setUser(currentUser);
        setOrganization(currentUser.organization ?? null);
      } catch {
        tokenStore.clear();
      } finally {
        setIsLoading(false);
      }
    };
    void restoreSession();
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    user,
    organization,
    isLoading,
    isAuthenticated: Boolean(user),
    passwordChanged,
    login: async (email, password) => {
      const payload = await authApi.login(email, password) as AuthPayload;
      tokenStore.setTokens(payload);
      setUser(payload.user);
      setOrganization(payload.organization);
      setPasswordChanged(false);
    },
    register: async (input) => {
      const payload = await authApi.register(input) as AuthPayload;
      tokenStore.setTokens(payload);
      setUser(payload.user);
      setOrganization(payload.organization);
      setPasswordChanged(false);
    },
    setWorkspace: setOrganization,
    changePassword: async (currentPassword, newPassword) => {
      await settingsApi.changePassword(currentPassword, newPassword);
      tokenStore.clear();
      setPasswordChanged(true);
      setUser(null);
      setOrganization(null);
    },
    logout: async () => {
      try {
        if (tokenStore.getAccessToken()) await authApi.logout();
      } finally {
        tokenStore.clear();
        setPasswordChanged(false);
        setUser(null);
        setOrganization(null);
      }
    },
  }), [isLoading, organization, passwordChanged, user]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = (): AuthContextValue => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
};
