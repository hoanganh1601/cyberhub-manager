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
  Power,
  QrCode,
  RefreshCw,
  Shield,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import type { EmployeeItem, Store, TopUpPromotion } from "@cyberhub/api-contract";
import { StoreVietQrSettingsPanel } from "@/components/StoreVietQrSettingsPanel";
import { RewardsMarketingAdminPanel } from "@/components/admin/RewardsMarketingAdminPanel";
import { Button, Modal, Skeleton, VndInput } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDateTime, formatVnd, ROLE_LABELS } from "@/lib/utils";

type AdminTab = "stores" | "employees" | "promotions" | "rewards" | "vietqr";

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
  const isSeparatedAdmin = isSeparated && actor?.role === "ADMIN";
  const isChainDirector = actor?.role === "DIRECTOR" || (!isSeparated && actor?.role === "ADMIN");
  const canStores = can("manage_stores");
  const canEmployees = can("manage_employees") || can("manage_employee_credentials");
  const canCreds = can("manage_employee_credentials");
  const canManageHrProfiles = can("manage_employees") && !isSeparatedAdmin;
  const canDirectProvision = canCreds && !isSeparated;
  const canPromos = can("manage_promotions");
  const canRewards = can("manage_rewards") || can("operate");
  const canVietQr = (canStores || canPromos) && !isSeparatedAdmin;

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

  // Manager multi-store assignment modal (ADMIN -> MANAGER)
  const [assignTarget, setAssignTarget] = useState<EmployeeItem | null>(null);

  // Top-up promo modal (create & edit)
  const [promoModalOpen, setPromoModalOpen] = useState(false);
  const [editingPromo, setEditingPromo] = useState<TopUpPromotion | null>(null);
  const [prCode, setPrCode] = useState("");
  const [prName, setPrName] = useState("");
  const [prMin, setPrMin] = useState("100000");
  const [prPct, setPrPct] = useState("15");
  const [prTier, setPrTier] = useState<"BRONZE" | "SILVER" | "GOLD" | "PLATINUM">("BRONZE");
  const [prActive, setPrActive] = useState(true);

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

  const assignQuery = useQuery({
    queryKey: ["backoffice", "employees", assignTarget?.id, "store-assignments"],
    queryFn: () => api.backoffice.managerStoreAssignments(assignTarget!.id),
    enabled: Boolean(assignTarget),
  });

  const promosQuery = useQuery({
    queryKey: ["backoffice", "promotions"],
    queryFn: () => api.backoffice.promotions(),
    enabled: canPromos && tab === "promotions",
  });

  const loyaltyQuery = useQuery({
    queryKey: ["backoffice", "loyalty"],
    queryFn: () => api.backoffice.loyalty(),
    enabled: canPromos && isChainDirector && tab === "promotions",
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

  const toggleAssignMut = useMutation({
    mutationFn: ({ storeId, enabled }: { storeId: number; enabled: boolean }) =>
      api.backoffice.setManagerStoreAssignment(assignTarget!.id, storeId, enabled),
    onSuccess: (_, vars) => {
      toast.success(vars.enabled ? "Đã cấp quyền quản lý cơ sở phụ" : "Đã gỡ quyền cơ sở phụ");
      void qc.invalidateQueries({ queryKey: ["backoffice", "employees", assignTarget?.id, "store-assignments"] });
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể cập nhật cơ sở phụ"),
  });

  function openPromoModal(item: TopUpPromotion | null) {
    if (item) {
      setEditingPromo(item);
      setPrCode(item.code);
      setPrName(item.name);
      setPrMin(String(item.minimum_amount));
      setPrPct(String(item.bonus_percent));
      setPrTier((item.minimum_tier as typeof prTier) || "BRONZE");
      setPrActive(Boolean(item.is_active));
    } else {
      setEditingPromo(null);
      setPrCode("");
      setPrName("");
      setPrMin("100000");
      setPrPct("15");
      setPrTier("BRONZE");
      setPrActive(true);
    }
    setPromoModalOpen(true);
  }

  const savePromoMut = useMutation({
    mutationFn: () => {
      const now = new Date();
      const payload = {
        code: prCode.trim().toUpperCase(),
        name: prName.trim(),
        store_id: editingPromo
          ? (editingPromo.store_id ?? null)
          : actor?.role === "DIRECTOR" || actor?.role === "ADMIN"
            ? null
            : actor?.store_id ?? 1,
        minimum_amount: Number(prMin),
        bonus_percent: Number(prPct),
        starts_at: editingPromo ? editingPromo.starts_at : now.toISOString(),
        ends_at: editingPromo ? editingPromo.ends_at : new Date(now.getTime() + 30 * 86_400_000).toISOString(),
        is_active: prActive,
        minimum_tier: prTier,
        minimum_points: editingPromo?.minimum_points ?? 0,
      };
      return editingPromo
        ? api.backoffice.updatePromotion(editingPromo.id, payload)
        : api.backoffice.createPromotion(payload);
    },
    onSuccess: () => {
      toast.success(editingPromo ? "Đã cập nhật chính sách khuyến mãi" : "Đã tạo chính sách khuyến mãi nạp ví");
      void qc.invalidateQueries({ queryKey: ["backoffice", "promotions"] });
      setPromoModalOpen(false);
      setEditingPromo(null);
      setPrCode("");
      setPrName("");
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu khuyến mãi"),
  });

  const togglePromoMut = useMutation({
    mutationFn: (p: TopUpPromotion) =>
      api.backoffice.updatePromotion(p.id, {
        code: p.code,
        name: p.name,
        store_id: p.store_id ?? null,
        minimum_amount: p.minimum_amount,
        bonus_percent: p.bonus_percent,
        starts_at: p.starts_at,
        ends_at: p.ends_at,
        is_active: !p.is_active,
        minimum_tier: (p.minimum_tier as "BRONZE" | "SILVER" | "GOLD" | "PLATINUM") || "BRONZE",
        minimum_points: p.minimum_points ?? 0,
      }),
    onSuccess: (_, p) => {
      toast.success(p.is_active ? `Đã tạm tắt khuyến mãi ${p.code}` : `Đã kích hoạt khuyến mãi ${p.code}`);
      void qc.invalidateQueries({ queryKey: ["backoffice", "promotions"] });
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể đổi trạng thái"),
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
    ...(canVietQr ? [{ id: "vietqr" as const, label: "Thanh toán VietQR", icon: QrCode }] : []),
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-cyan-600 dark:text-cyan-400">
            <Shield className="h-4 w-4" />
            <span>
              {isSeparatedAdmin
                ? "Quản trị Bảo mật & Phân quyền (RBAC Separated)"
                : "Quản trị hệ thống & Chuỗi CyberHub"}
            </span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">Quản trị Chuỗi &amp; Nhân sự</h1>
          <p className="mt-1.5 text-[15px] text-fg-muted">
            {isSeparatedAdmin
              ? "Vai trò ADMIN tách quyền chỉ cấp tài khoản đăng nhập từ Hồ sơ HR, phân vai trò, gán cơ sở phụ cho Quản lý, khóa tài khoản và đặt lại mật khẩu tạm."
              : "Cấu hình chi nhánh, phân quyền tài khoản nhân sự, chính sách khuyến mãi nạp ví, hạng thành viên và phần thưởng."}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void qc.invalidateQueries({ queryKey: ["backoffice"] })}>
          <RefreshCw className="h-4 w-4" />
          Đồng bộ dữ liệu
        </Button>
      </div>

      {/* Tabs */}
      {tabs.length > 1 && (
        <div className="flex flex-wrap gap-2 rounded-2xl border border-border bg-surface p-2">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex items-center gap-2 rounded-xl px-4 py-2.5 text-[15px] font-semibold transition cursor-pointer",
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
      )}

      {/* TAB 1: STORES */}
      {tab === "stores" && canStores && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-border bg-surface px-5 py-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Tổng cơ sở</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-fg tabular-nums">
                {storesQuery.data?.length ?? 0}
              </div>
              <div className="mt-1 text-xs text-fg-muted">Chi nhánh trực thuộc chuỗi CyberHub</div>
            </div>
            <div className="rounded-2xl border border-border bg-surface px-5 py-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Đang vận hành</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {(storesQuery.data ?? []).filter((s) => s.status === "ACTIVE").length}
              </div>
              <div className="mt-1 text-xs text-fg-muted">Đang mở cửa phục vụ dàn máy &amp; POS</div>
            </div>
            <div className="rounded-2xl border border-border bg-surface px-5 py-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Tạm ngưng</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                {(storesQuery.data ?? []).filter((s) => s.status !== "ACTIVE").length}
              </div>
              <div className="mt-1 text-xs text-fg-muted">Cơ sở đang bảo trì hoặc tạm đóng</div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-fg">Danh sách cơ sở ({storesQuery.data?.length ?? 0})</h2>
            <Button variant="primary" size="sm" onClick={() => openEditStore(null)}>
              <Plus className="h-4 w-4" />
              Thêm cơ sở mới
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {(storesQuery.data ?? []).map((st) => (
              <div key={st.id} className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-6 shadow-sm">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">{st.code}</span>
                      <h3 className="mt-1 text-lg font-bold text-fg">{st.name}</h3>
                    </div>
                    <span
                      className={cn(
                        "rounded-full px-3 py-1 text-xs font-semibold",
                        st.status === "ACTIVE"
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-slate-500/15 text-fg-muted",
                      )}
                    >
                      {st.status}
                    </span>
                  </div>
                  <p className="mt-2.5 text-sm leading-relaxed text-fg-muted">{st.address}</p>
                </div>
                <div className="mt-5 flex justify-end border-t border-border/70 pt-4">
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
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.07] px-5 py-4 text-sm leading-relaxed">
            <div className="flex items-start gap-3 text-fg">
              <Shield className="mt-0.5 h-5 w-5 shrink-0 text-cyan-500" />
              <div>
                <strong className="font-semibold">Quy trình tách quyền HR ↔ Bảo mật (RBAC):</strong>{" "}
                <span className="text-fg-muted">
                  <strong>Giám đốc / Quản lý</strong> lập <strong>Hồ sơ nhân sự (HR)</strong> ở bước 1 →{" "}
                  <strong>Quản trị hệ thống (ADMIN)</strong> kiểm tra hồ sơ chờ và{" "}
                  <strong>Cấp tài khoản đăng nhập / Role / Đặt lại mật khẩu</strong> ở bước 2.
                </span>
              </div>
            </div>
            <span className="rounded-full border border-cyan-500/30 bg-surface px-3 py-1 font-mono text-xs font-bold uppercase text-cyan-600 dark:text-cyan-300">
              Policy: {session?.rbac_policy ?? "legacy"}
            </span>
          </div>

          {/* Executive KPI Strip */}
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <div className="rounded-2xl border border-border bg-surface px-5 py-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Hồ sơ nhân sự (HR)</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-fg tabular-nums">
                {profilesQuery.data?.length ?? 0}
              </div>
              <div className="mt-1 text-xs text-fg-muted">Tổng hồ sơ việc làm trên toàn hệ thống</div>
            </div>
            <div className="rounded-2xl border border-border bg-surface px-5 py-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Chờ ADMIN cấp TK</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                {(profilesQuery.data ?? []).filter((p) => p.employee_id === null && p.employment_status === "ACTIVE").length}
              </div>
              <div className="mt-1 text-xs text-fg-muted">Hồ sơ hoạt động chưa tạo đăng nhập</div>
            </div>
            <div className="rounded-2xl border border-border bg-surface px-5 py-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Tài khoản hoạt động</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {(employeesQuery.data ?? []).filter((e) => e.status === "ACTIVE").length}
              </div>
              <div className="mt-1 text-xs text-fg-muted">Đang được phép truy cập hệ thống</div>
            </div>
            <div className="rounded-2xl border border-border bg-surface px-5 py-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Tài khoản đã khóa</div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                {(employeesQuery.data ?? []).filter((e) => e.status !== "ACTIVE").length}
              </div>
              <div className="mt-1 text-xs text-fg-muted">Thu hồi phiên Web &amp; Mobile tự động</div>
            </div>
          </div>

          {/* SECTION A: HR EMPLOYEE PROFILES */}
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-xl font-bold text-fg">
                  <FileBadge2 className="h-5 w-5 text-cyan-500" />
                  Bước 1 · Hồ sơ nhân sự HR ({profilesQuery.data?.length ?? 0})
                </h2>
                <p className="mt-1 text-sm text-fg-muted">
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
              <div className="overflow-x-auto rounded-2xl border border-border bg-surface p-5">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase text-fg-subtle">
                    <tr>
                      <th className="py-3 pr-4">Mã hồ sơ</th>
                      <th className="py-3 pr-4">Họ tên</th>
                      <th className="py-3 pr-4">Cơ sở làm việc</th>
                      <th className="py-3 pr-4">Trạng thái HR</th>
                      <th className="py-3 pr-4">Tài khoản đăng nhập</th>
                      <th className="py-3 text-right">Thao tác</th>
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
                          <td className="py-3.5 pr-4 font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">
                            {prof.code}
                          </td>
                          <td className="py-3.5 pr-4 text-[15px] font-semibold text-fg">{prof.full_name}</td>
                          <td className="py-3.5 pr-4 text-sm text-fg-muted">{storeName}</td>
                          <td className="py-3.5 pr-4">
                            <span
                              className={cn(
                                "rounded-full px-2.5 py-1 font-mono text-xs font-semibold ring-1 ring-inset",
                                prof.employment_status === "ACTIVE"
                                  ? "bg-emerald-500/10 text-emerald-700 ring-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25"
                                  : "bg-slate-500/10 text-fg-muted ring-border",
                              )}
                            >
                              {prof.employment_status}
                            </span>
                          </td>
                          <td className="py-3.5 pr-4">
                            {prof.employee_id !== null ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-elevated px-3 py-1 text-xs font-medium text-fg ring-1 ring-inset ring-border">
                                <UserCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                Đã cấp tài khoản (#{prof.employee_id})
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-3 py-1 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300">
                                Chờ ADMIN cấp tài khoản
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 text-right">
                            <div className="inline-flex items-center gap-2">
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
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-xl font-bold text-fg">
                  <KeyRound className="h-5 w-5 text-indigo-400" />
                  Bước 2 · Tài khoản đăng nhập &amp; Bảo mật ({employeesQuery.data?.length ?? 0})
                </h2>
                <p className="mt-1 text-sm text-fg-muted">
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
              <div className="overflow-x-auto rounded-2xl border border-border bg-surface p-5">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase text-fg-subtle">
                    <tr>
                      <th className="py-3 pr-4">Mã NV</th>
                      <th className="py-3 pr-4">Họ tên</th>
                      <th className="py-3 pr-4">Username</th>
                      <th className="py-3 pr-4">Vai trò</th>
                      <th className="py-3 pr-4">Trạng thái</th>
                      <th className="py-3 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(employeesQuery.data ?? []).map((emp) => (
                      <tr key={emp.id} className="hover:bg-surface-elevated/45">
                        <td className="py-3.5 pr-4 font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">
                          {emp.code}
                        </td>
                        <td className="py-3.5 pr-4 text-[15px] font-semibold text-fg">{emp.full_name}</td>
                        <td className="py-3.5 pr-4 font-mono text-sm text-fg-muted">@{emp.username}</td>
                        <td className="py-3.5 pr-4">
                          <span className="rounded-lg bg-surface-elevated px-2.5 py-1 text-xs font-semibold text-fg">
                            {ROLE_LABELS[emp.role] ?? emp.role}
                          </span>
                        </td>
                        <td className="py-3.5 pr-4">
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-1 font-mono text-xs font-semibold ring-1 ring-inset",
                              emp.status === "ACTIVE"
                                ? "bg-emerald-500/10 text-emerald-700 ring-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25"
                                : "bg-rose-500/10 text-rose-700 ring-rose-500/20 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25",
                            )}
                          >
                            {emp.status}
                          </span>
                        </td>
                        <td className="py-3.5 text-right">
                          <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                            {canCreds && actor?.role === "ADMIN" && emp.role === "MANAGER" && (
                              <Button size="sm" variant="secondary" onClick={() => setAssignTarget(emp)}>
                                <Building2 className="h-3.5 w-3.5" />
                                Cơ sở phụ
                              </Button>
                            )}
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
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-fg">Chính sách thưởng nạp ví</h2>
              <Button size="sm" variant="primary" onClick={() => openPromoModal(null)}>
                <Plus className="h-4 w-4" />
                Tạo khuyến mãi nạp
              </Button>
            </div>
            {(promosQuery.data?.length ?? 0) === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-surface p-8 text-center text-sm text-fg-muted">
                Chưa có chính sách khuyến mãi nạp ví nào. Bấm <strong>Tạo khuyến mãi nạp</strong> để thiết lập mức thưởng % tự động.
              </div>
            ) : (
              <div className="space-y-3.5">
                {promosQuery.data!.map((p) => (
                  <div
                    key={p.id}
                    className={cn(
                      "rounded-2xl border border-border bg-surface p-5 shadow-sm",
                      !p.is_active && "opacity-70",
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">{p.code}</span>
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                              p.is_active
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : "bg-slate-500/20 text-fg-muted",
                            )}
                          >
                            {p.is_active ? "Đang bật" : "Tạm dừng"}
                          </span>
                        </div>
                        <div className="mt-1 text-base font-bold text-fg">{p.name}</div>
                      </div>
                      <span className="rounded-full bg-emerald-500/15 px-3.5 py-1 font-mono text-base font-bold text-emerald-700 dark:text-emerald-300">
                        +{p.bonus_percent}%
                      </span>
                    </div>
                    <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3.5">
                      <div className="flex flex-wrap gap-4 text-sm text-fg-muted">
                        <span>
                          Nạp tối thiểu: <strong className="font-mono text-fg">{formatVnd(p.minimum_amount)}</strong>
                        </span>
                        <span>
                          Từ hạng: <strong className="font-mono text-fg">{p.minimum_tier}</strong>
                        </span>
                        <span>HSD: {formatDateTime(p.ends_at)}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={togglePromoMut.isPending}
                          onClick={() => togglePromoMut.mutate(p)}
                        >
                          <Power className="h-3.5 w-3.5" />
                          {p.is_active ? "Tắt" : "Bật"}
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => openPromoModal(p)}>
                          <Pencil className="h-3.5 w-3.5" />
                          Sửa
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Loyalty Thresholds */}
          <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm lg:col-span-5">
            <h3 className="flex items-center gap-2 text-lg font-bold text-fg">
              <Crown className="h-5 w-5 text-amber-500" />
              Cấu hình Hạng thành viên {isChainDirector ? `(Loyalty v${loyaltyQuery.data?.version ?? 1})` : ""}
            </h3>
            {isChainDirector ? (
              <>
                <p className="mt-1.5 text-sm leading-relaxed text-fg-muted">
                  Áp dụng toàn chuỗi — chỉ Giám đốc chuỗi được lưu thay đổi (khóa lạc quan theo version).
                </p>
                <form
                  onSubmit={(e: FormEvent) => {
                    e.preventDefault();
                    saveLoyaltyMut.mutate();
                  }}
                  className="mt-5 space-y-4"
                >
                  <label className="flex items-center gap-2.5 text-sm font-medium text-fg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={loyEnabled}
                      onChange={(e) => setLoyEnabled(e.target.checked)}
                      className="h-4 w-4 accent-cyan-500"
                    />
                    Kích hoạt tích điểm &amp; xét hạng thành viên
                  </label>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-fg-muted">Chi tiêu quy đổi 1 điểm (VND)</label>
                    <VndInput
                      value={loyUnit}
                      onValueChange={setLoyUnit}
                      placeholder="10.000"
                      className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-fg-muted">Mốc Bạc</label>
                      <VndInput
                        value={loySilver}
                        onValueChange={setLoySilver}
                        placeholder="1.000.000"
                        className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-fg-muted">Mốc Vàng</label>
                      <VndInput
                        value={loyGold}
                        onValueChange={setLoyGold}
                        placeholder="3.000.000"
                        className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-fg-muted">Bạch Kim</label>
                      <VndInput
                        value={loyPlat}
                        onValueChange={setLoyPlat}
                        placeholder="5.000.000"
                        className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
                      />
                    </div>
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    className="w-full"
                    disabled={saveLoyaltyMut.isPending}
                  >
                    {saveLoyaltyMut.isPending ? "Đang lưu..." : "Lưu mốc hạng thành viên"}
                  </Button>
                </form>
              </>
            ) : (
              <div className="mt-3 rounded-xl border border-border bg-surface-elevated/55 p-4 text-sm leading-relaxed text-fg-muted">
                Cấu hình mốc tích điểm và xét hạng thành viên (<strong>Bạc / Vàng / Bạch Kim</strong>) áp dụng thống nhất toàn chuỗi CyberHub. Chỉ tài khoản <strong>Giám đốc chuỗi (DIRECTOR)</strong> mới có quyền xem và cập nhật chính sách này.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: REWARDS, VOUCHERS, GAME & ADS */}
      {tab === "rewards" && canRewards && <RewardsMarketingAdminPanel />}

      {/* TAB 5: STORE VIETQR PAYMENT CONFIG & WEBHOOKS */}
      {tab === "vietqr" && canVietQr && (
        <StoreVietQrSettingsPanel
          stores={storesQuery.data ?? []}
          defaultStoreId={actor?.store_id ?? storesQuery.data?.[0]?.id ?? 1}
          canChooseAnyStore={canStores || isChainDirector}
        />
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

      {/* Manager Multi-Store Assignment Modal (ADMIN -> MANAGER) */}
      <Modal
        open={Boolean(assignTarget)}
        onClose={() => setAssignTarget(null)}
        title={`Cơ sở phụ của Quản lý @${assignTarget?.username ?? ""}`}
        subtitle="Cho phép Quản lý cơ sở chuyển đổi sang điều hành các chi nhánh phụ trong cùng chuỗi."
      >
        <div className="space-y-3">
          {!isSeparated && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">
              Lưu ý: Môi trường hiện tại đang chạy chế độ <code>legacy</code>. Cấp/gỡ cơ sở phụ cho Quản lý được kích hoạt đầy đủ khi bật{" "}
              <code>CYBERHUB_RBAC_POLICY=separated</code>.
            </div>
          )}
          {assignQuery.isLoading ? (
            <Skeleton className="h-28 rounded-xl" />
          ) : (
            <div className="space-y-2">
              {(storesQuery.data ?? []).map((st) => {
                const isHome = st.id === assignTarget?.store_id;
                const assignedIds = assignQuery.data ?? [];
                const isExtra = assignedIds.includes(st.id);
                return (
                  <div
                    key={st.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated/55 px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <div className="font-semibold text-fg">
                        {st.name} <span className="font-mono text-xs text-fg-muted">({st.code})</span>
                      </div>
                      <div className="text-xs text-fg-subtle">{st.address}</div>
                    </div>
                    {isHome ? (
                      <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-xs font-semibold text-cyan-600 dark:text-cyan-300">
                        Cơ sở chính
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        variant={isExtra ? "danger" : "primary"}
                        disabled={toggleAssignMut.isPending}
                        onClick={() => toggleAssignMut.mutate({ storeId: st.id, enabled: !isExtra })}
                      >
                        {isExtra ? "Gỡ quyền" : "Cấp quyền"}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <div className="flex justify-end pt-2">
            <Button type="button" variant="secondary" onClick={() => setAssignTarget(null)}>
              Đóng
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={promoModalOpen}
        onClose={() => {
          setPromoModalOpen(false);
          setEditingPromo(null);
        }}
        title={editingPromo ? `Sửa khuyến mãi ${editingPromo.code}` : "Tạo khuyến mãi nạp ví"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            savePromoMut.mutate();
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
              <label className="mb-1 block text-xs text-fg-muted">Nạp tối thiểu (VND)</label>
              <VndInput
                required
                value={prMin}
                onValueChange={setPrMin}
                placeholder="100.000"
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Thưởng (%)</label>
              <input
                type="number"
                required
                min={0}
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
          <label className="flex items-center gap-2 text-xs text-fg cursor-pointer">
            <input
              type="checkbox"
              checked={prActive}
              onChange={(e) => setPrActive(e.target.checked)}
              className="h-4 w-4 accent-cyan-500"
            />
            Kích hoạt ngay chính sách khuyến mãi này
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setPromoModalOpen(false);
                setEditingPromo(null);
              }}
            >
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={savePromoMut.isPending}>
              Lưu chính sách
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
