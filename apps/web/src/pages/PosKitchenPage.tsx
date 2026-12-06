import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Banknote,
  Bell,
  Box,
  CheckCircle2,
  ChefHat,
  Clock,
  Coffee,
  Flame,
  History,
  Percent,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Ticket,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type {
  MenuCategory,
  MenuItem,
  MenuOrder,
  PaymentIntentDTO,
  PosPromotion,
  PosReversal,
} from "@cyberhub/api-contract";
import {
  CancelOrderModal,
  CounterVoucherModal,
  DecidePosReversalModal,
  MenuCategoryModal,
  MenuItemModal,
  PosPromotionModal,
  RequestPosReversalModal,
} from "@/components/PosKitchenModals";
import { ThermalReceiptModal } from "@/components/ThermalReceiptModal";
import { VietQrPaymentModal } from "@/components/VietQrPaymentModal";
import { CyberHubFloor3DPanel } from "@/components/floor3d/CyberHubFloor3DPanel";
import { Button, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { buildPosThermalTicket, type ThermalTicketData } from "@/lib/printExport";
import { isSoundMuted, playKitchenBell, setSoundMuted } from "@/lib/sound";
import { cn, formatDateTime, formatDuration, formatVnd } from "@/lib/utils";

type PosTab = "kds" | "floor3d" | "menu" | "promotions" | "history";

const PROMO_KIND_LABEL: Record<string, string> = {
  PLAY_DRINK: "Giảm tiền đồ uống",
  BOGO: "Mua 3 trả 2",
  TIER_PERCENT: "Ưu đãi hạng thành viên",
};

const ORDER_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  NEW: { label: "Mới đặt", cls: "border-cyan-500/35 bg-cyan-500/12 text-cyan-600 dark:text-cyan-300" },
  PREPARING: { label: "Đang làm", cls: "border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-300" },
  SERVED: { label: "Đã giao", cls: "border-emerald-500/35 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300" },
  PAID: { label: "Đã thu", cls: "border-indigo-500/35 bg-indigo-500/12 text-indigo-600 dark:text-indigo-300" },
  CANCELLED: { label: "Đã hủy", cls: "border-slate-500/30 bg-slate-500/10 text-fg-muted" },
  REFUNDED: { label: "Đã hoàn", cls: "border-rose-500/35 bg-rose-500/12 text-rose-600 dark:text-rose-300" },
};

export function PosKitchenPage() {
  const { actor, can } = useAuth();
  const qc = useQueryClient();

  const [tab, setTab] = useState<PosTab>("kds");
  const [muted, setMuted] = useState(() => isSoundMuted());
  const [search, setSearch] = useState("");
  const [menuFilter, setMenuFilter] = useState<"ALL" | "FOOD" | "DRINK" | "UNAVAILABLE">("ALL");
  const [reversalFilter, setReversalFilter] = useState<"PENDING" | "APPROVED" | "REJECTED">("PENDING");
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Modals
  const [cancelTarget, setCancelTarget] = useState<MenuOrder | null>(null);
  const [categoryModal, setCategoryModal] = useState<{ open: boolean; item: MenuCategory | null }>({
    open: false,
    item: null,
  });
  const [itemModal, setItemModal] = useState<{ open: boolean; item: MenuItem | null }>({
    open: false,
    item: null,
  });
  const [promoModal, setPromoModal] = useState<{ open: boolean; item: PosPromotion | null }>({
    open: false,
    item: null,
  });
  const [reversalRequestOrder, setReversalRequestOrder] = useState<MenuOrder | null>(null);
  const [reversalDecideItem, setReversalDecideItem] = useState<PosReversal | null>(null);
  const [voucherModalOpen, setVoucherModalOpen] = useState(false);
  const [printTicket, setPrintTicket] = useState<ThermalTicketData | null>(null);
  const [activeVietQr, setActiveVietQr] = useState<PaymentIntentDTO | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const canViewPos = can("pos_view_orders");
  const canManageMenu = can("manage_menu");
  const canOperate = can("operate");
  const canCollectPayment = can("pos_collect_payment");
  const canSeePosRevenue = canCollectPayment || can("view_revenue");
  const canRequestReversal = can("pos_request_reversal");
  const canApproveReversal = can("pos_approve_reversal");

  const menuQuery = useQuery({
    queryKey: ["pos", "menu"],
    queryFn: () => api.pos.menu(),
    enabled: canViewPos,
  });

  const ordersQuery = useQuery({
    queryKey: ["pos", "orders"],
    queryFn: () => api.pos.orders("ALL"),
    enabled: canViewPos,
    refetchInterval: 30_000,
  });

  const promotionsQuery = useQuery({
    queryKey: ["pos", "promotions"],
    queryFn: () => api.pos.promotions(),
    enabled: canManageMenu && tab === "promotions",
  });

  const reversalsQuery = useQuery({
    queryKey: ["pos", "reversals", reversalFilter],
    queryFn: () => api.pos.reversals(reversalFilter),
    enabled: canRequestReversal && tab === "history",
  });

  const statusMutation = useMutation({
    mutationFn: ({ orderId, status }: { orderId: number; status: "PREPARING" | "SERVED" }) =>
      api.pos.updateOrderStatus(orderId, { status }),
    onSuccess: (updated) => {
      toast.success(
        updated.status === "PREPARING"
          ? `Bếp đã nhận làm ${updated.code} (${updated.machine_code})`
          : `Đã giao ${updated.code} tới ${updated.machine_code}`,
      );
      void qc.invalidateQueries({ queryKey: ["pos"] });
      void qc.invalidateQueries({ queryKey: ["machines"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể chuyển trạng thái đơn");
    },
  });

  const payMutation = useMutation({
    mutationFn: ({ orderId, method }: { orderId: number; method: "CASH" | "TRANSFER" }) =>
      api.pos.payOrder(orderId, method),
    onSuccess: (updated) => {
      toast.success(`Đã thu ${formatVnd(updated.net_amount)} cho đơn ${updated.code}`);
      void qc.invalidateQueries({ queryKey: ["pos"] });
      void qc.invalidateQueries({ queryKey: ["machines"] });
      void qc.invalidateQueries({ queryKey: ["revenue"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể thu tiền đơn POS");
    },
  });

  const posVietQrMutation = useMutation({
    mutationFn: (orderId: number) =>
      api.payments.createIntent({ purpose: "POS_ORDER", pos_order_id: orderId }),
    onSuccess: (intent) => {
      setActiveVietQr(intent);
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể tạo mã VietQR đơn POS");
    },
  });

  const toggleAvailMutation = useMutation({
    mutationFn: ({ itemId, available }: { itemId: number; available: boolean }) =>
      api.pos.setItemAvailable(itemId, available),
    onMutate: async ({ itemId, available }) => {
      await qc.cancelQueries({ queryKey: ["pos", "menu"] });
      const prev = qc.getQueryData<Awaited<ReturnType<typeof api.pos.menu>>>(["pos", "menu"]);
      if (prev) {
        qc.setQueryData(["pos", "menu"], {
          ...prev,
          items: prev.items.map((it) => (it.id === itemId ? { ...it, is_available: available } : it)),
        });
      }
      return { prev };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(["pos", "menu"], ctx.prev);
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể cập nhật trạng thái món");
    },
    onSuccess: (updated) => {
      toast.success(updated.is_available ? `${updated.name}: Đã mở bán lại` : `${updated.name}: Đã báo hết món`);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["pos", "menu"] });
    },
  });

  const allOrders = ordersQuery.data ?? [];
  const ordersById = useMemo(() => new Map(allOrders.map((o) => [o.id, o])), [allOrders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allOrders;
    return allOrders.filter(
      (o) =>
        o.code.toLowerCase().includes(q) ||
        o.machine_code.toLowerCase().includes(q) ||
        o.customer_name.toLowerCase().includes(q) ||
        o.lines.some((ln) => ln.item_name.toLowerCase().includes(q)),
    );
  }, [allOrders, search]);

  const newOrders = filteredOrders.filter((o) => o.status === "NEW");
  const preparingOrders = filteredOrders.filter((o) => o.status === "PREPARING");
  const servedOrders = filteredOrders.filter((o) => o.status === "SERVED");
  const closedOrders = filteredOrders.filter(
    (o) => o.status === "PAID" || o.status === "CANCELLED" || o.status === "REFUNDED",
  );
  const paidTodayRevenue = allOrders
    .filter((o) => o.status === "PAID")
    .reduce((acc, o) => acc + o.net_amount, 0);

  const caps = menuQuery.data;
  const categories = caps?.categories ?? [];
  const items = caps?.items ?? [];
  const soldOutCount = useMemo(() => items.filter((it) => !it.is_available).length, [items]);

  const visibleCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories
      .filter((c) => menuFilter === "ALL" || menuFilter === "UNAVAILABLE" || c.page === menuFilter)
      .map((cat) => ({
        category: cat,
        items: items.filter(
          (it) =>
            it.category_id === cat.id &&
            (menuFilter !== "UNAVAILABLE" || !it.is_available) &&
            (!q || it.name.toLowerCase().includes(q) || cat.name.toLowerCase().includes(q)),
        ),
      }))
      .filter((g) => (!q && menuFilter !== "UNAVAILABLE") || g.items.length > 0);
  }, [categories, items, menuFilter, search]);

  if (!canViewPos) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-10 text-center">
        <ChefHat className="mx-auto h-10 w-10 text-fg-subtle" />
        <h2 className="mt-3 text-lg font-bold text-fg">Vai trò hiện tại không có quyền xem Bếp KDS</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Vui lòng đăng nhập bằng tài khoản Quản lý (`quanly01`), Nhân viên (`nhanvien01`) hoặc Bếp (`bep01`).
        </p>
      </div>
    );
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
    if (!next) playKitchenBell(true);
  }

  function renderOrderCard(order: MenuOrder) {
    const elapsedSec = Math.max(0, Math.floor((nowMs - new Date(order.created_at).getTime()) / 1000));
    const holdLeftMin = order.reservation_expires_at
      ? Math.max(0, Math.ceil((new Date(order.reservation_expires_at).getTime() - nowMs) / 60_000))
      : null;
    const isUrgent = order.status === "NEW" && elapsedSec >= 300;

    return (
      <motion.div
        key={order.id}
        layout
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        transition={{ duration: 0.2 }}
        className={cn(
          "rounded-2xl border bg-surface p-4 shadow-sm transition",
          order.status === "NEW" && "border-cyan-500/40 shadow-[0_0_24px_-14px_rgba(34,211,238,0.65)]",
          order.status === "PREPARING" && "border-amber-500/40",
          order.status === "SERVED" && "border-emerald-500/40",
          isUrgent && "ring-1 ring-rose-500/50",
        )}
      >
        {/* Top bar */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded-lg bg-cyan-500/15 px-2 py-0.5 font-mono text-sm font-bold text-cyan-700 dark:text-cyan-300">
                {order.machine_code}
              </span>
              <span className="font-mono text-xs font-semibold text-fg-muted">{order.code}</span>
            </div>
            <div className="mt-1 text-sm font-semibold text-fg">{order.customer_name}</div>
          </div>
          <div className="text-right">
            <div
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-xs font-semibold tabular-nums",
                isUrgent
                  ? "bg-rose-500/15 text-rose-600 dark:text-rose-300"
                  : "bg-surface-elevated text-fg-muted",
              )}
            >
              <Clock className="h-3 w-3" />
              {formatDuration(elapsedSec)}
            </div>
            {order.status === "NEW" && holdLeftMin !== null && (
              <div className="mt-1 font-mono text-xs text-amber-600 dark:text-amber-300">
                Giữ nguyên liệu: {holdLeftMin}p
              </div>
            )}
          </div>
        </div>

        {/* Lines */}
        <div className="mt-3 space-y-1.5 border-y border-border py-2.5">
          {order.lines.map((line) => (
            <div key={line.item_id} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-fg">
                <strong className="mr-1.5 inline-block min-w-[24px] rounded bg-surface-elevated px-1.5 py-0.5 text-center font-mono text-xs font-bold text-cyan-600 dark:text-cyan-300">
                  x{line.quantity}
                </strong>
                {line.item_name}
              </span>
              <span className="shrink-0 font-mono text-xs text-fg-muted tabular-nums">
                {formatVnd(line.amount)}
              </span>
            </div>
          ))}
        </div>

        {/* Note & Pricing */}
        {order.note && (
          <div className="mt-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <strong>Ghi chú:</strong> {order.note}
          </div>
        )}

        <div className="mt-3 flex items-center justify-between text-xs">
          <div className="text-fg-muted">
            {order.discount_amount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 font-mono text-xs text-emerald-700 dark:text-emerald-300">
                <Sparkles className="h-3 w-3" />-{formatVnd(order.discount_amount)}
                {order.promotion_code ? ` (${order.promotion_code})` : ""}
              </span>
            ) : (
              <span>{formatDateTime(order.created_at)}</span>
            )}
          </div>
          <div className="font-mono text-base font-bold text-fg tabular-nums">
            {formatVnd(order.net_amount)}
          </div>
        </div>

        {/* Action Footer */}
        <div className="mt-3.5 flex flex-wrap gap-2">
          {order.status === "NEW" && (
            <>
              {caps?.can_prepare && (
                <Button
                  size="sm"
                  variant="primary"
                  className="flex-1"
                  disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate({ orderId: order.id, status: "PREPARING" })}
                >
                  <Flame className="h-3.5 w-3.5" />
                  Nhận làm
                </Button>
              )}
              {caps?.can_serve && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate({ orderId: order.id, status: "SERVED" })}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                  Giao ngay
                </Button>
              )}
              {caps?.can_cancel && (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => setCancelTarget(order)}
                  title="Hủy đơn"
                >
                  <XCircle className="h-3.5 w-3.5" />
                </Button>
              )}
            </>
          )}

          {order.status === "PREPARING" && (
            <>
              {caps?.can_serve && (
                <Button
                  size="sm"
                  variant="primary"
                  className="flex-1"
                  disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate({ orderId: order.id, status: "SERVED" })}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Đã giao tới {order.machine_code}
                </Button>
              )}
              {caps?.can_cancel && (
                <Button size="sm" variant="danger" onClick={() => setCancelTarget(order)}>
                  Hủy
                </Button>
              )}
            </>
          )}

          {order.status === "SERVED" && (
            <>
              {caps?.can_collect_payment && (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    className="flex-1"
                    disabled={payMutation.isPending}
                    onClick={() => payMutation.mutate({ orderId: order.id, method: "CASH" })}
                  >
                    <Banknote className="h-3.5 w-3.5" />
                    Thu tiền mặt
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="flex-1"
                    disabled={payMutation.isPending || posVietQrMutation.isPending}
                    onClick={() => posVietQrMutation.mutate(order.id)}
                  >
                    <QrCode className="h-3.5 w-3.5 text-cyan-500" />
                    VietQR / CK
                  </Button>
                </>
              )}
              {canRequestReversal && (
                <Button
                  size="sm"
                  variant="ghost"
                  title="Đề xuất hủy / hoàn"
                  onClick={() => setReversalRequestOrder(order)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
              )}
            </>
          )}

          <Button
            size="sm"
            variant="ghost"
            title={canSeePosRevenue ? "In phiếu POS 80mm" : "In phiếu bếp 80mm"}
            onClick={() =>
              setPrintTicket(
                buildPosThermalTicket(order, {
                  storeName: actor?.store_name ?? "CyberHub Gaming Center",
                  kitchenOnly: !canSeePosRevenue,
                }),
              )
            }
          >
            <Printer className="h-3.5 w-3.5 text-cyan-500" />
            In 80mm
          </Button>
        </div>
      </motion.div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-cyan-600 dark:text-cyan-400">
            <ChefHat className="h-4 w-4" />
            <span>{actor?.store_name} • Kitchen Display System (Realtime SSE)</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">POS F&amp;B &amp; Bếp KDS</h1>
          <p className="mt-1 text-sm text-fg-muted">
            {canCollectPayment || canManageMenu
              ? "Nhận đơn đồ ăn từ Cổng Hội viên theo thời gian thực, điều phối chế biến, thu tiền và quản trị thực đơn."
              : "Nhận đơn đồ ăn từ Cổng Hội viên theo thời gian thực, xác nhận chế biến, giao món tới máy và báo hết món."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={toggleMute} title="Bật/tắt chuông đơn mới">
            {muted ? <VolumeX className="h-4 w-4 text-rose-500" /> : <Volume2 className="h-4 w-4 text-emerald-500" />}
            {muted ? "Đã tắt chuông" : "Chuông bếp: Bật"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => playKitchenBell(true)}
            title="Thử âm thanh chuông bếp"
          >
            <Bell className="h-4 w-4" />
          </Button>
          {canOperate && (
            <Button variant="secondary" size="sm" onClick={() => setVoucherModalOpen(true)}>
              <Ticket className="h-4 w-4 text-fuchsia-400" />
              Áp Voucher quầy
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void ordersQuery.refetch();
              void menuQuery.refetch();
            }}
          >
            <RefreshCw className={cn("h-4 w-4", ordersQuery.isFetching && "animate-spin")} />
            Làm mới
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          {
            label: "Đơn mới (NEW)",
            value: String(newOrders.length),
            sub: "Đang chờ bếp xác nhận",
            accent: "text-cyan-600 dark:text-cyan-300",
          },
          {
            label: "Đang chế biến",
            value: String(preparingOrders.length),
            sub: "Bếp đang pha chế / nấu",
            accent: "text-amber-600 dark:text-amber-300",
          },
          {
            label: canCollectPayment ? "Đã giao · Chờ thu" : "Đã giao tới máy",
            value: String(servedOrders.length),
            sub: canCollectPayment ? "Khóa checkout đến khi thu đủ" : "Đã phục vụ khách · quầy thu tiền",
            accent: "text-emerald-600 dark:text-emerald-300",
          },
          canSeePosRevenue
            ? {
                label: "Doanh thu POS đã thu",
                value: formatVnd(paidTodayRevenue),
                sub: `${allOrders.filter((o) => o.status === "PAID").length} đơn đã quyết toán`,
                accent: "text-indigo-600 dark:text-indigo-300",
              }
            : {
                label: "Đơn đã hoàn tất",
                value: String(allOrders.filter((o) => o.status === "PAID").length),
                sub: "Đơn bếp đã phục vụ xong",
                accent: "text-indigo-600 dark:text-indigo-300",
              },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
            <div className="text-xs font-medium text-fg-muted">{kpi.label}</div>
            <div className={cn("mt-2 font-mono text-2xl font-bold tabular-nums", kpi.accent)}>
              {kpi.value}
            </div>
            <div className="mt-1 text-xs text-fg-subtle">{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Tab & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 rounded-2xl border border-border bg-surface p-1.5">
          {[
            { id: "kds" as const, label: "Bếp KDS Kanban", icon: ChefHat, count: newOrders.length + preparingOrders.length + servedOrders.length },
            { id: "floor3d" as const, label: "Sơ đồ Bếp 3D", icon: Box },
            { id: "menu" as const, label: "Thực đơn & Hết món", icon: UtensilsCrossed, count: items.length },
            ...(canManageMenu ? [{ id: "promotions" as const, label: "Ưu đãi POS", icon: Percent }] : []),
            { id: "history" as const, label: canRequestReversal ? "Lịch sử & Hủy/Hoàn" : "Lịch sử đơn bếp", icon: History },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition cursor-pointer",
                  tab === t.id
                    ? "bg-cyan-500/14 text-cyan-700 dark:text-cyan-300 shadow-[inset_0_0_0_1px_rgba(34,211,238,0.28)]"
                    : "text-fg-muted hover:bg-surface-elevated hover:text-fg",
                )}
              >
                <Icon className="h-4 w-4" />
                {t.label}
                {"count" in t && typeof t.count === "number" && (
                  <span className="rounded-full bg-surface-elevated px-2 py-0.5 font-mono text-xs tabular-nums">
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm máy (PC05), mã đơn, tên món..."
            className="h-10 w-full rounded-xl border border-border bg-surface pl-9 pr-3 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
          />
        </div>
      </div>

      {/* TAB 1B: 3D KITCHEN & DELIVERY MAP */}
      {tab === "floor3d" && <CyberHubFloor3DPanel compact />}

      {/* TAB 1: KDS KANBAN */}
      {tab === "kds" && (
        ordersQuery.isLoading ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <Skeleton className="h-72 rounded-2xl" />
            <Skeleton className="h-72 rounded-2xl" />
            <Skeleton className="h-72 rounded-2xl" />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {[
              {
                key: "NEW",
                title: "Đơn mới (NEW)",
                badge: "border-cyan-500/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
                empty: "Chưa có đơn mới — khi hội viên đặt món ở /customer, thẻ đơn sẽ nhảy lên đây ngay lập tức.",
                list: newOrders,
              },
              {
                key: "PREPARING",
                title: "Đang pha chế / nấu",
                badge: "border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300",
                empty: "Bếp đang trống, sẵn sàng nhận đơn tiếp theo.",
                list: preparingOrders,
              },
              {
                key: "SERVED",
                title: "Đã giao · Chờ thu tiền",
                badge: "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
                empty: "Không có đơn nào đang chờ thu tiền tại quầy.",
                list: servedOrders,
              },
            ].map((col) => (
              <div
                key={col.key}
                className="flex min-h-[420px] flex-col rounded-2xl border border-border bg-surface-elevated/45 p-4"
              >
                <div className="mb-4 flex items-center justify-between">
                  <span className={cn("rounded-lg border px-3 py-1 text-xs font-bold", col.badge)}>
                    {col.title}
                  </span>
                  <span className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-xs font-bold text-fg tabular-nums ring-1 ring-border">
                    {col.list.length}
                  </span>
                </div>

                {col.list.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-border-strong p-6 text-center text-xs leading-relaxed text-fg-muted">
                    {col.empty}
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    <AnimatePresence mode="popLayout">{col.list.map(renderOrderCard)}</AnimatePresence>
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      )}

      {/* TAB 2: MENU CATALOG & AVAILABILITY */}
      {tab === "menu" && (
        <div className="space-y-5">
          {caps?.can_set_availability && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.06] px-4 py-3 text-xs text-fg-muted">
              <div className="flex items-center gap-2">
                <ChefHat className="h-4 w-4 shrink-0 text-cyan-500" />
                <span>
                  Bếp &amp; Quầy nhấn trực tiếp nút{" "}
                  <strong className="text-fg">Còn món / Tạm hết</strong> trên từng món khi hết nguyên liệu —
                  thực đơn trên Cổng Khách hàng sẽ khóa gọi món tức thì.
                </span>
              </div>
              <span className="font-mono text-xs font-semibold text-fg">
                {items.length - soldOutCount} đang phục vụ ·{" "}
                <span className={soldOutCount > 0 ? "text-rose-500 dark:text-rose-400" : "text-emerald-500"}>
                  {soldOutCount} tạm hết
                </span>
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "ALL", label: "Tất cả món" },
                  { id: "FOOD", label: "Đồ ăn (FOOD)" },
                  { id: "DRINK", label: "Đồ uống (DRINK)" },
                  { id: "UNAVAILABLE", label: `Đang tạm hết (${soldOutCount})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMenuFilter(f.id)}
                  className={cn(
                    "rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer",
                    menuFilter === f.id
                      ? f.id === "UNAVAILABLE"
                        ? "border-rose-500/45 bg-rose-500/12 text-rose-600 dark:text-rose-300"
                        : "border-cyan-500/45 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300"
                      : "border-border bg-surface text-fg-muted hover:text-fg",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {canManageMenu && (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setCategoryModal({ open: true, item: null })}
                >
                  <Plus className="h-4 w-4" />
                  Nhóm món
                </Button>
                <Button size="sm" variant="primary" onClick={() => setItemModal({ open: true, item: null })}>
                  <Plus className="h-4 w-4" />
                  Thêm món mới
                </Button>
              </div>
            )}
          </div>

          {menuQuery.isLoading ? (
            <Skeleton className="h-72 rounded-2xl" />
          ) : visibleCategories.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border-strong bg-surface p-10 text-center text-sm text-fg-muted">
              {menuFilter === "UNAVAILABLE"
                ? "Hiện không có món nào đang tạm hết — toàn bộ thực đơn đang sẵn sàng phục vụ."
                : "Không tìm thấy món nào phù hợp với từ khóa lọc."}
            </div>
          ) : (
            <div className="space-y-6">
              {visibleCategories.map(({ category, items: catItems }) => (
                <div key={category.id} className="rounded-2xl border border-border bg-surface p-5">
                  <div className="mb-4 flex items-center justify-between gap-3 border-b border-border pb-3">
                    <div className="flex items-center gap-2.5">
                      {category.page === "FOOD" ? (
                        <UtensilsCrossed className="h-4 w-4 text-amber-500" />
                      ) : (
                        <Coffee className="h-4 w-4 text-cyan-500" />
                      )}
                      <h3 className="text-base font-bold text-fg">{category.name}</h3>
                      <span className="rounded-full bg-surface-elevated px-2 py-0.5 font-mono text-xs text-fg-muted">
                        {catItems.length} món
                      </span>
                      {!category.is_active && (
                        <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-xs font-semibold text-rose-500">
                          Đang ẩn
                        </span>
                      )}
                    </div>
                    {canManageMenu && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setCategoryModal({ open: true, item: category })}
                      >
                        <Settings2 className="h-3.5 w-3.5" />
                        Sửa nhóm
                      </Button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {catItems.map((it) => (
                      <div
                        key={it.id}
                        className={cn(
                          "flex items-center justify-between gap-3 rounded-xl border p-3.5 transition",
                          it.is_available
                            ? "border-border bg-surface-elevated/45"
                            : "border-rose-500/25 bg-rose-500/[0.04] opacity-80",
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {it.image_version ? (
                            <img
                              src={api.pos.itemImageUrl(it.id, it.image_version)}
                              alt={it.name}
                              className="h-12 w-12 shrink-0 rounded-lg object-cover ring-1 ring-border"
                            />
                          ) : (
                            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-surface text-fg-subtle ring-1 ring-border">
                              {category.page === "FOOD" ? (
                                <UtensilsCrossed className="h-5 w-5 text-amber-500/70" />
                              ) : (
                                <Coffee className="h-5 w-5 text-cyan-500/70" />
                              )}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={cn(
                                  "truncate text-sm font-semibold text-fg",
                                  !it.is_available && "line-through text-fg-muted",
                                )}
                              >
                                {it.name}
                              </span>
                              {!it.is_visible && (
                                <span className="rounded bg-slate-500/20 px-1.5 py-0.5 text-xs text-fg-muted">
                                  Ẩn
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300 tabular-nums">
                              {formatVnd(it.price)}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {caps?.can_set_availability && (
                            <button
                              type="button"
                              disabled={
                                toggleAvailMutation.isPending &&
                                toggleAvailMutation.variables?.itemId === it.id
                              }
                              onClick={() =>
                                toggleAvailMutation.mutate({ itemId: it.id, available: !it.is_available })
                              }
                              title={
                                it.is_available
                                  ? "Nhấn để báo tạm hết món (hết nguyên liệu)"
                                  : "Nhấn để mở bán lại món này"
                              }
                              className={cn(
                                "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50",
                                it.is_available
                                  ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                                  : "border-rose-500/40 bg-rose-500/15 text-rose-600 dark:text-rose-300 hover:bg-rose-500/25",
                              )}
                            >
                              <span
                                className={cn(
                                  "h-1.5 w-1.5 rounded-full",
                                  it.is_available ? "bg-emerald-400" : "bg-rose-400",
                                )}
                              />
                              {it.is_available ? "Còn món" : "Tạm hết"}
                            </button>
                          )}
                          {canManageMenu && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setItemModal({ open: true, item: it })}
                              title="Chỉnh sửa món"
                            >
                              <Settings2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: POS PROMOTIONS */}
      {tab === "promotions" && canManageMenu && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-fg-muted">
              Các ưu đãi POS tự động so sánh và áp mức giảm tốt nhất khi khách gửi đơn gọi món.
            </p>
            <Button size="sm" variant="primary" onClick={() => setPromoModal({ open: true, item: null })}>
              <Plus className="h-4 w-4" />
              Tạo ưu đãi POS
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {(promotionsQuery.data ?? []).map((p) => {
              const targetItem = items.find((i) => i.id === p.item_id);
              return (
                <div key={p.id} className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">
                        {p.code}
                      </span>
                      <div className="mt-1 text-sm font-semibold text-fg">
                        {PROMO_KIND_LABEL[p.kind] ?? p.kind}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                        p.is_active
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-slate-500/15 text-fg-muted",
                      )}
                    >
                      {p.is_active ? "Đang bật" : "Tạm tắt"}
                    </span>
                  </div>
                  <div className="mt-3 space-y-1 text-xs text-fg-muted">
                    <div>
                      Giá trị:{" "}
                      <strong className="font-mono text-fg">
                        {p.kind === "TIER_PERCENT"
                          ? `Giảm ${p.value}% (từ hạng ${p.minimum_tier})`
                          : p.kind === "BOGO"
                            ? `Mua 3 tính tiền 2 (${targetItem?.name ?? `#${p.item_id}`})`
                            : `Giảm ${formatVnd(p.value)} (${targetItem?.name ?? `#${p.item_id}`})`}
                      </strong>
                    </div>
                    <div>
                      Hiệu lực: <span className="font-mono">{formatDateTime(p.starts_at)}</span> →{" "}
                      <span className="font-mono">{formatDateTime(p.ends_at)}</span>
                    </div>
                  </div>
                  <div className="mt-4 flex justify-end">
                    <Button size="sm" variant="secondary" onClick={() => setPromoModal({ open: true, item: p })}>
                      Chỉnh sửa
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: HISTORY & MAKER-CHECKER REVERSALS */}
      {tab === "history" && (
        <div className="space-y-6">
          {canRequestReversal && (
            <div className="rounded-2xl border border-border bg-surface p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-fg">Yêu cầu Hủy / Hoàn đơn POS (Maker-Checker)</h3>
                  <p className="text-xs text-fg-muted">
                    Người đề xuất không thể tự phê duyệt; duyệt đơn đã thu tiền sẽ ghi bút toán hoàn trả vào ca thu ngân.
                  </p>
                </div>
                <div className="flex gap-1.5">
                  {(["PENDING", "APPROVED", "REJECTED"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setReversalFilter(st)}
                      className={cn(
                        "rounded-lg border px-3 py-1 text-xs font-semibold cursor-pointer",
                        reversalFilter === st
                          ? "border-cyan-500/45 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300"
                          : "border-border bg-surface-elevated text-fg-muted",
                      )}
                    >
                      {st === "PENDING" ? "Chờ duyệt" : st === "APPROVED" ? "Đã duyệt" : "Đã từ chối"}
                    </button>
                  ))}
                </div>
              </div>

              {(reversalsQuery.data?.length ?? 0) === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-fg-muted">
                  Không có yêu cầu hủy/hoàn ở trạng thái này.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {reversalsQuery.data!.map((r) => {
                    const ord = ordersById.get(r.order_id);
                    const isSelf = r.requested_by === actor?.employee_id;
                    return (
                      <div
                        key={r.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated/50 p-3.5 text-sm"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-fg">
                              {ord?.code ?? `Đơn #${r.order_id}`}
                            </span>
                            <span className="rounded bg-surface px-2 py-0.5 font-mono text-xs text-fg-muted">
                              {r.disposition}
                            </span>
                            {r.refund_amount > 0 && (
                              <span className="font-mono text-xs font-bold text-rose-500">
                                Hoàn {formatVnd(r.refund_amount)}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-xs text-fg-muted">{r.reason}</div>
                        </div>
                        {r.status === "PENDING" && canApproveReversal && (
                          <Button
                            size="sm"
                            variant={isSelf ? "secondary" : "primary"}
                            disabled={isSelf}
                            title={isSelf ? "Maker không được tự duyệt (SoD)" : "Xem và phê duyệt"}
                            onClick={() => setReversalDecideItem(r)}
                          >
                            {isSelf ? "Chờ Quản lý khác" : "Xử lý duyệt"}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="rounded-2xl border border-border bg-surface p-5">
            <h3 className="mb-4 text-base font-bold text-fg">Lịch sử đơn POS đã kết thúc</h3>
            {closedOrders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-fg-muted">
                Chưa có đơn hàng đã thanh toán / hủy.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase text-fg-subtle">
                    <tr>
                      <th className="py-2.5 pr-4">Mã đơn</th>
                      <th className="py-2.5 pr-4">Máy / Khách</th>
                      <th className="py-2.5 pr-4">Món</th>
                      {canSeePosRevenue && <th className="py-2.5 pr-4 text-right">Thành tiền</th>}
                      <th className="py-2.5 pr-4">Trạng thái</th>
                      <th className="py-2.5 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {closedOrders.map((o) => {
                      const badge = ORDER_STATUS_BADGE[o.status] ?? { label: o.status, cls: "" };
                      return (
                        <tr key={o.id} className="hover:bg-surface-elevated/40">
                          <td className="py-3 pr-4 font-mono text-xs font-bold text-fg">{o.code}</td>
                          <td className="py-3 pr-4">
                            <span className="font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-300">
                              {o.machine_code}
                            </span>{" "}
                            <span className="text-fg">{o.customer_name}</span>
                          </td>
                          <td className="py-3 pr-4 text-xs text-fg-muted">
                            {o.lines.map((l) => `${l.item_name} x${l.quantity}`).join(", ")}
                          </td>
                          {canSeePosRevenue && (
                            <td className="py-3 pr-4 text-right font-mono font-bold text-fg tabular-nums">
                              {formatVnd(o.net_amount)}
                            </td>
                          )}
                          <td className="py-3 pr-4">
                            <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-semibold", badge.cls)}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                title={canSeePosRevenue ? "In phiếu POS 80mm" : "In phiếu bếp 80mm"}
                                onClick={() =>
                                  setPrintTicket(
                                    buildPosThermalTicket(o, {
                                      storeName: actor?.store_name ?? "CyberHub Gaming Center",
                                      kitchenOnly: !canSeePosRevenue,
                                    }),
                                  )
                                }
                              >
                                <Printer className="h-3.5 w-3.5 text-cyan-500" />
                                In 80mm
                              </Button>
                              {canRequestReversal && o.status === "PAID" && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setReversalRequestOrder(o)}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Đề xuất hoàn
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
        </div>
      )}

      {/* Modals */}
      <CancelOrderModal order={cancelTarget} onClose={() => setCancelTarget(null)} />
      <MenuCategoryModal
        open={categoryModal.open}
        category={categoryModal.item}
        onClose={() => setCategoryModal({ open: false, item: null })}
      />
      <MenuItemModal
        open={itemModal.open}
        item={itemModal.item}
        categories={categories}
        onClose={() => setItemModal({ open: false, item: null })}
      />
      <PosPromotionModal
        open={promoModal.open}
        promotion={promoModal.item}
        items={items}
        categories={categories}
        onClose={() => setPromoModal({ open: false, item: null })}
      />
      <RequestPosReversalModal
        order={reversalRequestOrder}
        onClose={() => setReversalRequestOrder(null)}
      />
      <DecidePosReversalModal
        reversal={reversalDecideItem}
        order={reversalDecideItem ? ordersById.get(reversalDecideItem.order_id) : undefined}
        onClose={() => setReversalDecideItem(null)}
      />
      <CounterVoucherModal open={voucherModalOpen} onClose={() => setVoucherModalOpen(false)} />
      <ThermalReceiptModal ticket={printTicket} onClose={() => setPrintTicket(null)} />
      <VietQrPaymentModal
        intent={activeVietQr}
        allowManualConfirm
        onClose={() => setActiveVietQr(null)}
      />
    </div>
  );
}
