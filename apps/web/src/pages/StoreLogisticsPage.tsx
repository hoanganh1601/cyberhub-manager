import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  Briefcase,
  CheckCircle2,
  ClipboardCheck,
  Handshake,
  Package,
  Plus,
  RefreshCw,
  ShoppingCart,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { Button, Modal, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDateTime, formatVnd } from "@/lib/utils";

type OpsTab = "shifts" | "inventory" | "maintenance" | "procurement" | "commercial";

function newUuidV4(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function StoreLogisticsPage() {
  const { actor, can } = useAuth();
  const qc = useQueryClient();

  const canShift = can("shift_view");
  const canInv = can("inventory_view");
  const canMaint = can("maintenance_view");
  const canProc = can("procurement_view");
  const canComm = can("commercial_view");

  const defaultTab: OpsTab = canShift
    ? "shifts"
    : canInv
      ? "inventory"
      : canMaint
        ? "maintenance"
        : canProc
          ? "procurement"
          : "commercial";
  const [tab, setTab] = useState<OpsTab>(defaultTab);

  // Shifts forms
  const [openCash, setOpenCash] = useState("500000");
  const [entryModal, setEntryModal] = useState(false);
  const [entryKind, setEntryKind] = useState<"EXPENSE" | "CASH_DROP" | "REFUND" | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT">("EXPENSE");
  const [entryAmount, setEntryAmount] = useState("50000");
  const [entryNote, setEntryNote] = useState("");
  const [closeModal, setCloseModal] = useState(false);
  const [countedCash, setCountedCash] = useState("");

  // Inventory modals
  const [addIngOpen, setAddIngOpen] = useState(false);
  const [ingName, setIngName] = useState("");
  const [ingUnit, setIngUnit] = useState<"each" | "g" | "ml">("each");
  const [ingReorder, setIngReorder] = useState("10");
  const [stockTarget, setStockTarget] = useState<{ mode: "RECEIVE" | "ISSUE" | "COUNT"; ing: Record<string, unknown> } | null>(null);
  const [stockQty, setStockQty] = useState("24");
  const [stockRef, setStockRef] = useState("PN-001");
  const [stockNote, setStockNote] = useState("");

  // Maintenance modals
  const [reportOpen, setReportOpen] = useState(false);
  const [incMachineId, setIncMachineId] = useState("");
  const [incSeverity, setIncSeverity] = useState<"LOW" | "MEDIUM" | "HIGH" | "CRITICAL">("MEDIUM");
  const [incTitle, setIncTitle] = useState("");
  const [incDesc, setIncDesc] = useState("");

  // Procurement modals
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [supCode, setSupCode] = useState("");
  const [supName, setSupName] = useState("");
  const [supTerms, setSupTerms] = useState("14");
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [prReason, setPrReason] = useState("");
  const [prIngId, setPrIngId] = useState("");
  const [prQty, setPrQty] = useState("24");

  // Commercial modals
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [cpCode, setCpCode] = useState("");
  const [cpName, setCpName] = useState("");
  const [cpType, setCpType] = useState<"GAME" | "AD_NETWORK" | "BOTH">("BOTH");
  const [cpSecretRef, setCpSecretRef] = useState("CYBERHUB_PARTNER_NEW_SECRET");

  // Queries
  const shiftsQuery = useQuery({
    queryKey: ["backoffice", "shifts"],
    queryFn: () => api.backoffice.shifts(),
    enabled: canShift && tab === "shifts",
  });

  const invQuery = useQuery({
    queryKey: ["backoffice", "inventory"],
    queryFn: () => api.backoffice.inventory(),
    enabled: canInv && tab === "inventory",
  });

  const maintQuery = useQuery({
    queryKey: ["backoffice", "maintenance"],
    queryFn: () => api.backoffice.maintenance(),
    enabled: canMaint && tab === "maintenance",
  });

  const procQuery = useQuery({
    queryKey: ["backoffice", "procurement"],
    queryFn: () => api.backoffice.procurement(),
    enabled: canProc && tab === "procurement",
  });

  const commQuery = useQuery({
    queryKey: ["backoffice", "commercial"],
    queryFn: () => api.backoffice.commercial(),
    enabled: canComm && tab === "commercial",
  });

  // Shift mutations
  const openShiftMut = useMutation({
    mutationFn: () => api.backoffice.openShift(Number(openCash)),
    onSuccess: () => {
      toast.success("Đã mở ca thu ngân thành công");
      void qc.invalidateQueries({ queryKey: ["backoffice", "shifts"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể mở ca"),
  });

  const addEntryMut = useMutation({
    mutationFn: () =>
      api.backoffice.addShiftEntry({
        kind: entryKind,
        payment_method: "CASH",
        amount: Number(entryAmount),
        note: entryNote.trim(),
      }),
    onSuccess: () => {
      toast.success("Đã ghi nhận phiếu thu/chi vào két ca");
      void qc.invalidateQueries({ queryKey: ["backoffice", "shifts"] });
      setEntryModal(false);
      setEntryNote("");
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể ghi nhận"),
  });

  const closeShiftMut = useMutation({
    mutationFn: () => api.backoffice.closeShift(Number(countedCash)),
    onSuccess: () => {
      toast.success("Đã nộp kết ca & đối soát két tiền");
      void qc.invalidateQueries({ queryKey: ["backoffice", "shifts"] });
      setCloseModal(false);
      setCountedCash("");
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể đóng ca"),
  });

  const reviewShiftMut = useMutation({
    mutationFn: (shiftId: number) => api.backoffice.reviewShift(shiftId, "Đã kiểm kê xác nhận chênh lệch ca"),
    onSuccess: () => {
      toast.success("Đã phê duyệt kết ca");
      void qc.invalidateQueries({ queryKey: ["backoffice", "shifts"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể duyệt ca"),
  });

  // Inventory mutations
  const addIngMut = useMutation({
    mutationFn: () =>
      api.backoffice.addIngredient({
        name: ingName.trim(),
        unit: ingUnit,
        reorder_point: Number(ingReorder) || 0,
      }),
    onSuccess: () => {
      toast.success("Đã thêm nguyên liệu vào kho");
      void qc.invalidateQueries({ queryKey: ["backoffice", "inventory"] });
      setAddIngOpen(false);
      setIngName("");
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể thêm nguyên liệu"),
  });

  const stockOpMut = useMutation({
    mutationFn: () => {
      const id = Number(stockTarget!.ing.id);
      const reqId = newUuidV4();
      if (stockTarget!.mode === "RECEIVE") {
        return api.backoffice.receiveIngredient(id, {
          quantity: Number(stockQty),
          reference_code: stockRef.trim() || "PN-MANUAL",
          request_id: reqId,
          note: stockNote.trim(),
        });
      }
      if (stockTarget!.mode === "ISSUE") {
        return api.backoffice.moveIngredient(id, {
          kind: "ISSUE",
          quantity: Number(stockQty),
          reference_code: stockRef.trim() || "PX-MANUAL",
          request_id: reqId,
          note: stockNote.trim() || "Xuất dùng tại bếp",
        });
      }
      return api.backoffice.proposeCount(id, {
        counted_on_hand: Number(stockQty),
        reason: stockNote.trim() || "Kiểm kê định kỳ cuối ca",
        request_id: reqId,
      });
    },
    onSuccess: () => {
      toast.success("Đã cập nhật sổ cái tồn kho");
      void qc.invalidateQueries({ queryKey: ["backoffice", "inventory"] });
      setStockTarget(null);
      setStockNote("");
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Thao tác kho thất bại"),
  });

  const decideCountMut = useMutation({
    mutationFn: ({ id, approve }: { id: number; approve: boolean }) => api.backoffice.decideCount(id, approve),
    onSuccess: () => {
      toast.success("Đã xử lý phiếu kiểm kê");
      void qc.invalidateQueries({ queryKey: ["backoffice", "inventory"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể duyệt kiểm kê"),
  });

  // Maintenance mutations
  const reportIncMut = useMutation({
    mutationFn: () =>
      api.backoffice.reportIncident({
        machine_id: Number(incMachineId),
        severity: incSeverity,
        title: incTitle.trim(),
        description: incDesc.trim(),
      }),
    onSuccess: () => {
      toast.success("Đã tạo phiếu báo cáo sự cố bảo trì");
      void qc.invalidateQueries({ queryKey: ["backoffice", "maintenance"] });
      setReportOpen(false);
      setIncTitle("");
      setIncDesc("");
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể báo cáo sự cố"),
  });

  const transitionIncMut = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Record<string, unknown> }) =>
      api.backoffice.transitionIncident(id, payload),
    onSuccess: () => {
      toast.success("Đã chuyển trạng thái bảo trì");
      void qc.invalidateQueries({ queryKey: ["backoffice", "maintenance"] });
      void qc.invalidateQueries({ queryKey: ["machines"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể chuyển trạng thái"),
  });

  // Procurement mutations
  const createSupMut = useMutation({
    mutationFn: () =>
      api.backoffice.createSupplier({
        code: supCode.trim().toUpperCase(),
        name: supName.trim(),
        payment_terms_days: Number(supTerms) || 0,
        is_active: true,
      }),
    onSuccess: () => {
      toast.success("Đã thêm nhà cung cấp");
      void qc.invalidateQueries({ queryKey: ["backoffice", "procurement"] });
      setSupModalOpen(false);
      setSupCode("");
      setSupName("");
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể tạo nhà cung cấp"),
  });

  const createPrMut = useMutation({
    mutationFn: () =>
      api.backoffice.createPurchaseRequest({
        reason: prReason.trim(),
        lines: [{ ingredient_id: Number(prIngId), quantity: Number(prQty) }],
      }),
    onSuccess: () => {
      toast.success("Đã tạo đề nghị mua hàng");
      void qc.invalidateQueries({ queryKey: ["backoffice", "procurement"] });
      setPrModalOpen(false);
      setPrReason("");
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể tạo đề nghị mua"),
  });

  const decidePrMut = useMutation({
    mutationFn: ({ id, approve }: { id: number; approve: boolean }) => api.backoffice.decidePurchaseRequest(id, approve),
    onSuccess: () => {
      toast.success("Đã xử lý đề nghị mua hàng");
      void qc.invalidateQueries({ queryKey: ["backoffice", "procurement"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể duyệt đề nghị"),
  });

  const approvePayMut = useMutation({
    mutationFn: (id: number) => api.backoffice.approvePayable(id, "Đã đối chiếu chứng từ nhận hàng"),
    onSuccess: () => {
      toast.success("Đã duyệt thanh toán công nợ NCC");
      void qc.invalidateQueries({ queryKey: ["backoffice", "procurement"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể duyệt công nợ"),
  });

  // Commercial mutations
  const createPartnerMut = useMutation({
    mutationFn: () =>
      api.backoffice.createPartner({
        code: cpCode.trim().toUpperCase(),
        name: cpName.trim(),
        partner_type: cpType,
        status: "ACTIVE",
        callback_secret_ref: cpSecretRef.trim().toUpperCase(),
      }),
    onSuccess: () => {
      toast.success("Đã thêm đối tác thương mại");
      void qc.invalidateQueries({ queryKey: ["backoffice", "commercial"] });
      setPartnerModalOpen(false);
      setCpCode("");
      setCpName("");
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể lưu đối tác"),
  });

  const campaignStatusMut = useMutation({
    mutationFn: ({ id, status }: { id: number; status: "ACTIVE" | "PAUSED" | "ENDED" }) =>
      api.backoffice.setCampaignStatus(id, status),
    onSuccess: () => {
      toast.success("Đã cập nhật trạng thái chiến dịch");
      void qc.invalidateQueries({ queryKey: ["backoffice", "commercial"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể đổi trạng thái"),
  });

  const tabs = [
    ...(canShift ? [{ id: "shifts" as const, label: "Ca & Két tiền", icon: Banknote }] : []),
    ...(canInv ? [{ id: "inventory" as const, label: "Kho & Kiểm kê", icon: Package }] : []),
    ...(canMaint ? [{ id: "maintenance" as const, label: "Bảo trì máy", icon: Wrench }] : []),
    ...(canProc ? [{ id: "procurement" as const, label: "Mua hàng & NCC", icon: ShoppingCart }] : []),
    ...(canComm ? [{ id: "commercial" as const, label: "Đối tác thương mại", icon: Handshake }] : []),
  ];

  // Typed extractions
  const activeShift = shiftsQuery.data?.active as Record<string, unknown> | null | undefined;
  const shiftList = (shiftsQuery.data?.shifts ?? []) as Record<string, unknown>[];
  const shiftEntries = (shiftsQuery.data?.entries ?? []) as Record<string, unknown>[];

  const ingredients = (invQuery.data?.ingredients ?? []) as Record<string, unknown>[];
  const counts = (invQuery.data?.counts ?? []) as Record<string, unknown>[];
  const movements = (invQuery.data?.movements ?? []) as Record<string, unknown>[];

  const incidents = (maintQuery.data?.incidents ?? []) as Record<string, unknown>[];
  const maintMachines = (maintQuery.data?.machines ?? []) as Record<string, unknown>[];
  const maintEmployees = (maintQuery.data?.employees ?? []) as Record<string, unknown>[];

  const suppliers = (procQuery.data?.suppliers ?? []) as Record<string, unknown>[];
  const procIngs = (procQuery.data?.ingredients ?? []) as Record<string, unknown>[];
  const requests = (procQuery.data?.requests ?? []) as Record<string, unknown>[];
  const orders = (procQuery.data?.orders ?? []) as Record<string, unknown>[];
  const payables = (procQuery.data?.payables ?? []) as Record<string, unknown>[];

  const partners = (commQuery.data?.partners ?? []) as Record<string, unknown>[];
  const contracts = (commQuery.data?.contracts ?? []) as Record<string, unknown>[];
  const campaigns = (commQuery.data?.campaigns ?? []) as Record<string, unknown>[];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-cyan-600 dark:text-cyan-400">
            <Briefcase className="h-4 w-4" />
            <span>{actor?.store_name} • Back-Office Operations Suite</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">Hậu cần &amp; Vận hành Back-Office</h1>
          <p className="mt-1 text-sm text-fg-muted">
            Quản lý ca két tiền, sổ cái nguyên liệu &amp; kiểm kê, phiếu bảo trì phần cứng, mua hàng nhà cung cấp và đối tác thương mại.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void qc.invalidateQueries({ queryKey: ["backoffice"] })}>
          <RefreshCw className="h-4 w-4" />
          Làm mới
        </Button>
      </div>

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

      {/* TAB 1: CASH SHIFTS */}
      {tab === "shifts" && canShift && (
        <div className="space-y-5">
          {shiftsQuery.isLoading ? (
            <Skeleton className="h-52 rounded-2xl" />
          ) : activeShift ? (
            <div className="rounded-2xl border border-cyan-500/35 bg-surface p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    CA ĐANG MỞ • {String(activeShift.code)}
                  </span>
                  <div className="mt-2 font-mono text-2xl font-bold text-fg tabular-nums">
                    Tiền đầu ca: {formatVnd(Number(activeShift.opening_cash ?? 0))}
                  </div>
                  <div className="mt-0.5 text-xs text-fg-muted">
                    Mở lúc {formatDateTime(String(activeShift.opened_at ?? ""))} • {shiftEntries.length} bút toán
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setEntryModal(true)}>
                    <Plus className="h-4 w-4" />
                    Ghi thu / chi
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setCountedCash(String(activeShift.opening_cash ?? 0));
                      setCloseModal(true);
                    }}
                  >
                    <ClipboardCheck className="h-4 w-4" />
                    Đóng ca &amp; Kiểm tiền
                  </Button>
                </div>
              </div>
              {shiftEntries.length > 0 && (
                <div className="mt-4 space-y-1.5 border-t border-border pt-3">
                  {shiftEntries.map((e) => (
                    <div key={String(e.id)} className="flex items-center justify-between rounded-xl bg-surface-elevated/50 px-3.5 py-2 text-xs">
                      <div>
                        <span className="font-mono font-bold text-cyan-600 dark:text-cyan-300">{String(e.kind)}</span>{" "}
                        <span className="text-fg">{String(e.note)}</span>
                      </div>
                      <span className="font-mono font-bold text-fg tabular-nums">{formatVnd(Number(e.amount ?? 0))}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-dashed border-border-strong bg-surface p-6">
              <div>
                <h3 className="text-base font-bold text-fg">Bạn chưa mở ca thu ngân</h3>
                <p className="mt-0.5 text-xs text-fg-muted">Nhập số tiền mặt bàn giao đầu ca để bắt đầu ghi sổ két.</p>
              </div>
              {can("shift_operate") && (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step={50000}
                    value={openCash}
                    onChange={(e) => setOpenCash(e.target.value)}
                    className="h-10 w-40 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
                  />
                  <Button variant="primary" disabled={openShiftMut.isPending} onClick={() => openShiftMut.mutate()}>
                    Mở ca ngay
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="rounded-2xl border border-border bg-surface p-5">
            <h3 className="mb-3 text-base font-bold text-fg">Lịch sử ca làm việc ({shiftList.length})</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-fg-subtle">
                  <tr>
                    <th className="py-2 pr-4">Mã ca</th>
                    <th className="py-2 pr-4">Thu ngân</th>
                    <th className="py-2 pr-4 text-right">Đầu ca</th>
                    <th className="py-2 pr-4 text-right">Dự kiến</th>
                    <th className="py-2 pr-4 text-right">Thực đếm</th>
                    <th className="py-2 pr-4">Trạng thái</th>
                    <th className="py-2 text-right">Duyệt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {shiftList.map((s) => (
                    <tr key={String(s.id)} className="hover:bg-surface-elevated/40">
                      <td className="py-2.5 pr-4 font-mono text-xs font-bold text-cyan-600 dark:text-cyan-300">{String(s.code)}</td>
                      <td className="py-2.5 pr-4 text-fg">{String(s.employee_name ?? `#${s.employee_id}`)}</td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">{formatVnd(Number(s.opening_cash ?? 0))}</td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">{formatVnd(Number(s.expected_cash ?? 0))}</td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                        {s.counted_cash !== null && s.counted_cash !== undefined ? formatVnd(Number(s.counted_cash)) : "—"}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 font-mono text-xs font-semibold text-fg">
                          {String(s.status)}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        {s.status === "PENDING_REVIEW" && can("shift_review") && s.employee_id !== actor?.employee_id && (
                          <Button size="sm" variant="primary" onClick={() => reviewShiftMut.mutate(Number(s.id))}>
                            Duyệt ca
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: INVENTORY */}
      {tab === "inventory" && canInv && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-fg">Tồn kho nguyên liệu ({ingredients.length})</h2>
            {can("inventory_configure") && (
              <Button variant="primary" size="sm" onClick={() => setAddIngOpen(true)}>
                <Plus className="h-4 w-4" />
                Thêm nguyên liệu
              </Button>
            )}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border bg-surface p-4">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-fg-subtle">
                <tr>
                  <th className="py-2.5 pr-4">Nguyên liệu</th>
                  <th className="py-2.5 pr-4 text-right">Tồn thực tế</th>
                  <th className="py-2.5 pr-4 text-right">Đang giữ (POS)</th>
                  <th className="py-2.5 pr-4 text-right">Khả dụng</th>
                  <th className="py-2.5 pr-4 text-right">Ngưỡng đặt lại</th>
                  <th className="py-2.5 text-right">Thao tác kho</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {ingredients.map((ing) => {
                  const avail = Number(ing.available ?? ing.on_hand ?? 0);
                  const reorder = Number(ing.reorder_point ?? 0);
                  const low = reorder > 0 && avail <= reorder;
                  return (
                    <tr key={String(ing.id)} className="hover:bg-surface-elevated/40">
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-2 font-semibold text-fg">
                          {String(ing.name)}
                          {low && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-300">
                              <AlertTriangle className="h-3 w-3" /> Sắp hết
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-fg-subtle">{String(ing.code)}</div>
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums">
                        {Number(ing.on_hand ?? 0).toLocaleString("vi-VN")} {String(ing.unit)}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono text-amber-600 dark:text-amber-300 tabular-nums">
                        {Number(ing.reserved ?? 0).toLocaleString("vi-VN")}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono font-bold text-cyan-600 dark:text-cyan-300 tabular-nums">
                        {avail.toLocaleString("vi-VN")} {String(ing.unit)}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono text-fg-muted tabular-nums">
                        {reorder.toLocaleString("vi-VN")}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          {can("inventory_receive") && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setStockQty("24");
                                setStockRef(`PN-${Date.now().toString().slice(-4)}`);
                                setStockTarget({ mode: "RECEIVE", ing });
                              }}
                            >
                              <ArrowDownToLine className="h-3.5 w-3.5 text-emerald-500" />
                              Nhập
                            </Button>
                          )}
                          {can("inventory_issue") && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setStockQty("1");
                                setStockRef(`PX-${Date.now().toString().slice(-4)}`);
                                setStockTarget({ mode: "ISSUE", ing });
                              }}
                            >
                              <ArrowUpFromLine className="h-3.5 w-3.5 text-amber-500" />
                              Xuất
                            </Button>
                          )}
                          {can("inventory_count") && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setStockQty(String(ing.on_hand ?? 0));
                                setStockTarget({ mode: "COUNT", ing });
                              }}
                            >
                              Kiểm kê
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

          {counts.length > 0 && (
            <div className="rounded-2xl border border-border bg-surface p-5">
              <h3 className="mb-3 text-base font-bold text-fg">Phiếu kiểm kê chờ duyệt (Maker-Checker)</h3>
              <div className="space-y-2">
                {counts.map((c) => (
                  <div key={String(c.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-elevated/50 p-3 text-xs">
                    <div>
                      <strong className="text-fg">Nguyên liệu #{String(c.ingredient_id)}</strong> • Đếm thực tế:{" "}
                      <span className="font-mono font-bold text-cyan-600 dark:text-cyan-300">{String(c.counted_on_hand)}</span> ({String(c.status)})
                      <div className="text-fg-muted">{String(c.reason)}</div>
                    </div>
                    {c.status === "PENDING" && can("inventory_approve") && c.proposed_by !== actor?.employee_id && (
                      <div className="flex gap-1.5">
                        <Button size="sm" variant="primary" onClick={() => decideCountMut.mutate({ id: Number(c.id), approve: true })}>
                          Duyệt
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => decideCountMut.mutate({ id: Number(c.id), approve: false })}>
                          Từ chối
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {movements.length > 0 && (
            <div className="rounded-2xl border border-border bg-surface p-5">
              <h3 className="mb-3 text-sm font-bold uppercase tracking-wider text-fg-subtle">
                Sổ cái biến động kho gần nhất ({movements.length})
              </h3>
              <div className="max-h-52 space-y-1.5 overflow-y-auto text-xs">
                {movements.slice(0, 15).map((m) => (
                  <div key={String(m.id)} className="flex items-center justify-between rounded-lg bg-surface-elevated/40 px-3 py-2">
                    <span>
                      <strong className="font-mono text-cyan-600 dark:text-cyan-300">{String(m.kind)}</strong> ·{" "}
                      <strong className="text-fg">{String(m.ingredient_name)}</strong> ({String(m.quantity)} {String(m.unit)}) —{" "}
                      <span className="text-fg-muted">{String(m.note ?? m.reference_code ?? "")}</span>
                    </span>
                    <span className="font-mono text-[11px] text-fg-subtle">{formatDateTime(String(m.created_at ?? ""))}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MAINTENANCE */}
      {tab === "maintenance" && canMaint && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-fg">Phiếu sự cố &amp; Bảo trì dàn máy ({incidents.length})</h2>
            {can("maintenance_report") && (
              <Button variant="primary" size="sm" onClick={() => setReportOpen(true)}>
                <Plus className="h-4 w-4" />
                Báo cáo sự cố máy
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {incidents.map((inc) => {
              const st = String(inc.status);
              const firstStaffId = Number(maintEmployees[0]?.id ?? actor?.employee_id ?? 1);
              return (
                <div key={String(inc.id)} className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-cyan-500/15 px-2 py-0.5 font-mono text-xs font-bold text-cyan-600 dark:text-cyan-300">
                          {String(inc.machine_code)}
                        </span>
                        <span className="font-mono text-xs text-fg-muted">{String(inc.code)}</span>
                      </div>
                      <h3 className="mt-1.5 text-base font-bold text-fg">{String(inc.title)}</h3>
                    </div>
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 font-mono text-xs font-bold",
                        inc.severity === "HIGH" || inc.severity === "CRITICAL"
                          ? "bg-rose-500/15 text-rose-600 dark:text-rose-300"
                          : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                      )}
                    >
                      {String(inc.severity)} · {st}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-fg-muted">{String(inc.description)}</p>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
                    <span className="text-fg-subtle">
                      Phụ trách: <strong className="text-fg">{String(inc.assigned_to_name ?? "Chưa phân công")}</strong>
                    </span>
                    <div className="flex gap-1.5">
                      {st === "REPORTED" && can("maintenance_manage") && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            transitionIncMut.mutate({
                              id: Number(inc.id),
                              payload: { status: "ASSIGNED", assigned_to: firstStaffId, note: "Phân công xử lý" },
                            })
                          }
                        >
                          Phân công
                        </Button>
                      )}
                      {st === "ASSIGNED" && (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() =>
                            transitionIncMut.mutate({
                              id: Number(inc.id),
                              payload: { status: "IN_PROGRESS", note: "Bắt đầu sửa chữa, khóa máy bảo trì" },
                            })
                          }
                        >
                          Bắt đầu sửa
                        </Button>
                      )}
                      {st === "IN_PROGRESS" && (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() =>
                            transitionIncMut.mutate({
                              id: Number(inc.id),
                              payload: {
                                status: "COMPLETED",
                                resolution: "Đã vệ sinh/thay thế linh kiện và chạy kiểm tra ổn định",
                                labor_cost: 0,
                                parts: [],
                              },
                            })
                          }
                        >
                          Báo sửa xong
                        </Button>
                      )}
                      {st === "COMPLETED" && can("maintenance_manage") && inc.assigned_to !== actor?.employee_id && (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() =>
                            transitionIncMut.mutate({
                              id: Number(inc.id),
                              payload: { status: "VERIFIED", note: "Nghiệm thu OK — mở lại máy" },
                            })
                          }
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Nghiệm thu mở máy
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: PROCUREMENT */}
      {tab === "procurement" && canProc && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-fg">Nhà cung cấp &amp; Chuỗi mua hàng</h2>
            <div className="flex gap-2">
              {can("procurement_manage_suppliers") && (
                <Button size="sm" variant="secondary" onClick={() => setSupModalOpen(true)}>
                  <Plus className="h-4 w-4" /> Nhà cung cấp
                </Button>
              )}
              {can("procurement_request") && (
                <Button size="sm" variant="primary" onClick={() => setPrModalOpen(true)}>
                  <Plus className="h-4 w-4" /> Đề nghị mua hàng
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* Suppliers */}
            <div className="rounded-2xl border border-border bg-surface p-4">
              <h3 className="mb-3 text-sm font-bold text-fg">Nhà cung cấp ({suppliers.length})</h3>
              <div className="space-y-2.5 text-xs">
                {suppliers.map((s) => (
                  <div key={String(s.id)} className="rounded-xl bg-surface-elevated/55 p-3">
                    <div className="font-mono font-bold text-cyan-600 dark:text-cyan-300">{String(s.code)}</div>
                    <div className="mt-0.5 font-semibold text-fg">{String(s.name)}</div>
                    <div className="mt-0.5 text-fg-muted">Công nợ: {String(s.payment_terms_days)} ngày</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Requests & Orders */}
            <div className="rounded-2xl border border-border bg-surface p-4">
              <h3 className="mb-3 text-sm font-bold text-fg">
                Đề nghị ({requests.length}) &amp; Đơn mua ({orders.length})
              </h3>
              <div className="space-y-2.5 text-xs">
                {requests.map((r) => (
                  <div key={String(r.id)} className="rounded-xl border border-border bg-surface-elevated/45 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-fg">{String(r.code)}</span>
                      <span className="rounded bg-surface px-2 py-0.5 font-mono text-[10px]">{String(r.status)}</span>
                    </div>
                    <div className="mt-1 text-fg-muted">{String(r.reason)}</div>
                    {r.status === "PENDING" && can("procurement_approve") && r.requested_by !== actor?.employee_id && (
                      <div className="mt-2 flex gap-1.5">
                        <Button size="sm" variant="primary" onClick={() => decidePrMut.mutate({ id: Number(r.id), approve: true })}>
                          Duyệt
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => decidePrMut.mutate({ id: Number(r.id), approve: false })}>
                          Từ chối
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
                {orders.map((o) => (
                  <div key={String(o.id)} className="rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-cyan-600 dark:text-cyan-300">{String(o.code)}</span>
                      <span className="font-mono font-bold text-fg">{formatVnd(Number(o.total_amount ?? 0))}</span>
                    </div>
                    <div className="mt-0.5 text-fg-muted">
                      {String(o.supplier_name)} • {String(o.status)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Payables */}
            <div className="rounded-2xl border border-border bg-surface p-4">
              <h3 className="mb-3 text-sm font-bold text-fg">Công nợ phải trả ({payables.length})</h3>
              <div className="space-y-2.5 text-xs">
                {payables.map((p) => (
                  <div key={String(p.id)} className="rounded-xl border border-border bg-surface-elevated/55 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-fg">{String(p.order_code)}</span>
                      <span className="font-mono font-bold text-amber-600 dark:text-amber-300">
                        {formatVnd(Number(p.amount ?? 0))}
                      </span>
                    </div>
                    <div className="mt-0.5 text-fg-muted">
                      {String(p.supplier_name)} • {String(p.status)}
                    </div>
                    {p.status === "UNPAID" && !p.approved_by && can("procurement_approve_payment") && (
                      <div className="mt-2">
                        <Button size="sm" variant="primary" onClick={() => approvePayMut.mutate(Number(p.id))}>
                          Duyệt chi công nợ
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: COMMERCIAL PARTNERS */}
      {tab === "commercial" && canComm && (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-fg">Đối tác Thương mại, Hợp đồng &amp; Chiến dịch</h2>
            {can("commercial_manage") && (
              <Button size="sm" variant="primary" onClick={() => setPartnerModalOpen(true)}>
                <Plus className="h-4 w-4" />
                Thêm đối tác
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-border bg-surface p-4">
              <h3 className="mb-3 text-sm font-bold text-fg">Đối tác ({partners.length})</h3>
              <div className="space-y-2.5 text-xs">
                {partners.map((p) => (
                  <div key={String(p.id)} className="rounded-xl bg-surface-elevated/55 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-cyan-600 dark:text-cyan-300">{String(p.code)}</span>
                      <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-300">{String(p.status)}</span>
                    </div>
                    <div className="mt-0.5 font-semibold text-fg">{String(p.name)}</div>
                    <div className="mt-0.5 font-mono text-[10px] text-fg-subtle">{String(p.callback_secret_ref)}</div>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-2xl border border-border bg-surface p-4">
              <h3 className="mb-3 text-sm font-bold text-fg">Hợp đồng ({contracts.length})</h3>
              <div className="space-y-2.5 text-xs">
                {contracts.map((c) => (
                  <div key={String(c.id)} className="rounded-xl bg-surface-elevated/55 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-fg">{String(c.code)}</span>
                      <span className="font-mono text-[10px] text-cyan-600 dark:text-cyan-300">{String(c.status)}</span>
                    </div>
                    <div className="mt-0.5 text-fg-muted">
                      {String(c.partner_name)} • {String(c.revenue_model)} ({formatVnd(Number(c.rate_amount ?? 0))})
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-2xl border border-border bg-surface p-4">
              <h3 className="mb-3 text-sm font-bold text-fg">Chiến dịch ({campaigns.length})</h3>
              <div className="space-y-2.5 text-xs">
                {campaigns.map((cm) => (
                  <div key={String(cm.id)} className="rounded-xl bg-surface-elevated/55 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-fg">{String(cm.code)}</span>
                      <span className="rounded bg-surface px-2 py-0.5 font-mono text-[10px]">{String(cm.status)}</span>
                    </div>
                    <div className="mt-0.5 font-semibold text-fg">{String(cm.name)}</div>
                    {can("commercial_manage") && cm.status !== "ENDED" && (
                      <div className="mt-2 flex gap-1.5">
                        {cm.status === "ACTIVE" ? (
                          <Button size="sm" variant="secondary" onClick={() => campaignStatusMut.mutate({ id: Number(cm.id), status: "PAUSED" })}>
                            Tạm dừng
                          </Button>
                        ) : (
                          <Button size="sm" variant="primary" onClick={() => campaignStatusMut.mutate({ id: Number(cm.id), status: "ACTIVE" })}>
                            Kích hoạt
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODALS */}
      <Modal open={entryModal} onClose={() => setEntryModal(false)} title="Ghi bút toán thu / chi két ca">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); addEntryMut.mutate(); }} className="space-y-3.5">
          <select
            value={entryKind}
            onChange={(e) => setEntryKind(e.target.value as typeof entryKind)}
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
          >
            <option value="EXPENSE">Chi phí vận hành (EXPENSE)</option>
            <option value="CASH_DROP">Nộp bớt tiền về két chủ (CASH_DROP)</option>
            <option value="REFUND">Hoàn tiền mặt (REFUND)</option>
          </select>
          <input
            type="number"
            required
            min={1000}
            value={entryAmount}
            onChange={(e) => setEntryAmount(e.target.value)}
            placeholder="Số tiền (VND)"
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
          />
          <input
            required
            value={entryNote}
            onChange={(e) => setEntryNote(e.target.value)}
            placeholder="Nội dung chi / nộp két..."
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEntryModal(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={addEntryMut.isPending}>Ghi sổ ca</Button>
          </div>
        </form>
      </Modal>

      <Modal open={closeModal} onClose={() => setCloseModal(false)} title="Đóng ca & Đối soát tiền mặt thực đếm">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); closeShiftMut.mutate(); }} className="space-y-4">
          <input
            type="number"
            required
            min={0}
            value={countedCash}
            onChange={(e) => setCountedCash(e.target.value)}
            placeholder="Tổng tiền mặt đếm được trong ngăn kéo (VND)"
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCloseModal(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={closeShiftMut.isPending}>Xác nhận đóng ca</Button>
          </div>
        </form>
      </Modal>

      <Modal open={addIngOpen} onClose={() => setAddIngOpen(false)} title="Thêm nguyên liệu kho mới">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); addIngMut.mutate(); }} className="space-y-3.5">
          <input
            required
            value={ingName}
            onChange={(e) => setIngName(e.target.value)}
            placeholder="Tên nguyên liệu (VD: Trà túi lọc đào)"
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
          />
          <div className="grid grid-cols-2 gap-3">
            <select
              value={ingUnit}
              onChange={(e) => setIngUnit(e.target.value as typeof ingUnit)}
              className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            >
              <option value="each">Cái / Lon / Gói (each)</option>
              <option value="g">Gram (g)</option>
              <option value="ml">Mililit (ml)</option>
            </select>
            <input
              type="number"
              min={0}
              value={ingReorder}
              onChange={(e) => setIngReorder(e.target.value)}
              placeholder="Ngưỡng đặt lại"
              className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAddIngOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={addIngMut.isPending}>Thêm vào kho</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(stockTarget)}
        onClose={() => setStockTarget(null)}
        title={
          stockTarget?.mode === "RECEIVE"
            ? `Nhập kho: ${String(stockTarget.ing.name)}`
            : stockTarget?.mode === "ISSUE"
              ? `Xuất kho: ${String(stockTarget.ing.name)}`
              : `Đề xuất kiểm kê: ${String(stockTarget?.ing.name ?? "")}`
        }
      >
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); stockOpMut.mutate(); }} className="space-y-3.5">
          <input
            type="number"
            required
            min={stockTarget?.mode === "COUNT" ? 0 : 1}
            value={stockQty}
            onChange={(e) => setStockQty(e.target.value)}
            placeholder="Số lượng"
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
          />
          {stockTarget?.mode !== "COUNT" && (
            <input
              required
              value={stockRef}
              onChange={(e) => setStockRef(e.target.value)}
              placeholder="Mã chứng từ (VD: PN-2026-01)"
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
            />
          )}
          <input
            required={stockTarget?.mode !== "RECEIVE"}
            value={stockNote}
            onChange={(e) => setStockNote(e.target.value)}
            placeholder="Lý do / Ghi chú..."
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setStockTarget(null)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={stockOpMut.isPending}>Xác nhận</Button>
          </div>
        </form>
      </Modal>

      <Modal open={reportOpen} onClose={() => setReportOpen(false)} title="Báo cáo sự cố phần cứng / thiết bị">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); reportIncMut.mutate(); }} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <select
              required
              value={incMachineId}
              onChange={(e) => setIncMachineId(e.target.value)}
              className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            >
              <option value="">— Chọn máy —</option>
              {maintMachines.map((m) => (
                <option key={String(m.id)} value={String(m.id)}>
                  {String(m.code)} — {String(m.name)}
                </option>
              ))}
            </select>
            <select
              value={incSeverity}
              onChange={(e) => setIncSeverity(e.target.value as typeof incSeverity)}
              className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            >
              <option value="LOW">LOW (Nhẹ)</option>
              <option value="MEDIUM">MEDIUM (Trung bình)</option>
              <option value="HIGH">HIGH (Cao)</option>
              <option value="CRITICAL">CRITICAL (Khẩn cấp)</option>
            </select>
          </div>
          <input
            required
            value={incTitle}
            onChange={(e) => setIncTitle(e.target.value)}
            placeholder="Tiêu đề sự cố (VD: Màn hình 240Hz nhấp nháy)"
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
          />
          <textarea
            required
            rows={3}
            value={incDesc}
            onChange={(e) => setIncDesc(e.target.value)}
            placeholder="Mô tả chi tiết triệu chứng..."
            className="w-full rounded-xl border border-border-strong bg-surface-elevated p-3 text-sm text-fg"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setReportOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={reportIncMut.isPending}>Tạo phiếu sự cố</Button>
          </div>
        </form>
      </Modal>

      <Modal open={supModalOpen} onClose={() => setSupModalOpen(false)} title="Thêm nhà cung cấp mới">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); createSupMut.mutate(); }} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <input required value={supCode} onChange={(e) => setSupCode(e.target.value.toUpperCase())} placeholder="Mã NCC (VD: NCC-ICE)" className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            <input type="number" min={0} max={365} value={supTerms} onChange={(e) => setSupTerms(e.target.value)} placeholder="Hạn công nợ (ngày)" className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
          </div>
          <input required value={supName} onChange={(e) => setSupName(e.target.value)} placeholder="Tên công ty / nhà cung cấp" className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setSupModalOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={createSupMut.isPending}>Lưu NCC</Button>
          </div>
        </form>
      </Modal>

      <Modal open={prModalOpen} onClose={() => setPrModalOpen(false)} title="Tạo đề nghị mua hàng">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); createPrMut.mutate(); }} className="space-y-3.5">
          <select required value={prIngId} onChange={(e) => setPrIngId(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg">
            <option value="">— Chọn nguyên liệu cần mua —</option>
            {procIngs.map((i) => (
              <option key={String(i.id)} value={String(i.id)}>{String(i.name)} ({String(i.unit)})</option>
            ))}
          </select>
          <input type="number" required min={1} value={prQty} onChange={(e) => setPrQty(e.target.value)} placeholder="Số lượng đặt mua" className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
          <input required value={prReason} onChange={(e) => setPrReason(e.target.value)} placeholder="Lý do đề nghị nhập hàng..." className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPrModalOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={createPrMut.isPending}>Gửi đề nghị</Button>
          </div>
        </form>
      </Modal>

      <Modal open={partnerModalOpen} onClose={() => setPartnerModalOpen(false)} title="Thêm đối tác thương mại">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); createPartnerMut.mutate(); }} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <input required value={cpCode} onChange={(e) => setCpCode(e.target.value.toUpperCase())} placeholder="Mã (VD: VNG_GAMES)" className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            <select value={cpType} onChange={(e) => setCpType(e.target.value as typeof cpType)} className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg">
              <option value="BOTH">GAME + AD_NETWORK</option>
              <option value="GAME">GAME</option>
              <option value="AD_NETWORK">AD_NETWORK</option>
            </select>
          </div>
          <input required value={cpName} onChange={(e) => setCpName(e.target.value)} placeholder="Tên đối tác" className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg" />
          <input required value={cpSecretRef} onChange={(e) => setCpSecretRef(e.target.value.toUpperCase())} placeholder="Tên biến ENV secret (CYBERHUB_PARTNER_*_SECRET)" className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-xs text-fg" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPartnerModalOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={createPartnerMut.isPending}>Lưu đối tác</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
