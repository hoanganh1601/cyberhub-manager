import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { AppShell } from "@/components/AppShell";
import { BrandLogo } from "@/components/BrandLogo";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { AuthProvider, useAuth } from "@/lib/auth";
import { canAccessStaffRoute, defaultStaffRoute, type StaffRoutePath } from "@/lib/rbac";
import { SseProvider } from "@/lib/sse";
import { ThemeProvider, useTheme } from "@/lib/theme";

// Route-level code splitting: each module loads on demand when visited.
const AiAssistantPage = lazy(() =>
  import("@/pages/AiAssistantPage").then((m) => ({ default: m.AiAssistantPage })),
);
const BillingRefundsPage = lazy(() =>
  import("@/pages/BillingRefundsPage").then((m) => ({ default: m.BillingRefundsPage })),
);
const CustomerEmailPage = lazy(() =>
  import("@/pages/CustomerEmailPage").then((m) => ({ default: m.CustomerEmailPage })),
);
const CustomerPortalPage = lazy(() =>
  import("@/pages/CustomerPortalPage").then((m) => ({ default: m.CustomerPortalPage })),
);
const CustomersWalletPage = lazy(() =>
  import("@/pages/CustomersWalletPage").then((m) => ({ default: m.CustomersWalletPage })),
);
const FloorOperationsPage = lazy(() =>
  import("@/pages/FloorOperationsPage").then((m) => ({ default: m.FloorOperationsPage })),
);
const LoginPage = lazy(() =>
  import("@/pages/LoginPage").then((m) => ({ default: m.LoginPage })),
);
const OrganizationAdminPage = lazy(() =>
  import("@/pages/OrganizationAdminPage").then((m) => ({ default: m.OrganizationAdminPage })),
);
const PosKitchenPage = lazy(() =>
  import("@/pages/PosKitchenPage").then((m) => ({ default: m.PosKitchenPage })),
);
const RevenueForecastPage = lazy(() =>
  import("@/pages/RevenueForecastPage").then((m) => ({ default: m.RevenueForecastPage })),
);
const StoreLogisticsPage = lazy(() =>
  import("@/pages/StoreLogisticsPage").then((m) => ({ default: m.StoreLogisticsPage })),
);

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

function RouteFallback() {
  return (
    <div className="flex min-h-[45vh] items-center justify-center">
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface px-5 py-3 text-sm text-fg-muted shadow-sm">
        <span className="h-2.5 w-2.5 animate-ping rounded-full bg-cyan-400" />
        Đang tải phân hệ...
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

function RequireRouteAccess({
  path,
  children,
}: {
  path: StaffRoutePath;
  children: ReactNode;
}) {
  const { actor, session, can } = useAuth();
  if (!canAccessStaffRoute(path, actor, session, can)) {
    return <Navigate to={defaultStaffRoute(actor, session, can)} replace />;
  }
  return <Suspense fallback={<RouteFallback />}>{children}</Suspense>;
}

function RequireCustomer({ children }: { children: ReactNode }) {
  const { customer, actor, session, can, isLoading } = useAuth();
  if (isLoading) return <FullPageLoader />;
  if (actor && !customer) return <Navigate to={defaultStaffRoute(actor, session, can)} replace />;
  if (!customer) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function ThemedToaster() {
  const { theme } = useTheme();
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return (
    <Toaster
      theme={theme}
      position={isMobile ? "top-center" : "bottom-right"}
      richColors
      closeButton
    />
  );
}

export function App() {
  return (
    <ErrorBoundary
      title="Ứng dụng gặp sự cố ngoài dự kiến"
      description="Phiên làm việc của bạn vẫn an toàn. Hãy nhấn Thử lại hoặc Tải lại trang để tiếp tục."
    >
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <AuthProvider>
            <SseProvider>
              <BrowserRouter>
                <Suspense fallback={<FullPageLoader />}>
                  <Routes>
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/activate" element={<CustomerEmailPage />} />
                    <Route path="/reset-password" element={<CustomerEmailPage />} />
                    <Route
                      path="/customer"
                      element={
                        <RequireCustomer>
                          <ErrorBoundary>
                            <CustomerPortalPage />
                          </ErrorBoundary>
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
                          <RequireRouteAccess path="/">
                            <FloorOperationsPage />
                          </RequireRouteAccess>
                        }
                      />
                      <Route
                        path="/customers"
                        element={
                          <RequireRouteAccess path="/customers">
                            <CustomersWalletPage />
                          </RequireRouteAccess>
                        }
                      />
                      <Route
                        path="/invoices"
                        element={
                          <RequireRouteAccess path="/invoices">
                            <BillingRefundsPage />
                          </RequireRouteAccess>
                        }
                      />
                      <Route
                        path="/revenue"
                        element={
                          <RequireRouteAccess path="/revenue">
                            <RevenueForecastPage />
                          </RequireRouteAccess>
                        }
                      />
                      <Route
                        path="/pos"
                        element={
                          <RequireRouteAccess path="/pos">
                            <PosKitchenPage />
                          </RequireRouteAccess>
                        }
                      />
                      <Route
                        path="/backoffice"
                        element={
                          <RequireRouteAccess path="/backoffice">
                            <StoreLogisticsPage />
                          </RequireRouteAccess>
                        }
                      />
                      <Route
                        path="/admin"
                        element={
                          <RequireRouteAccess path="/admin">
                            <OrganizationAdminPage />
                          </RequireRouteAccess>
                        }
                      />
                      <Route
                        path="/assistant"
                        element={
                          <RequireRouteAccess path="/assistant">
                            <AiAssistantPage />
                          </RequireRouteAccess>
                        }
                      />
                      <Route
                        path="/customer-preview"
                        element={
                          <RequireRouteAccess path="/customer-preview">
                            <CustomerPortalPage previewMode />
                          </RequireRouteAccess>
                        }
                      />
                    </Route>
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </BrowserRouter>
              <ThemedToaster />
            </SseProvider>
          </AuthProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
