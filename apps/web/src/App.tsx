import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { AppShell } from "@/components/AppShell";
import { BrandLogo } from "@/components/BrandLogo";
import { AuthProvider, useAuth } from "@/lib/auth";
import { SseProvider } from "@/lib/sse";
import { ThemeProvider, useTheme } from "@/lib/theme";
import { AiAssistantPage } from "@/pages/AiAssistantPage";
import { BillingRefundsPage } from "@/pages/BillingRefundsPage";
import { CustomerEmailPage } from "@/pages/CustomerEmailPage";
import { CustomerPortalPage } from "@/pages/CustomerPortalPage";
import { CustomersWalletPage } from "@/pages/CustomersWalletPage";
import { FloorOperationsPage } from "@/pages/FloorOperationsPage";
import { LoginPage } from "@/pages/LoginPage";
import { OrganizationAdminPage } from "@/pages/OrganizationAdminPage";
import { PosKitchenPage } from "@/pages/PosKitchenPage";
import { RevenueForecastPage } from "@/pages/RevenueForecastPage";
import { StoreLogisticsPage } from "@/pages/StoreLogisticsPage";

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

function RequireOperationalStaff({ children }: { children: ReactNode }) {
  const { actor, session } = useAuth();
  if (session?.rbac_policy === "separated" && actor?.role === "ADMIN") {
    return <Navigate to="/admin" replace />;
  }
  return <>{children}</>;
}

function RequireCustomer({ children }: { children: ReactNode }) {
  const { customer, actor, isLoading } = useAuth();
  if (isLoading) return <FullPageLoader />;
  if (actor && !customer) return <Navigate to={actor.role === "ADMIN" ? "/admin" : "/"} replace />;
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
                <Route path="/activate" element={<CustomerEmailPage />} />
                <Route path="/reset-password" element={<CustomerEmailPage />} />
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
                  <Route
                    index
                    element={
                      <RequireOperationalStaff>
                        <FloorOperationsPage />
                      </RequireOperationalStaff>
                    }
                  />
                  <Route
                    path="/customers"
                    element={
                      <RequireOperationalStaff>
                        <CustomersWalletPage />
                      </RequireOperationalStaff>
                    }
                  />
                  <Route
                    path="/invoices"
                    element={
                      <RequireOperationalStaff>
                        <BillingRefundsPage />
                      </RequireOperationalStaff>
                    }
                  />
                  <Route
                    path="/revenue"
                    element={
                      <RequireOperationalStaff>
                        <RevenueForecastPage />
                      </RequireOperationalStaff>
                    }
                  />
                  <Route
                    path="/pos"
                    element={
                      <RequireOperationalStaff>
                        <PosKitchenPage />
                      </RequireOperationalStaff>
                    }
                  />
                  <Route
                    path="/backoffice"
                    element={
                      <RequireOperationalStaff>
                        <StoreLogisticsPage />
                      </RequireOperationalStaff>
                    }
                  />
                  <Route path="/admin" element={<OrganizationAdminPage />} />
                  <Route
                    path="/assistant"
                    element={
                      <RequireOperationalStaff>
                        <AiAssistantPage />
                      </RequireOperationalStaff>
                    }
                  />
                  <Route
                    path="/customer-preview"
                    element={
                      <RequireOperationalStaff>
                        <CustomerPortalPage previewMode />
                      </RequireOperationalStaff>
                    }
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
