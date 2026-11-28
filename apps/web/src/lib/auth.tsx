import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AuthTokens,
  CustomerSession,
  EmployeeSession,
  SessionState,
} from "@cyberhub/api-contract";
import { api } from "./api";

interface AuthContextValue {
  session: SessionState | undefined;
  actor: EmployeeSession | null;
  customer: CustomerSession | null;
  permissions: Set<string>;
  isLoading: boolean;
  can: (permission: string) => boolean;
  login: (payload: {
    username: string;
    password: string;
    kind?: "staff" | "customer";
    device_label?: string;
  }) => Promise<AuthTokens>;
  logout: () => Promise<void>;
  switchStore: (storeId: number) => Promise<AuthTokens>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AUTH_SESSION_KEY = ["auth", "session"] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const sessionQuery = useQuery({
    queryKey: AUTH_SESSION_KEY,
    queryFn: () => api.auth.session(),
    staleTime: 60_000,
    retry: false,
  });

  const loginMutation = useMutation({
    mutationFn: (payload: {
      username: string;
      password: string;
      kind?: "staff" | "customer";
      device_label?: string;
    }) => api.auth.login(payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  const logoutMutation = useMutation({
    mutationFn: () => api.auth.logout(),
    onSuccess: async () => {
      queryClient.clear();
      await queryClient.invalidateQueries({ queryKey: AUTH_SESSION_KEY });
    },
  });

  const switchStoreMutation = useMutation({
    mutationFn: (storeId: number) => api.stores.switchStore(storeId),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  const value = useMemo<AuthContextValue>(() => {
    const data = sessionQuery.data;
    const permSet = new Set(data?.permissions ?? []);
    return {
      session: data,
      actor: data?.actor ?? null,
      customer: data?.customer ?? null,
      permissions: permSet,
      isLoading: sessionQuery.isLoading,
      can: (permission: string) => permSet.has(permission),
      login: (payload) => loginMutation.mutateAsync(payload),
      logout: async () => {
        await logoutMutation.mutateAsync();
      },
      switchStore: (storeId) => switchStoreMutation.mutateAsync(storeId),
    };
  }, [sessionQuery.data, sessionQuery.isLoading, loginMutation, logoutMutation, switchStoreMutation]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
