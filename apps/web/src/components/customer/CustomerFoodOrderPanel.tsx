import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  ChefHat,
  Coffee,
  Minus,
  Monitor,
  Plus,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { MenuItem, MenuOrder, PortalMenu } from "@cyberhub/api-contract";
import { Button } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { cn, formatDateTime, formatVnd } from "@/lib/utils";

const ORDER_STEPS = [
  { key: "NEW", label: "Đã đặt" },
  { key: "PREPARING", label: "Bếp đang làm" },
  { key: "SERVED", label: "Đã giao" },
  { key: "PAID", label: "Đã thu" },
] as const;

function stepIndex(status: string): number {
  const idx = ORDER_STEPS.findIndex((s) => s.key === status);
  return idx;
}

export function CustomerFoodOrderPanel({
  menu,
  selectedStoreId,
  onSelectStore,
  previewMode,
}: {
  menu: PortalMenu;
  selectedStoreId: number | undefined;
  onSelectStore: (id: number) => void;
  previewMode?: boolean;
}) {
  const qc = useQueryClient();
  const [activePage, setActivePage] = useState<"FOOD" | "DRINK">("FOOD");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<number, number>>({});
  const [note, setNote] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);

  const itemLookup = useMemo(() => {
    const map = new Map<number, MenuItem>();
    for (const p of menu.pages) {
      for (const grp of p.categories) {
        for (const it of grp.items) {
          map.set(it.id, it);
        }
      }
    }
    return map;
  }, [menu]);

  const cartEntries = useMemo(
    () =>
      Object.entries(cart)
        .filter(([, qty]) => qty > 0)
        .map(([id, qty]) => ({ item: itemLookup.get(Number(id)), qty }))
        .filter((e): e is { item: MenuItem; qty: number } => Boolean(e.item)),
    [cart, itemLookup],
  );

  const cartCount = cartEntries.reduce((sum, e) => sum + e.qty, 0);
  const cartSubtotal = cartEntries.reduce((sum, e) => sum + e.item.price * e.qty, 0);

  function setQty(itemId: number, delta: number) {
    setCart((prev) => {
      const next = Math.min(20, Math.max(0, (prev[itemId] ?? 0) + delta));
      if (next === 0) {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      }
      return { ...prev, [itemId]: next };
    });
  }

  const placeOrderMutation = useMutation({
    mutationFn: () =>
      api.portal.placeOrder({
        lines: cartEntries.map((e) => ({ item_id: e.item.id, quantity: e.qty })),
        note: note.trim(),
      }),
    onSuccess: (created) => {
      toast.success(`Đã gửi đơn ${created.code} tới bếp (${created.machine_code})!`, {
        description:
          created.discount_amount > 0
            ? `Tự động giảm ${formatVnd(created.discount_amount)} • Còn ${formatVnd(created.net_amount)}`
            : `Tổng thanh toán tại quầy: ${formatVnd(created.net_amount)}`,
      });
      setCart({});
      setNote("");
      setDrawerOpen(false);
      void qc.invalidateQueries({ queryKey: ["portal", "menu"] });
      void qc.invalidateQueries({ queryKey: ["portal", "notifications"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể gửi đơn gọi món");
    },
  });

  const currentPageData = menu.pages.find((p) => p.page === activePage);
  const q = search.trim().toLowerCase();

  return (
    <div className="space-y-6 pb-20">
      {/* Active Machine Session Banner */}
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4",
          menu.can_order
            ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"
            : "border-amber-400/30 bg-amber-500/10 text-amber-100",
        )}
      >
        <div className="flex items-center gap-3">
          <div
            className={cn(
              "flex h-10 w-10 items-center justify-center rounded-xl",
              menu.can_order ? "bg-emerald-400/20 text-emerald-300" : "bg-amber-400/20 text-amber-300",
            )}
          >
            <Monitor className="h-5 w-5" />
          </div>
          <div>
            {menu.can_order && menu.session ? (
              <>
                <div className="text-sm font-bold text-white">
                  Đang ngồi máy{" "}
                  <span className="rounded bg-emerald-400/20 px-2 py-0.5 font-mono text-emerald-300">
                    {menu.session.machine_code}
                  </span>{" "}
                  • {menu.store_name}
                </div>
                <div className="mt-0.5 text-xs text-emerald-200/80">
                  Món ăn sẽ được bắn thẳng lên màn Bếp KDS và giao tận chỗ — thanh toán khi nhận đồ.
                </div>
              </>
            ) : (
              <>
                <div className="text-sm font-bold text-white">Chế độ xem thực đơn ({menu.store_name})</div>
                <div className="mt-0.5 text-xs text-amber-200/80">
                  {previewMode
                    ? "Đăng nhập tài khoản đang có phiên chơi (VD: @hoangvanem đang ngồi PC05) để đặt món trực tiếp."
                    : "Bạn cần đang có phiên chơi mở tại cơ sở này để gửi đơn gọi món tận máy."}
                </div>
              </>
            )}
          </div>
        </div>

        {menu.stores.length > 1 && (
          <select
            value={selectedStoreId ?? menu.store_id}
            onChange={(e) => onSelectStore(Number(e.target.value))}
            className="h-9 rounded-xl border border-white/15 bg-slate-900/90 px-3 text-xs font-semibold text-white focus:border-cyan-400 focus:outline-none"
          >
            {menu.stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Live Order Tracker */}
      {menu.orders.length > 0 && (
        <div className="rounded-2xl border border-white/12 bg-slate-900/70 p-4 backdrop-blur-xl">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-display text-sm font-bold text-white">
              <ChefHat className="h-4 w-4 text-cyan-400" />
              Đơn gọi món gần đây (Cập nhật SSE trực tiếp)
            </h3>
            <span className="font-mono text-[11px] text-cyan-300">LIVE</span>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {menu.orders.map((order: MenuOrder) => {
              const idx = stepIndex(order.status);
              const cancelled = order.status === "CANCELLED" || order.status === "REFUNDED";
              return (
                <div
                  key={order.id}
                  className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-cyan-300">{order.code}</span>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-slate-200">
                        {order.machine_code}
                      </span>
                    </div>
                    <span className="font-mono font-bold text-white tabular-nums">
                      {formatVnd(order.net_amount)}
                    </span>
                  </div>
                  <div className="mt-1.5 text-slate-300">
                    {order.lines.map((l) => `${l.item_name} ×${l.quantity}`).join(" · ")}
                  </div>

                  {cancelled ? (
                    <div className="mt-2.5 rounded-lg bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300">
                      {order.status === "REFUNDED" ? "Đơn đã hoàn tiền" : "Đơn đã bị hủy"}
                      {order.cancel_reason ? ` — ${order.cancel_reason}` : ""}
                    </div>
                  ) : (
                    <div className="mt-3 grid grid-cols-4 gap-1.5">
                      {ORDER_STEPS.map((st, sIdx) => {
                        const done = idx >= sIdx;
                        return (
                          <div key={st.key} className="space-y-1">
                            <div
                              className={cn(
                                "h-1.5 rounded-full transition-all",
                                done
                                  ? "bg-gradient-to-r from-cyan-400 to-emerald-400"
                                  : "bg-white/12",
                              )}
                            />
                            <div
                              className={cn(
                                "text-center text-[10px] font-medium",
                                done ? "text-cyan-200" : "text-slate-500",
                              )}
                            >
                              {st.label}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="mt-2 text-[10px] text-slate-400">{formatDateTime(order.created_at)}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Flip Switch (Food / Drink) & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-2xl border border-white/12 bg-slate-900/80 p-1.5">
          {(
            [
              { id: "FOOD", label: "Đồ ăn & Combo", icon: UtensilsCrossed },
              { id: "DRINK", label: "Nước uống & Cà phê", icon: Coffee },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActivePage(t.id)}
                className={cn(
                  "flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition cursor-pointer",
                  activePage === t.id
                    ? "bg-gradient-to-r from-cyan-500 to-sky-600 text-white shadow-lg"
                    : "text-slate-300 hover:text-white",
                )}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm cơm chiên, mì xào, sting..."
            className="h-10 w-full rounded-xl border border-white/12 bg-slate-900/80 pl-10 pr-3 text-sm text-white placeholder:text-slate-400 focus:border-cyan-400 focus:outline-none"
          />
        </div>
      </div>

      {/* Menu Grid by Category */}
      <div className="space-y-6">
        {(currentPageData?.categories ?? []).map((group) => {
          const items = group.items.filter(
            (i) => !q || i.name.toLowerCase().includes(q) || group.category.name.toLowerCase().includes(q),
          );
          if (items.length === 0) return null;
          return (
            <div key={group.category.id} className="space-y-3">
              <div className="flex items-center gap-2">
                <h3 className="font-display text-lg font-bold text-white">{group.category.name}</h3>
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-mono text-xs text-slate-300">
                  {items.length}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((item) => {
                  const qty = cart[item.id] ?? 0;
                  const unavailable = !item.is_available;
                  return (
                    <motion.div
                      key={item.id}
                      whileHover={{ y: -2 }}
                      className={cn(
                        "flex flex-col justify-between rounded-2xl border p-4 backdrop-blur-xl transition",
                        qty > 0
                          ? "border-cyan-400/50 bg-cyan-500/[0.1] shadow-[0_0_24px_-12px_rgba(34,211,238,0.65)]"
                          : "border-white/10 bg-slate-900/70 hover:border-white/20",
                        unavailable && "opacity-55",
                      )}
                    >
                      <div className="flex items-start gap-3.5">
                        {item.image_version && !previewMode ? (
                          <img
                            src={api.portal.menuItemImageUrl(item.id, item.image_version)}
                            alt={item.name}
                            className="h-16 w-16 shrink-0 rounded-xl object-cover ring-1 ring-white/15"
                          />
                        ) : (
                          <div
                            className={cn(
                              "flex h-16 w-16 shrink-0 items-center justify-center rounded-xl ring-1 ring-white/10",
                              activePage === "FOOD"
                                ? "bg-gradient-to-br from-amber-500/20 to-orange-600/20 text-amber-300"
                                : "bg-gradient-to-br from-cyan-500/20 to-indigo-600/20 text-cyan-300",
                            )}
                          >
                            {activePage === "FOOD" ? (
                              <UtensilsCrossed className="h-7 w-7" />
                            ) : (
                              <Coffee className="h-7 w-7" />
                            )}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-white">{item.name}</div>
                          {item.description && (
                            <p className="mt-0.5 line-clamp-2 text-xs text-slate-400">{item.description}</p>
                          )}
                          <div className="mt-2 font-mono text-base font-extrabold text-cyan-300 tabular-nums">
                            {formatVnd(item.price)}
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 flex items-center justify-between">
                        {unavailable ? (
                          <span className="rounded-full bg-rose-500/20 px-2.5 py-1 text-xs font-semibold text-rose-300">
                            Tạm hết món
                          </span>
                        ) : qty === 0 ? (
                          <button
                            type="button"
                            disabled={!menu.can_order && !previewMode}
                            onClick={() => {
                              if (previewMode) {
                                toast.info("Chế độ xem trước — đăng nhập @hoangvanem để đặt món thật");
                                return;
                              }
                              setQty(item.id, 1);
                            }}
                            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-400/12 text-xs font-bold text-cyan-200 transition hover:bg-cyan-400/25 disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="h-4 w-4" />
                            Thêm vào giỏ
                          </button>
                        ) : (
                          <div className="flex w-full items-center justify-between rounded-xl border border-cyan-400/40 bg-slate-950/70 p-1">
                            <button
                              type="button"
                              onClick={() => setQty(item.id, -1)}
                              className="flex h-7 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 cursor-pointer"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="font-mono text-sm font-bold text-cyan-300 tabular-nums">
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => setQty(item.id, 1)}
                              className="flex h-7 w-8 items-center justify-center rounded-lg bg-cyan-500 text-slate-950 hover:brightness-110 cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Floating Cart Pill */}
      <AnimatePresence>
        {cartCount > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            className="fixed bottom-20 left-1/2 z-40 -translate-x-1/2 lg:bottom-7"
          >
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="flex items-center gap-4 rounded-2xl border border-cyan-300/45 bg-gradient-to-r from-cyan-500 via-sky-500 to-indigo-600 px-6 py-3.5 text-white shadow-[0_12px_40px_-8px_rgba(34,211,238,0.8)] transition hover:brightness-110 cursor-pointer"
            >
              <span className="flex items-center gap-2 text-sm font-bold">
                <ShoppingBag className="h-4.5 w-4.5" />
                Giỏ hàng ({cartCount} món)
              </span>
              <span className="h-4 w-px bg-white/30" />
              <span className="font-mono text-base font-extrabold tabular-nums">
                {formatVnd(cartSubtotal)}
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Slide-over Cart Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <div className="fixed inset-0 z-50 flex justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setDrawerOpen(false)}
              className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
            />
            <motion.aside
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", stiffness: 380, damping: 34 }}
              className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-white/15 bg-slate-950 p-6 text-white shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div>
                  <h3 className="font-display text-lg font-bold">Giỏ hàng của bạn</h3>
                  <p className="text-xs text-slate-400">
                    {menu.session ? `Giao tận máy ${menu.session.machine_code}` : menu.store_name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto py-4">
                {cartEntries.map(({ item, qty }) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-white">{item.name}</div>
                      <div className="mt-0.5 font-mono text-xs text-cyan-300 tabular-nums">
                        {formatVnd(item.price)} × {qty} = {formatVnd(item.price * qty)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setQty(item.id, -1)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-6 text-center font-mono text-xs font-bold">{qty}</span>
                      <button
                        type="button"
                        onClick={() => setQty(item.id, 1)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-500 text-slate-950 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setQty(item.id, -qty)}
                        className="ml-1 rounded-lg p-1.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}

                <div className="pt-2">
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Ghi chú cho bếp (tùy chọn)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={200}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Ví dụ: Ít cay, nhiều đá, bỏ hành..."
                    className="w-full rounded-xl border border-white/12 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-3 border-t border-white/10 pt-4">
                <div className="flex items-center justify-between text-xs text-emerald-300">
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    Khuyến mãi POS tự động áp khi xác nhận
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-300">Tạm tính</span>
                  <span className="font-mono text-2xl font-extrabold text-white tabular-nums">
                    {formatVnd(cartSubtotal)}
                  </span>
                </div>
                <Button
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={!menu.can_order || cartEntries.length === 0 || placeOrderMutation.isPending}
                  onClick={() => placeOrderMutation.mutate()}
                >
                  {placeOrderMutation.isPending ? (
                    "Đang gửi tới bếp..."
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      Gửi đơn đến bếp ngay
                    </>
                  )}
                </Button>
                <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
                  <CheckCircle2 className="h-3.5 w-3.5 text-cyan-400" />
                  Không trừ ví giờ chơi — thanh toán tại quầy khi nhận món.
                </div>
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
