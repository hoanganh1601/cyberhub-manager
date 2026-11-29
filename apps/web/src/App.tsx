import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { AppShell } from "@/components/AppShell";
import { BrandLogo } from "@/components/BrandLogo";
import { AuthProvider, useAuth } from "@/lib/auth";
import { SseProvider } from "@/lib/sse";
import { ThemeProvider, useTheme } from "@/lib/theme";
import { AdminHubPage } from "@/pages/AdminHubPage";
import { AssistantPage } from "@/pages/AssistantPage";
import { BackofficeOpsPage } from "@/pages/BackofficeOpsPage";
import { CustomerPortalPage } from "@/pages/CustomerPortalPage";
import { CustomersPage } from "@/pages/CustomersPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { InvoicesPage } from "@/pages/InvoicesPage";
import { LoginPage } from "@/pages/LoginPage";
import { PosKdsPage } from "@/pages/PosKdsPage";
import { RevenuePage } from "@/pages/RevenuePage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function FullPageLoader() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4">
      <BrandLogo size="lg" />
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface px-5 py-3 text-sm text-fg-muted shadow-lg">
        <span className="h-2.5 w-2.5 animate-ping rounded-full bg-cyan-400" />
        Đang khởi tạo phiên CyberHub v2...
      </div>
    </div>
  );
}

function RequireStaff({ children }: { children: ReactNode }) {
  const { actor, customer, isLoading } = useAuth();
  if (isLoading) return <FullPageLoader />;
  if (customer && !actor) return <Navigate to="/customer" replace />;
  if (!actor) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RequireCustomer({ children }: { children: ReactNode }) {
  const { customer, actor, isLoading } = useAuth();
  if (isLoading) return <FullPageLoader />;
  if (actor && !customer) return <Navigate to="/" replace />;
  if (!customer) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function ThemedToaster() {
  const { theme } = useTheme();
  return <Toaster theme={theme} position="bottom-right" richColors closeButton />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <SseProvider>
            <BrowserRouter>
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route
                  path="/customer"
                  element={
                    <RequireCustomer>
                      <CustomerPortalPage />
                    </RequireCustomer>
                  }
                />
                <Route
                  element={
                    <RequireStaff>
                      <AppShell />
                    </RequireStaff>
                  }
                >
                  <Route index element={<DashboardPage />} />
                  <Route path="/customers" element={<CustomersPage />} />
                  <Route path="/invoices" element={<InvoicesPage />} />
                  <Route path="/revenue" element={<RevenuePage />} />
                  <Route path="/pos" element={<PosKdsPage />} />
                  <Route path="/backoffice" element={<BackofficeOpsPage />} />
                  <Route path="/admin" element={<AdminHubPage />} />
                  <Route path="/assistant" element={<AssistantPage />} />
                  <Route
                    path="/customer-preview"
                    element={<CustomerPortalPage previewMode />}
                  />
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </BrowserRouter>
            <ThemedToaster />
          </SseProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
