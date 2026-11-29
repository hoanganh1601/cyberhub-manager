import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  Crown,
  FileBadge2,
  Gift,
  KeyRound,
  Pencil,
  Percent,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Ticket,
  Tv,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import type { EmployeeItem, Store } from "@cyberhub/api-contract";
import { Button, Modal, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDateTime, formatVnd, ROLE_LABELS } from "@/lib/utils";

type AdminTab = "stores" | "employees" | "promotions" | "rewards";

interface EmployeeProfileItem {
  id: number;
  employee_id: number | null;
  code: string;
  home_store_id: number;
  full_name: string;
  employment_status: "ACTIVE" | "INACTIVE";
}

export function OrganizationAdminPage() {
  const { actor, session, can } = useAuth();
  const qc = useQueryClient();

  const isSeparated = session?.rbac_policy === "separated";
  const canStores = can("manage_stores");
  const canEmployees = can("manage_employees") || can("manage_employee_credentials");
  const canCreds = can("manage_employee_credentials");
  const canManageHrProfiles = can("manage_employees") && !(isSeparated && actor?.role === "ADMIN");
  const canDirectProvision = canCreds && !isSeparated;
  const canPromos = can("manage_promotions");
  const canRewards = can("manage_rewards") || can("operate");

  const defaultTab: AdminTab = canEmployees
    ? "employees"
    : canStores
      ? "stores"
      : canPromos
        ? "promotions"
        : "rewards";
  const [tab, setTab] = useState<AdminTab>(defaultTab);

  // Store modal
  const [storeModal, setStoreModal] = useState<{ open: boolean; item: Store | null }>({ open: false, item: null });
  const [stCode, setStCode] = useState("");
  const [stName, setStName] = useState("");
  const [stAddr, setStAddr] = useState("");
  const [stStatus, setStStatus] = useState<"ACTIVE" | "INACTIVE">("ACTIVE");

  // HR Employee Profile modal (Step 1: DIRECTOR / MANAGER)
  const [profileModal, setProfileModal] = useState<{ open: boolean; item: EmployeeProfileItem | null }>({
    open: false,
    item: null,
  });
  const [profName, setProfName] = useState("");
  const [profStoreId, setProfStoreId] = useState<number>(actor?.store_id ?? 1);
  const [profStatus, setProfStatus] = useState<"ACTIVE" | "INACTIVE">("ACTIVE");

  // Employee Credential Provision / Edit modal (Step 2: ADMIN)
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [provisionProfile, setProvisionProfile] = useState<EmployeeProfileItem | null>(null);
  const [editingEmp, setEditingEmp] = useState<EmployeeItem | null>(null);
  const [empName, setEmpName] = useState("");
  const [empUser, setEmpUser] = useState("");
  const [empPass, setEmpPass] = useState("");
  const [empRole, setEmpRole] = useState<
    "STAFF" | "KITCHEN" | "INVENTORY" | "MANAGER" | "DIRECTOR" | "ADMIN"
  >("STAFF");
  const [empStatus, setEmpStatus] = useState<"ACTIVE" | "INACTIVE" | "LOCKED">("ACTIVE");
  const [empStoreId, setEmpStoreId] = useState<number>(actor?.store_id ?? 1);

  // Password reset modal
  const [resetTarget, setResetTarget] = useState<EmployeeItem | null>(null);
  const [tempPw, setTempPw] = useState("");

  // Top-up promo modal
  const [promoModalOpen, setPromoModalOpen] = useState(false);
  const [prCode, setPrCode] = useState("");
  const [prName, setPrName] = useState("");
  const [prMin, setPrMin] = useState("100000");
  const [prPct, setPrPct] = useState("15");
  const [prTier, setPrTier] = useState<"BRONZE" | "SILVER" | "GOLD" | "PLATINUM">("BRONZE");

  // Issue voucher modal
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueCatalogId, setIssueCatalogId] = useState("");
  const [issueCustomerId, setIssueCustomerId] = useState("");

  // Loyalty form state
  const [loyEnabled, setLoyEnabled] = useState(true);
  const [loyUnit, setLoyUnit] = useState("10000");
  const [loySilver, setLoySilver] = useState("1000000");
  const [loyGold, setLoyGold] = useState("3000000");
  const [loyPlat, setLoyPlat] = useState("5000000");

  const storesQuery = useQuery({
    queryKey: ["stores"],
    queryFn: () => api.stores.list(),
  });

  const employeesQuery = useQuery({
    queryKey: ["backoffice", "employees"],
    queryFn: () => api.backoffice.employees(),
    enabled: canEmployees && tab === "employees",
  });

  const profilesQuery = useQuery({
    queryKey: ["backoffice", "employee-profiles"],
    queryFn: async () => (await api.backoffice.employeeProfiles()) as unknown as EmployeeProfileItem[],
    enabled: canEmployees && tab === "employees",
  });

  const promosQuery = useQuery({
    queryKey: ["backoffice", "promotions"],
    queryFn: () => api.backoffice.promotions(),
    enabled: canPromos && tab === "promotions",
  });

  const loyaltyQuery = useQuery({
    queryKey: ["backoffice", "loyalty"],
    queryFn: () => api.backoffice.loyalty(),
    enabled: canPromos && tab === "promotions",
  });

  const vouchersQuery = useQuery({
    queryKey: ["backoffice", "vouchers"],
    queryFn: () => api.backoffice.vouchers(),
    enabled: canRewards && tab === "rewards",
  });

  const gameQuery = useQuery({
    queryKey: ["backoffice", "game"],
    queryFn: () => api.backoffice.game(),
    enabled: canRewards && tab === "rewards",
  });

  const adsQuery = useQuery({
    queryKey: ["backoffice", "ads"],
    queryFn: () => api.backoffice.ads(),
    enabled: canRewards && tab === "rewards",
  });

  const customersQuery = useQuery({
    queryKey: ["customers", ""],
    queryFn: () => api.customers.list(""),
    enabled: issueOpen && can("view_customers"),
  });

  useEffect(() => {
    if (loyaltyQuery.data) {
      setLoyEnabled(loyaltyQuery.data.enabled);
      setLoyUnit(String(loyaltyQuery.data.unit_amount));
      setLoySilver(String(loyaltyQuery.data.silver_spend));
      setLoyGold(String(loyaltyQuery.data.gold_spend));
      setLoyPlat(String(loyaltyQuery.data.platinum_spend));
    }
  }, [loyaltyQuery.data]);

  const saveStoreMut = useMutation({
    mutationFn: () => {
      const payload = { code: stCode.trim(), name: stName.trim(), address: stAddr.trim(), status: stStatus };
      return storeModal.item
        ? api.backoffice.updateStore(storeModal.item.id, payload)
        : api.backoffice.createStore(payload);
    },
    onSuccess: () => {
      toast.success(storeModal.item ? "Đã cập nhật cơ sở" : "Đã tạo cơ sở mới");
      void qc.invalidateQueries({ queryKey: ["stores"] });
      setStoreModal({ open: false, item: null });
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu cơ sở"),
  });

  const saveProfileMut = useMutation({
    mutationFn: () => {
      const payload = {
        store_id: profStoreId,
        full_name: profName.trim(),
        employment_status: profStatus,
      };
      return profileModal.item
        ? api.backoffice.updateEmployeeProfile(profileModal.item.id, payload)
        : api.backoffice.createEmployeeProfile(payload);
    },
    onSuccess: () => {
      toast.success(
        profileModal.item
          ? "Đã cập nhật hồ sơ nhân sự"
          : "Đã lập hồ sơ nhân sự mới — chờ Quản trị hệ thống (ADMIN) cấp tài khoản đăng nhập",
      );
      void qc.invalidateQueries({ queryKey: ["backoffice", "employee-profiles"] });
      void qc.invalidateQueries({ queryKey: ["backoffice", "employees"] });
      setProfileModal({ open: false, item: null });
      setProfName("");
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu hồ sơ nhân sự"),
  });

  const saveEmpMut = useMutation({
    mutationFn: () => {
      if (editingEmp) {
        return api.backoffice.updateEmployee(editingEmp.id, {
          store_id: empStoreId,
          full_name: empName.trim(),
          username: empUser.trim(),
          role: empRole,
          status: empStatus,
          password: "",
        });
      }
      return api.backoffice.createEmployee({
        store_id: provisionProfile ? provisionProfile.home_store_id : empStoreId,
        full_name: provisionProfile ? provisionProfile.full_name : empName.trim(),
        username: empUser.trim(),
        role: empRole,
        status: "ACTIVE",
        password: empPass,
        profile_id: provisionProfile ? provisionProfile.id : null,
      });
    },
    onSuccess: () => {
      toast.success(
        editingEmp
          ? `Đã cập nhật tài khoản @${editingEmp.username}`
          : provisionProfile
            ? `Đã cấp tài khoản @${empUser.trim()} cho hồ sơ ${provisionProfile.code}`
            : "Đã tạo tài khoản nhân sự",
      );
      void qc.invalidateQueries({ queryKey: ["backoffice", "employees"] });
      void qc.invalidateQueries({ queryKey: ["backoffice", "employee-profiles"] });
      setEmpModalOpen(false);
      setProvisionProfile(null);
      setEditingEmp(null);
      setEmpName("");
      setEmpUser("");
      setEmpPass("");
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu tài khoản"),
  });

  function openProfileModal(item: EmployeeProfileItem | null) {
    if (item) {
      setProfName(item.full_name);
      setProfStoreId(item.home_store_id);
      setProfStatus(item.employment_status);
    } else {
      setProfName("");
      setProfStoreId(actor?.store_id ?? storesQuery.data?.[0]?.id ?? 1);
      setProfStatus("ACTIVE");
    }
    setProfileModal({ open: true, item });
  }

  function openProvisionFromProfile(profile: EmployeeProfileItem) {
    setEditingEmp(null);
    setProvisionProfile(profile);
    setEmpName(profile.full_name);
    setEmpStoreId(profile.home_store_id);
    setEmpUser("");
    setEmpPass("");
    setEmpRole("STAFF");
    setEmpStatus("ACTIVE");
    setEmpModalOpen(true);
  }

  function openDirectCreateEmployee() {
    setEditingEmp(null);
    setProvisionProfile(null);
    setEmpName("");
    setEmpStoreId(actor?.store_id ?? storesQuery.data?.[0]?.id ?? 1);
    setEmpUser("");
    setEmpPass("");
    setEmpRole("STAFF");
    setEmpStatus("ACTIVE");
    setEmpModalOpen(true);
  }

  function openEditEmployee(emp: EmployeeItem) {
    setProvisionProfile(null);
    setEditingEmp(emp);
    setEmpName(emp.full_name);
    setEmpStoreId(emp.store_id);
    setEmpUser(emp.username);
    setEmpPass("");
    setEmpRole(emp.role as typeof empRole);
    setEmpStatus((emp.status as "ACTIVE" | "INACTIVE" | "LOCKED") || "ACTIVE");
    setEmpModalOpen(true);
  }

  const resetPwMut = useMutation({
    mutationFn: () => api.backoffice.resetEmployeePassword(resetTarget!.id, tempPw),
    onSuccess: () => {
      toast.success(`Đã đặt mật khẩu tạm và thu hồi phiên cho @${resetTarget?.username}`);
      setResetTarget(null);
      setTempPw("");
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể đặt lại mật khẩu"),
  });

  const createPromoMut = useMutation({
    mutationFn: () => {
      const now = new Date();
      return api.backoffice.createPromotion({
        code: prCode.trim().toUpperCase(),
        name: prName.trim(),
        store_id: actor?.role === "DIRECTOR" || actor?.role === "ADMIN" ? null : actor?.store_id ?? 1,
        minimum_amount: Number(prMin),
        bonus_percent: Number(prPct),
        starts_at: now.toISOString(),
        ends_at: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
        is_active: true,
        minimum_tier: prTier,
        minimum_points: 0,
      });
    },
    onSuccess: () => {
      toast.success("Đã tạo chính sách khuyến mãi nạp ví");
      void qc.invalidateQueries({ queryKey: ["backoffice", "promotions"] });
      setPromoModalOpen(false);
      setPrCode("");
      setPrName("");
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu khuyến mãi"),
  });

  const saveLoyaltyMut = useMutation({
    mutationFn: () =>
      api.backoffice.updateLoyalty({
        enabled: loyEnabled,
        unit_amount: Number(loyUnit),
        silver_spend: Number(loySilver),
        gold_spend: Number(loyGold),
        platinum_spend: Number(loyPlat),
        version: loyaltyQuery.data?.version ?? 1,
      }),
    onSuccess: () => {
      toast.success("Đã lưu cấu hình hạng thành viên toàn chuỗi");
      void qc.invalidateQueries({ queryKey: ["backoffice", "loyalty"] });
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể cập nhật hạng"),
  });

  const issueVoucherMut = useMutation({
    mutationFn: () => api.backoffice.issueVoucher(Number(issueCatalogId), Number(issueCustomerId)),
    onSuccess: (res) => {
      toast.success(`Đã phát voucher ${String((res as { code?: string }).code ?? "")}`);
      void qc.invalidateQueries({ queryKey: ["backoffice", "vouchers"] });
      setIssueOpen(false);
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể phát voucher"),
  });

  function openEditStore(st: Store | null) {
    if (st) {
      setStCode(st.code);
      setStName(st.name);
      setStAddr(st.address);
      setStStatus(st.status === "INACTIVE" ? "INACTIVE" : "ACTIVE");
    } else {
      setStCode("");
      setStName("");
      setStAddr("");
      setStStatus("ACTIVE");
    }
    setStoreModal({ open: true, item: st });
  }

  const tabs = [
    ...(canStores ? [{ id: "stores" as const, label: "Cơ sở & Chi nhánh", icon: Building2 }] : []),
    ...(canEmployees ? [{ id: "employees" as const, label: "Nhân sự HR & Tài khoản", icon: Users }] : []),
    ...(canPromos ? [{ id: "promotions" as const, label: "Khuyến mãi & Hạng TV", icon: Percent }] : []),
    ...(canRewards ? [{ id: "rewards" as const, label: "Voucher · Game · Quảng cáo", icon: Gift }] : []),
  ];

  const voucherCatalog = ((vouchersQuery.data?.catalog ?? []) as Record<string, unknown>[]);
  const voucherEvents = ((vouchersQuery.data?.events ?? []) as Record<string, unknown>[]);
  const gameStats = (gameQuery.data?.stats ?? {}) as Record<string, number>;
  const adsSettings = (adsQuery.data?.settings ?? {}) as Record<string, unknown>;
  const adsCreatives = ((adsQuery.data?.creatives ?? []) as Record<string, unknown>[]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-cyan-600 dark:text-cyan-400">
            <Shield className="h-4 w-4" />
            <span>Quản trị hệ thống &amp; Chuỗi CyberHub</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">Quản trị Chuỗi &amp; Nhân sự</h1>
          <p className="mt-1 text-sm text-fg-muted">
            Cấu hình chi nhánh, phân quyền tài khoản nhân sự, chính sách khuyến mãi nạp ví, hạng thành viên và phần thưởng.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void qc.invalidateQueries({ queryKey: ["backoffice"] })}>
          <RefreshCw className="h-4 w-4" />
          Đồng bộ dữ liệu
        </Button>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-border bg-surface p-1.5">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition cursor-pointer",
                tab === t.id
                  ? "bg-cyan-500/14 text-cyan-700 dark:text-cyan-300 shadow-[inset_0_0_0_1px_rgba(34,211,238,0.28)]"
                  : "text-fg-muted hover:bg-surface-elevated hover:text-fg",
              )}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: STORES */}
      {tab === "stores" && canStores && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-fg">Danh sách cơ sở ({storesQuery.data?.length ?? 0})</h2>
            <Button variant="primary" size="sm" onClick={() => openEditStore(null)}>
              <Plus className="h-4 w-4" />
              Thêm cơ sở mới
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {(storesQuery.data ?? []).map((st) => (
              <div key={st.id} className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-bold text-cyan-600 dark:text-cyan-300">{st.code}</span>
                    <h3 className="mt-0.5 text-base font-bold text-fg">{st.name}</h3>
                  </div>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                      st.status === "ACTIVE"
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-slate-500/15 text-fg-muted",
                    )}
                  >
                    {st.status}
                  </span>
                </div>
                <p className="mt-2 text-xs text-fg-muted">{st.address}</p>
                <div className="mt-4 flex justify-end">
                  <Button size="sm" variant="secondary" onClick={() => openEditStore(st)}>
                    Chỉnh sửa
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: EMPLOYEES (2-Step RBAC: HR Profiles -> ADMIN Account Provisioning) */}
      {tab === "employees" && canEmployees && (
        <div className="space-y-6">
          {/* RBAC 2-step workflow banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.07] px-4 py-3 text-xs">
            <div className="flex items-start gap-2.5 text-fg">
              <Shield className="mt-0.5 h-4 w-4 shrink-0 text-cyan-500" />
              <div>
                <strong className="font-semibold">Quy trình tách quyền HR ↔ Bảo mật (RBAC):</strong>{" "}
                <span className="text-fg-muted">
                  <strong>Giám đốc / Quản lý</strong> lập <strong>Hồ sơ nhân sự (HR)</strong> ở bước 1 →{" "}
                  <strong>Quản trị hệ thống (ADMIN)</strong> kiểm tra hồ sơ chờ và{" "}
                  <strong>Cấp tài khoản đăng nhập / Role / Đặt lại mật khẩu</strong> ở bước 2.
                </span>
              </div>
            </div>
            <span className="rounded-full border border-cyan-500/30 bg-surface px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-cyan-600 dark:text-cyan-300">
              Policy: {session?.rbac_policy ?? "legacy"}
            </span>
          </div>

          {/* SECTION A: HR EMPLOYEE PROFILES */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-bold text-fg">
                  <FileBadge2 className="h-5 w-5 text-cyan-500" />
                  Bước 1 · Hồ sơ nhân sự HR ({profilesQuery.data?.length ?? 0})
                </h2>
                <p className="text-xs text-fg-muted">
                  Giám đốc chuỗi &amp; Quản lý cơ sở lập hồ sơ việc làm. Hồ sơ chưa có tài khoản sẽ hiện nút{" "}
                  <strong>Cấp tài khoản</strong> cho ADMIN.
                </p>
              </div>
              {canManageHrProfiles && (
                <Button variant="primary" size="sm" onClick={() => openProfileModal(null)}>
                  <UserPlus className="h-4 w-4" />
                  Lập hồ sơ nhân sự
                </Button>
              )}
            </div>

            {profilesQuery.isLoading ? (
              <Skeleton className="h-40 rounded-2xl" />
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border bg-surface p-4">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase text-fg-subtle">
                    <tr>
                      <th className="py-2.5 pr-4">Mã hồ sơ</th>
                      <th className="py-2.5 pr-4">Họ tên</th>
                      <th className="py-2.5 pr-4">Cơ sở làm việc</th>
                      <th className="py-2.5 pr-4">Trạng thái HR</th>
                      <th className="py-2.5 pr-4">Tài khoản đăng nhập</th>
                      <th className="py-2.5 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(profilesQuery.data ?? []).map((prof) => {
                      const storeName =
                        storesQuery.data?.find((s) => s.id === prof.home_store_id)?.name ??
                        `Cơ sở #${prof.home_store_id}`;
                      const waitingProvision =
                        prof.employee_id === null && prof.employment_status === "ACTIVE";
                      return (
                        <tr key={prof.id} className="hover:bg-surface-elevated/45">
                          <td className="py-3 pr-4 font-mono text-xs font-bold text-cyan-600 dark:text-cyan-300">
                            {prof.code}
                          </td>
                          <td className="py-3 pr-4 font-semibold text-fg">{prof.full_name}</td>
                          <td className="py-3 pr-4 text-xs text-fg-muted">{storeName}</td>
                          <td className="py-3 pr-4">
                            <span
                              className={cn(
                                "rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold",
                                prof.employment_status === "ACTIVE"
                                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  : "bg-slate-500/15 text-fg-muted",
                              )}
                            >
                              {prof.employment_status}
                            </span>
                          </td>
                          <td className="py-3 pr-4">
                            {prof.employee_id !== null ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                <UserCheck className="h-3.5 w-3.5" />
                                Đã cấp tài khoản (#{prof.employee_id})
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                                Chờ ADMIN cấp tài khoản
                              </span>
                            )}
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {canManageHrProfiles && (
                                <Button size="sm" variant="ghost" onClick={() => openProfileModal(prof)}>
                                  <Pencil className="h-3.5 w-3.5" />
                                  Sửa HR
                                </Button>
                              )}
                              {canCreds && waitingProvision && (
                                <Button
                                  size="sm"
                                  variant="primary"
                                  onClick={() => openProvisionFromProfile(prof)}
                                >
                                  <KeyRound className="h-3.5 w-3.5" />
                                  Cấp tài khoản
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* SECTION B: PROVISIONED LOGIN ACCOUNTS & CREDENTIALS */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-bold text-fg">
                  <KeyRound className="h-5 w-5 text-indigo-400" />
                  Bước 2 · Tài khoản đăng nhập &amp; Bảo mật ({employeesQuery.data?.length ?? 0})
                </h2>
                <p className="text-xs text-fg-muted">
                  Chỉ <strong>ADMIN</strong> có quyền cấp tài khoản mới, đổi vai trò, khóa tài khoản hoặc đặt lại mật khẩu (tự động thu hồi mọi refresh token Web &amp; Mobile).
                </p>
              </div>
              {canDirectProvision && (
                <Button variant="secondary" size="sm" onClick={openDirectCreateEmployee}>
                  <Plus className="h-4 w-4" />
                  Cấp nhanh tài khoản (Legacy)
                </Button>
              )}
            </div>

            {employeesQuery.isLoading ? (
              <Skeleton className="h-64 rounded-2xl" />
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border bg-surface p-4">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase text-fg-subtle">
                    <tr>
                      <th className="py-2.5 pr-4">Mã NV</th>
                      <th className="py-2.5 pr-4">Họ tên</th>
                      <th className="py-2.5 pr-4">Username</th>
                      <th className="py-2.5 pr-4">Vai trò</th>
                      <th className="py-2.5 pr-4">Trạng thái</th>
                      <th className="py-2.5 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(employeesQuery.data ?? []).map((emp) => (
                      <tr key={emp.id} className="hover:bg-surface-elevated/45">
                        <td className="py-3 pr-4 font-mono text-xs font-bold text-cyan-600 dark:text-cyan-300">
                          {emp.code}
                        </td>
                        <td className="py-3 pr-4 font-semibold text-fg">{emp.full_name}</td>
                        <td className="py-3 pr-4 font-mono text-xs text-fg-muted">@{emp.username}</td>
                        <td className="py-3 pr-4">
                          <span className="rounded-lg bg-surface-elevated px-2.5 py-1 text-xs font-semibold text-fg">
                            {ROLE_LABELS[emp.role] ?? emp.role}
                          </span>
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold",
                              emp.status === "ACTIVE"
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : "bg-rose-500/15 text-rose-600 dark:text-rose-300",
                            )}
                          >
                            {emp.status}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {canCreds && (
                              <Button size="sm" variant="ghost" onClick={() => openEditEmployee(emp)}>
                                <Pencil className="h-3.5 w-3.5" />
                                Sửa / Khóa
                              </Button>
                            )}
                            {canCreds && emp.id !== actor?.employee_id && (
                              <Button size="sm" variant="ghost" onClick={() => setResetTarget(emp)}>
                                <KeyRound className="h-3.5 w-3.5" />
                                Đặt lại MK
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: PROMOTIONS & LOYALTY */}
      {tab === "promotions" && canPromos && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-fg">Chính sách thưởng nạp ví</h2>
              <Button size="sm" variant="primary" onClick={() => setPromoModalOpen(true)}>
                <Plus className="h-4 w-4" />
                Tạo khuyến mãi nạp
              </Button>
            </div>
            {(promosQuery.data?.length ?? 0) === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-surface p-8 text-center text-sm text-fg-muted">
                Chưa có chính sách khuyến mãi nạp ví nào. Bấm <strong>Tạo khuyến mãi nạp</strong> để thiết lập mức thưởng % tự động.
              </div>
            ) : (
              <div className="space-y-3">
                {promosQuery.data!.map((p) => (
                  <div key={p.id} className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-bold text-cyan-600 dark:text-cyan-300">{p.code}</span>
                        <div className="font-semibold text-fg">{p.name}</div>
                      </div>
                      <span className="rounded-full bg-emerald-500/15 px-3 py-0.5 font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300">
                        +{p.bonus_percent}%
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-4 text-xs text-fg-muted">
                      <span>
                        Nạp tối thiểu: <strong className="font-mono text-fg">{formatVnd(p.minimum_amount)}</strong>
                      </span>
                      <span>
                        Từ hạng: <strong className="font-mono text-fg">{p.minimum_tier}</strong>
                      </span>
                      <span>HSD: {formatDateTime(p.ends_at)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Loyalty Thresholds */}
          <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm lg:col-span-5">
            <h3 className="flex items-center gap-2 text-base font-bold text-fg">
              <Crown className="h-4.5 w-4.5 text-amber-500" />
              Cấu hình Hạng thành viên (Loyalty v{loyaltyQuery.data?.version ?? 1})
            </h3>
            <p className="mt-1 text-xs text-fg-muted">
              Áp dụng toàn chuỗi — chỉ Giám đốc chuỗi được lưu thay đổi (khóa lạc quan theo version).
            </p>
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                saveLoyaltyMut.mutate();
              }}
              className="mt-4 space-y-3.5"
            >
              <label className="flex items-center gap-2 text-sm text-fg cursor-pointer">
                <input
                  type="checkbox"
                  checked={loyEnabled}
                  onChange={(e) => setLoyEnabled(e.target.checked)}
                  className="h-4 w-4 accent-cyan-500"
                />
                Kích hoạt tích điểm &amp; xét hạng thành viên
              </label>
              <div>
                <label className="mb-1 block text-xs font-medium text-fg-muted">Chi tiêu quy đổi 1 điểm (VND)</label>
                <input
                  type="number"
                  value={loyUnit}
                  onChange={(e) => setLoyUnit(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
                />
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-fg-muted">Mốc Bạc</label>
                  <input
                    type="number"
                    value={loySilver}
                    onChange={(e) => setLoySilver(e.target.value)}
                    className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2.5 font-mono text-xs text-fg"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-fg-muted">Mốc Vàng</label>
                  <input
                    type="number"
                    value={loyGold}
                    onChange={(e) => setLoyGold(e.target.value)}
                    className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2.5 font-mono text-xs text-fg"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-fg-muted">Bạch Kim</label>
                  <input
                    type="number"
                    value={loyPlat}
                    onChange={(e) => setLoyPlat(e.target.value)}
                    className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2.5 font-mono text-xs text-fg"
                  />
                </div>
              </div>
              <Button
                type="submit"
                variant="primary"
                className="w-full"
                disabled={saveLoyaltyMut.isPending || (actor?.role !== "DIRECTOR" && actor?.role !== "ADMIN")}
              >
                {saveLoyaltyMut.isPending ? "Đang lưu..." : "Lưu mốc hạng thành viên"}
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 4: REWARDS, VOUCHERS, GAME & ADS */}
      {tab === "rewards" && canRewards && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-4 rounded-2xl border border-border bg-surface p-5 lg:col-span-7">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-base font-bold text-fg">
                <Ticket className="h-4.5 w-4.5 text-fuchsia-400" />
                Danh mục Voucher phần thưởng ({voucherCatalog.length})
              </h3>
              {can("manage_rewards") && (
                <Button size="sm" variant="primary" onClick={() => setIssueOpen(true)}>
                  <Sparkles className="h-3.5 w-3.5" />
                  Phát voucher cho khách
                </Button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {voucherCatalog.map((c) => (
                <div key={String(c.id)} className="rounded-xl border border-border bg-surface-elevated/50 p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-cyan-600 dark:text-cyan-300">{String(c.code)}</span>
                    <span className="font-mono text-amber-600 dark:text-amber-300">
                      {c.coin_cost ? `${String(c.coin_cost)} xu` : "Phát tay"}
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-fg">{String(c.name)}</div>
                  <div className="mt-1 text-fg-muted">
                    Loại: {String(c.reward_type)} • HSD {String(c.valid_days)} ngày
                  </div>
                </div>
              ))}
            </div>

            {voucherEvents.length > 0 && (
              <div className="pt-2">
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                  Nhật ký phát hành &amp; sử dụng gần đây
                </h4>
                <div className="max-h-48 space-y-1.5 overflow-y-auto">
                  {voucherEvents.slice(0, 12).map((ev, idx) => (
                    <div key={idx} className="flex items-center justify-between rounded-lg bg-surface-elevated/40 px-3 py-2 text-xs">
                      <span>
                        <strong className="font-mono text-fg">{String(ev.voucher_code ?? "—")}</strong> ·{" "}
                        <span className="text-cyan-600 dark:text-cyan-300">{String(ev.action)}</span>
                      </span>
                      <span className="font-mono text-[11px] text-fg-subtle">
                        {formatDateTime(String(ev.created_at ?? ""))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-4 lg:col-span-5">
            {/* Game Stats */}
            <div className="rounded-2xl border border-border bg-surface p-5">
              <h3 className="flex items-center gap-2 text-base font-bold text-fg">
                <Sparkles className="h-4.5 w-4.5 text-cyan-500" />
                Thống kê Vòng quay hôm nay
              </h3>
              <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-surface-elevated/60 p-3">
                  <div className="text-fg-muted">Lượt quay</div>
                  <div className="mt-1 font-mono text-xl font-bold text-fg tabular-nums">
                    {gameStats.sessions ?? 0}
                  </div>
                </div>
                <div className="rounded-xl bg-surface-elevated/60 p-3">
                  <div className="text-fg-muted">Xu đã phát</div>
                  <div className="mt-1 font-mono text-xl font-bold text-amber-500 tabular-nums">
                    {gameStats.coins_awarded ?? 0}
                  </div>
                </div>
              </div>
            </div>

            {/* Rewarded Ads Overview */}
            <div className="rounded-2xl border border-border bg-surface p-5">
              <h3 className="flex items-center gap-2 text-base font-bold text-fg">
                <Tv className="h-4.5 w-4.5 text-fuchsia-400" />
                Quảng cáo nhận thưởng ({String(adsSettings.mode ?? "HOUSE")})
              </h3>
              <p className="mt-1 text-xs text-fg-muted">
                Trạng thái: <strong>{adsSettings.enabled ? "Đang bật" : "Tạm dừng"}</strong> • Giới hạn{" "}
                <strong className="font-mono">{String(adsSettings.daily_cap ?? 3)}</strong> lượt/ngày • Thưởng{" "}
                <strong className="font-mono">
                  +{String(adsSettings.reward_amount ?? 1)} {String(adsSettings.reward_type ?? "EXTRA_SPIN")}
                </strong>
              </p>
              <div className="mt-3 space-y-2">
                {adsCreatives.map((cr) => (
                  <div key={String(cr.id)} className="rounded-xl border border-border bg-surface-elevated/45 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <strong className="text-fg">{String(cr.title)}</strong>
                      <span className="font-mono text-cyan-600 dark:text-cyan-300">{String(cr.duration_seconds)}s</span>
                    </div>
                    <div className="mt-0.5 text-fg-muted">{String(cr.body)}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODALS */}
      <Modal
        open={storeModal.open}
        onClose={() => setStoreModal({ open: false, item: null })}
        title={storeModal.item ? `Sửa cơ sở ${storeModal.item.code}` : "Thêm cơ sở CyberHub mới"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveStoreMut.mutate();
          }}
          className="space-y-3.5"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">Mã cơ sở</label>
              <input
                required
                value={stCode}
                onChange={(e) => setStCode(e.target.value.toUpperCase())}
                placeholder="CH03"
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">Trạng thái</label>
              <select
                value={stStatus}
                onChange={(e) => setStStatus(e.target.value as "ACTIVE" | "INACTIVE")}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="INACTIVE">INACTIVE</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">Tên cơ sở</label>
            <input
              required
              value={stName}
              onChange={(e) => setStName(e.target.value)}
              placeholder="CyberHub Đống Đa"
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">Địa chỉ</label>
            <input
              required
              value={stAddr}
              onChange={(e) => setStAddr(e.target.value)}
              placeholder="Số 88 Thái Hà, Đống Đa, Hà Nội"
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setStoreModal({ open: false, item: null })}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={saveStoreMut.isPending}>
              Lưu cơ sở
            </Button>
          </div>
        </form>
      </Modal>

      {/* HR Employee Profile Modal (Step 1: DIRECTOR / MANAGER) */}
      <Modal
        open={profileModal.open}
        onClose={() => setProfileModal({ open: false, item: null })}
        title={profileModal.item ? `Cập nhật hồ sơ HR ${profileModal.item.code}` : "Lập hồ sơ nhân sự mới (Bước 1)"}
        subtitle="Sau khi lập hồ sơ, Quản trị hệ thống (ADMIN) sẽ kiểm tra và cấp tài khoản đăng nhập + phân quyền."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveProfileMut.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">Họ tên nhân sự</label>
            <input
              required
              minLength={2}
              value={profName}
              onChange={(e) => setProfName(e.target.value)}
              placeholder="Ví dụ: Nguyễn Minh Quân"
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">Cơ sở làm việc</label>
              <select
                value={profStoreId}
                onChange={(e) => setProfStoreId(Number(e.target.value))}
                disabled={actor?.role === "MANAGER"}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg disabled:opacity-65"
              >
                {(storesQuery.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">Trạng thái làm việc</label>
              <select
                value={profStatus}
                onChange={(e) => setProfStatus(e.target.value as "ACTIVE" | "INACTIVE")}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
              >
                <option value="ACTIVE">Đang làm việc (ACTIVE)</option>
                <option value="INACTIVE">Nghỉ việc (INACTIVE)</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setProfileModal({ open: false, item: null })}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={saveProfileMut.isPending}>
              {profileModal.item ? "Lưu hồ sơ HR" : "Tạo hồ sơ HR"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Provision / Edit Employee Credentials Modal (Step 2: ADMIN) */}
      <Modal
        open={empModalOpen}
        onClose={() => {
          setEmpModalOpen(false);
          setProvisionProfile(null);
          setEditingEmp(null);
        }}
        title={
          editingEmp
            ? `Cập nhật tài khoản @${editingEmp.username}`
            : provisionProfile
              ? `Cấp tài khoản cho hồ sơ ${provisionProfile.code}`
              : "Cấp tài khoản nhân viên mới"
        }
        subtitle={
          provisionProfile
            ? `Gắn trực tiếp vào hồ sơ HR của ${provisionProfile.full_name}. Nhân viên sẽ buộc đổi mật khẩu ở lần đăng nhập đầu.`
            : undefined
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveEmpMut.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">Họ tên</label>
            <input
              required
              value={empName}
              disabled={Boolean(provisionProfile) || (Boolean(editingEmp) && isSeparated)}
              onChange={(e) => setEmpName(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg disabled:opacity-65"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">Tên đăng nhập</label>
              <input
                required
                minLength={4}
                value={empUser}
                onChange={(e) => setEmpUser(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">Vai trò</label>
              <select
                value={empRole}
                onChange={(e) => setEmpRole(e.target.value as typeof empRole)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
              >
                <option value="STAFF">Nhân viên quầy</option>
                <option value="KITCHEN">Nhân viên bếp (KDS)</option>
                <option value="INVENTORY">Thủ kho</option>
                <option value="MANAGER">Quản lý cơ sở</option>
                <option value="DIRECTOR">Giám đốc chuỗi</option>
                {actor?.role === "ADMIN" && <option value="ADMIN">Quản trị hệ thống (ADMIN)</option>}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">Cơ sở</label>
              <select
                value={empStoreId}
                disabled={Boolean(provisionProfile) || (Boolean(editingEmp) && isSeparated)}
                onChange={(e) => setEmpStoreId(Number(e.target.value))}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg disabled:opacity-65"
              >
                {(storesQuery.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            {editingEmp ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-fg-muted">Trạng thái tài khoản</label>
                <select
                  value={empStatus}
                  onChange={(e) => setEmpStatus(e.target.value as typeof empStatus)}
                  className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
                >
                  <option value="ACTIVE">Đang hoạt động (ACTIVE)</option>
                  <option value="LOCKED">Tạm khóa (LOCKED)</option>
                  <option value="INACTIVE">Ngừng hoạt động (INACTIVE)</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-medium text-fg-muted">Mật khẩu tạm (≥ 8 ký tự)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={empPass}
                  onChange={(e) => setEmpPass(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
                />
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setEmpModalOpen(false);
                setProvisionProfile(null);
                setEditingEmp(null);
              }}
            >
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={saveEmpMut.isPending}>
              {editingEmp ? "Lưu thay đổi" : "Cấp tài khoản"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={`Đặt lại mật khẩu @${resetTarget?.username ?? ""}`}
        subtitle="Nhân viên sẽ phải đổi mật khẩu ngay ở lần đăng nhập kế tiếp."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            resetPwMut.mutate();
          }}
          className="space-y-4"
        >
          <input
            type="password"
            required
            minLength={8}
            value={tempPw}
            onChange={(e) => setTempPw(e.target.value)}
            placeholder="Nhập mật khẩu tạm (≥ 8 ký tự)"
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setResetTarget(null)}>
              Hủy
            </Button>
            <Button type="submit" variant="danger" disabled={resetPwMut.isPending}>
              Đặt mật khẩu tạm
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={promoModalOpen} onClose={() => setPromoModalOpen(false)} title="Tạo khuyến mãi nạp ví">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createPromoMut.mutate();
          }}
          className="space-y-3.5"
        >
          <div className="grid grid-cols-2 gap-3">
            <input
              required
              value={prCode}
              onChange={(e) => setPrCode(e.target.value.toUpperCase())}
              placeholder="Mã (VD: NAP100K)"
              className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
            />
            <input
              required
              value={prName}
              onChange={(e) => setPrName(e.target.value)}
              placeholder="Tên chương trình"
              className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Nạp tối thiểu</label>
              <input
                type="number"
                required
                value={prMin}
                onChange={(e) => setPrMin(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Thưởng (%)</label>
              <input
                type="number"
                required
                min={1}
                max={100}
                value={prPct}
                onChange={(e) => setPrPct(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Hạng tối thiểu</label>
              <select
                value={prTier}
                onChange={(e) => setPrTier(e.target.value as typeof prTier)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2.5 text-sm text-fg"
              >
                <option value="BRONZE">BRONZE</option>
                <option value="SILVER">SILVER</option>
                <option value="GOLD">GOLD</option>
                <option value="PLATINUM">PLATINUM</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setPromoModalOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={createPromoMut.isPending}>
              Lưu chính sách
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={issueOpen} onClose={() => setIssueOpen(false)} title="Phát voucher thủ công cho hội viên">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            issueVoucherMut.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="mb-1 block text-xs text-fg-muted">Phần thưởng</label>
            <select
              required
              value={issueCatalogId}
              onChange={(e) => setIssueCatalogId(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            >
              <option value="">— Chọn loại voucher —</option>
              {voucherCatalog.map((c) => (
                <option key={String(c.id)} value={String(c.id)}>
                  {String(c.code)} — {String(c.name)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-fg-muted">Khách hàng nhận</label>
            <select
              required
              value={issueCustomerId}
              onChange={(e) => setIssueCustomerId(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            >
              <option value="">— Chọn hội viên —</option>
              {(customersQuery.data ?? []).map((c) => (
                <option key={c.customer_id} value={c.customer_id}>
                  {c.full_name} (@{c.username})
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setIssueOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={issueVoucherMut.isPending}>
              Phát voucher ngay
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
