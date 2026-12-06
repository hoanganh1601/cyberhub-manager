import type { EmployeeSession, SessionState } from "@cyberhub/api-contract";

export type StaffRoutePath =
  | "/"
  | "/customers"
  | "/invoices"
  | "/pos"
  | "/revenue"
  | "/backoffice"
  | "/admin"
  | "/assistant"
  | "/customer-preview";

export function isSeparatedAdminSession(
  actor: EmployeeSession | null | undefined,
  session: SessionState | null | undefined,
): boolean {
  return session?.rbac_policy === "separated" && actor?.role === "ADMIN";
}

/**
 * Single source of truth for staff UI route visibility and navigation guards
 * across Sidebar, Command Palette, Login redirect, and React Router.
 */
export function canAccessStaffRoute(
  path: StaffRoutePath,
  actor: EmployeeSession | null | undefined,
  session: SessionState | null | undefined,
  can: (permission: string) => boolean,
): boolean {
  if (!actor) return false;
  if (isSeparatedAdminSession(actor, session)) {
    return path === "/admin" || path === "/assistant";
  }

  switch (path) {
    case "/":
      return can("operate");
    case "/customers":
      return can("view_customers");
    case "/invoices":
      return can("operate") || can("export_invoice");
    case "/pos":
      return can("pos_view_orders");
    case "/revenue":
      return can("view_revenue");
    case "/backoffice":
      return (
        can("shift_view") ||
        can("inventory_view") ||
        can("maintenance_view") ||
        can("procurement_view") ||
        can("commercial_view")
      );
    case "/admin":
      return (
        can("manage_stores") ||
        can("manage_employees") ||
        can("manage_employee_credentials") ||
        can("manage_promotions") ||
        can("manage_rewards")
      );
    case "/assistant":
      return (
        can("operate") ||
        can("view_revenue") ||
        can("pos_view_orders") ||
        can("inventory_view") ||
        can("maintenance_view")
      );
    case "/customer-preview":
      return can("view_revenue") || can("manage_rewards");
    default:
      return false;
  }
}

export function defaultStaffRoute(
  actor: EmployeeSession | null | undefined,
  session: SessionState | null | undefined,
  can: (permission: string) => boolean,
): StaffRoutePath {
  if (!actor) return "/";
  if (isSeparatedAdminSession(actor, session) || actor.role === "ADMIN") return "/admin";
  if (actor.role === "DIRECTOR") return "/revenue";
  if (actor.role === "KITCHEN") return "/pos";
  if (actor.role === "INVENTORY") return "/backoffice";
  if (can("operate")) return "/";
  if (can("pos_view_orders")) return "/pos";
  if (can("inventory_view") || can("procurement_view")) return "/backoffice";
  if (can("view_revenue")) return "/revenue";
  return "/admin";
}

export function backofficeNavLabel(actorRole?: string): string {
  if (actorRole === "INVENTORY") return "Kho · Mua hàng · Bảo trì";
  if (actorRole === "KITCHEN") return "Kho · Bảo trì";
  if (actorRole === "DIRECTOR") return "Mua hàng · Đối tác";
  return "Kho · Ca · Bảo trì";
}
