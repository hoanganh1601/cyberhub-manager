import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AuthTokens,
  ChangeEmployeePasswordPayload,
  CustomerSession,
  EmployeeSession,
  RegisterCustomerPayload,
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
    totp_code?: string;
  }) => Promise<AuthTokens>;
  register: (
    payload: Omit<RegisterCustomerPayload, "client_type"> & {
      client_type?: "WEB" | "MOBILE";
      privacy_consent?: boolean;
    },
  ) => Promise<AuthTokens>;
  changePassword: (payload: ChangeEmployeePasswordPayload) => Promise<AuthTokens>;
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
      totp_code?: string;
    }) => api.auth.login(payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  const registerMutation = useMutation({
    mutationFn: (
      payload: Omit<RegisterCustomerPayload, "client_type"> & {
        client_type?: "WEB" | "MOBILE";
        privacy_consent?: boolean;
      },
    ) => api.auth.register(payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  const changePasswordMutation = useMutation({
    mutationFn: (payload: ChangeEmployeePasswordPayload) => api.auth.changePassword(payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: AUTH_SESSION_KEY });
    },
  });

  const logoutMutation = useMutation({
    mutationFn: async () => {
      await queryClient.cancelQueries();
      await api.auth.logout();
    },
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
      register: (payload) => registerMutation.mutateAsync(payload),
      changePassword: (payload) => changePasswordMutation.mutateAsync(payload),
      logout: async () => {
        await logoutMutation.mutateAsync();
      },
      switchStore: (storeId) => switchStoreMutation.mutateAsync(storeId),
    };
  }, [
    sessionQuery.data,
    sessionQuery.isLoading,
    loginMutation,
    registerMutation,
    changePasswordMutation,
    logoutMutation,
    switchStoreMutation,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
