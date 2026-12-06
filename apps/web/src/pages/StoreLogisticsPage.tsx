import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  Box,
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
import { CommercialPartnersPanel } from "@/components/backoffice/CommercialPartnersPanel";
import { InventoryRecipeBomPanel } from "@/components/backoffice/InventoryRecipeBomPanel";
import { ProcurementLogisticsPanel } from "@/components/backoffice/ProcurementLogisticsPanel";
import { CyberHubFloor3DPanel } from "@/components/floor3d/CyberHubFloor3DPanel";
import { Button, Modal, Skeleton, VndInput } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDateTime, formatVnd } from "@/lib/utils";

type OpsTab = "shifts" | "inventory" | "floor3d" | "maintenance" | "procurement" | "commercial";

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

  const tabs = [
    ...(canShift ? [{ id: "shifts" as const, label: "Ca & Két tiền", icon: Banknote }] : []),
    ...(canInv ? [{ id: "inventory" as const, label: "Kho & Kiểm kê", icon: Package }] : []),
    ...(canInv ? [{ id: "floor3d" as const, label: "Không gian Kho 3D", icon: Box }] : []),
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
  const recipeItems = (invQuery.data?.items ?? []) as Record<string, unknown>[];
  const recipes = (invQuery.data?.recipes ?? []) as Record<string, unknown>[];
  const recipeTracking = (invQuery.data?.tracking ?? {}) as Record<string, boolean>;

  const incidents = (maintQuery.data?.incidents ?? []) as Record<string, unknown>[];
  const maintMachines = (maintQuery.data?.machines ?? []) as Record<string, unknown>[];
  const maintEmployees = (maintQuery.data?.employees ?? []) as Record<string, unknown>[];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-cyan-600 dark:text-cyan-400">
            <Briefcase className="h-4 w-4" />
            <span>{actor?.store_name} • Back-Office Operations Suite</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">Hậu cần &amp; Vận hành Back-Office</h1>
          <p className="mt-1.5 text-[15px] text-fg-muted">
            {actor?.role === "INVENTORY"
              ? "Quản lý sổ cái tồn kho nguyên liệu, kiểm kê định kỳ, đề xuất mua hàng nhà cung cấp và báo cáo bảo trì thiết bị."
              : actor?.role === "KITCHEN"
                ? "Tra cứu tồn kho nguyên liệu phục vụ bếp và gửi phiếu báo cáo sự cố thiết bị khi cần bảo trì."
                : actor?.role === "DIRECTOR"
                  ? "Phê duyệt công nợ mua hàng nhà cung cấp và quản trị đối soát đối tác thương mại toàn chuỗi."
                  : "Quản lý ca két tiền, sổ cái nguyên liệu & kiểm kê, phiếu bảo trì phần cứng, mua hàng nhà cung cấp và đối tác thương mại."}
          </p>
        </div>
        <Button variant="secondary" size="md" onClick={() => void qc.invalidateQueries({ queryKey: ["backoffice"] })}>
          <RefreshCw className="h-4 w-4" />
          Làm mới
        </Button>
      </div>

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
              <Icon className="h-4.5 w-4.5" />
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
                  <div className="mt-1 text-sm text-fg-muted">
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
                <div className="mt-4 space-y-2 border-t border-border pt-3.5">
                  {shiftEntries.map((e) => (
                    <div key={String(e.id)} className="flex items-center justify-between rounded-xl bg-surface-elevated/55 px-4 py-2.5 text-sm">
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
                <h3 className="text-lg font-bold text-fg">Bạn chưa mở ca thu ngân</h3>
                <p className="mt-1 text-sm text-fg-muted">Nhập số tiền mặt bàn giao đầu ca để bắt đầu ghi sổ két.</p>
              </div>
              {can("shift_operate") && (
                <div className="flex items-center gap-2">
                  <VndInput
                    value={openCash}
                    onValueChange={setOpenCash}
                    placeholder="500.000"
                    className="h-10 w-44 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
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
                      <td className="py-3 pr-4 font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">{String(s.code)}</td>
                      <td className="py-3 pr-4 text-fg">{String(s.employee_name ?? `#${s.employee_id}`)}</td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums">{formatVnd(Number(s.opening_cash ?? 0))}</td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums">{formatVnd(Number(s.expected_cash ?? 0))}</td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums">
                        {s.counted_cash !== null && s.counted_cash !== undefined ? formatVnd(Number(s.counted_cash)) : "—"}
                      </td>
                      <td className="py-3 pr-4">
                        <span className="rounded-full bg-surface-elevated px-2.5 py-1 font-mono text-xs font-semibold text-fg">
                          {String(s.status)}
                        </span>
                      </td>
                      <td className="py-3 text-right">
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
            <h2 className="text-xl font-bold text-fg">Tồn kho nguyên liệu ({ingredients.length})</h2>
            {can("inventory_configure") && (
              <Button variant="primary" size="sm" onClick={() => setAddIngOpen(true)}>
                <Plus className="h-4 w-4" />
                Thêm nguyên liệu
              </Button>
            )}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border bg-surface p-5">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-fg-subtle">
                <tr>
                  <th className="py-3 pr-4">Nguyên liệu</th>
                  <th className="py-3 pr-4 text-right">Tồn thực tế</th>
                  <th className="py-3 pr-4 text-right">Đang giữ (POS)</th>
                  <th className="py-3 pr-4 text-right">Khả dụng</th>
                  <th className="py-3 pr-4 text-right">Ngưỡng đặt lại</th>
                  {(can("inventory_receive") || can("inventory_issue") || can("inventory_count")) && (
                    <th className="py-3 text-right">Thao tác kho</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {ingredients.map((ing) => {
                  const avail = Number(ing.available ?? ing.on_hand ?? 0);
                  const reorder = Number(ing.reorder_point ?? 0);
                  const low = reorder > 0 && avail <= reorder;
                  const canStockAction =
                    can("inventory_receive") || can("inventory_issue") || can("inventory_count");
                  return (
                    <tr key={String(ing.id)} className="hover:bg-surface-elevated/40">
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-2 text-[15px] font-semibold text-fg">
                          {String(ing.name)}
                          {low && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-600 dark:text-amber-300">
                              <AlertTriangle className="h-3.5 w-3.5" /> Sắp hết
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-xs text-fg-subtle">{String(ing.code)}</div>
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
                      {canStockAction && (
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
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {can("inventory_configure") && (
            <InventoryRecipeBomPanel
              items={recipeItems}
              ingredients={ingredients}
              recipes={recipes}
              tracking={recipeTracking}
            />
          )}

          {counts.length > 0 && (
            <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
              <h3 className="mb-3.5 text-base font-bold text-fg">Phiếu kiểm kê chờ duyệt (Maker-Checker)</h3>
              <div className="space-y-2.5">
                {counts.map((c) => (
                  <div key={String(c.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-elevated/55 p-4 text-sm">
                    <div>
                      <strong className="text-fg">Nguyên liệu #{String(c.ingredient_id)}</strong> • Đếm thực tế:{" "}
                      <span className="font-mono font-bold text-cyan-600 dark:text-cyan-300">{String(c.counted_on_hand)}</span> ({String(c.status)})
                      <div className="mt-0.5 text-fg-muted">{String(c.reason)}</div>
                    </div>
                    {c.status === "PENDING" && can("inventory_approve") && c.proposed_by !== actor?.employee_id && (
                      <div className="flex gap-2">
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
            <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
              <h3 className="mb-3.5 text-base font-bold text-fg">
                Sổ cái biến động kho gần nhất ({movements.length})
              </h3>
              <div className="max-h-60 space-y-2 overflow-y-auto text-sm">
                {movements.slice(0, 15).map((m) => (
                  <div key={String(m.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-elevated/45 px-4 py-2.5">
                    <span>
                      <strong className="font-mono text-cyan-600 dark:text-cyan-300">{String(m.kind)}</strong> ·{" "}
                      <strong className="text-fg">{String(m.ingredient_name)}</strong> ({String(m.quantity)} {String(m.unit)}) —{" "}
                      <span className="text-fg-muted">{String(m.note ?? m.reference_code ?? "")}</span>
                    </span>
                    <span className="font-mono text-xs text-fg-subtle">{formatDateTime(String(m.created_at ?? ""))}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MAINTENANCE */}
      {tab === "maintenance" && canMaint && (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-fg">Phiếu sự cố &amp; Bảo trì dàn máy ({incidents.length})</h2>
            {can("maintenance_report") && (
              <Button variant="primary" size="md" onClick={() => setReportOpen(true)}>
                <Plus className="h-4 w-4" />
                Báo cáo sự cố máy
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {incidents.map((inc) => {
              const st = String(inc.status);
              const firstStaffId = Number(maintEmployees[0]?.id ?? actor?.employee_id ?? 1);
              return (
                <div key={String(inc.id)} className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-lg bg-cyan-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-cyan-600 dark:text-cyan-300">
                          {String(inc.machine_code)}
                        </span>
                        <span className="font-mono text-sm text-fg-muted">{String(inc.code)}</span>
                      </div>
                      <h3 className="mt-2 text-lg font-bold text-fg">{String(inc.title)}</h3>
                    </div>
                    <span
                      className={cn(
                        "rounded-full px-3 py-1 font-mono text-xs font-bold",
                        inc.severity === "HIGH" || inc.severity === "CRITICAL"
                          ? "bg-rose-500/15 text-rose-600 dark:text-rose-300"
                          : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                      )}
                    >
                      {String(inc.severity)} · {st}
                    </span>
                  </div>
                  <p className="mt-2.5 text-sm leading-relaxed text-fg-muted">{String(inc.description)}</p>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5 text-sm">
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

      {/* TAB 2B: 3D INVENTORY & BACK-OF-HOUSE SPATIAL VIEW */}
      {tab === "floor3d" && canInv && <CyberHubFloor3DPanel compact />}

      {/* TAB 4: PROCUREMENT */}
      {tab === "procurement" && canProc && <ProcurementLogisticsPanel />}

      {/* TAB 5: COMMERCIAL PARTNERS */}
      {tab === "commercial" && canComm && <CommercialPartnersPanel />}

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
          <VndInput
            required
            value={entryAmount}
            onValueChange={setEntryAmount}
            placeholder="Số tiền (VND, VD: 50.000)"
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
          <VndInput
            required
            value={countedCash}
            onValueChange={setCountedCash}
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
    </div>
  );
}
