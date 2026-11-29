import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  History,
  ImagePlus,
  Search,
  Ticket,
  UtensilsCrossed,
} from "lucide-react";
import { toast } from "sonner";
import type {
  MenuCategory,
  MenuItem,
  MenuOrder,
  PosPromotion,
  PosReversal,
  PosVoucherLookup,
} from "@cyberhub/api-contract";
import { Button, Modal } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { cn, formatDateTime, formatVnd } from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/* 1. Cancel POS Order Modal                                                  */
/* -------------------------------------------------------------------------- */
export function CancelOrderModal({
  order,
  onClose,
}: {
  order: MenuOrder | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const needsReason = order?.status === "PREPARING";

  useEffect(() => {
    setReason("");
  }, [order?.id]);

  const mutation = useMutation({
    mutationFn: () =>
      api.pos.updateOrderStatus(order!.id, {
        status: "CANCELLED",
        reason: reason.trim() || null,
      }),
    onSuccess: () => {
      toast.success(`Đã hủy đơn ${order?.code}`);
      void qc.invalidateQueries({ queryKey: ["pos"] });
      void qc.invalidateQueries({ queryKey: ["machines"] });
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể hủy đơn");
    },
  });

  return (
    <Modal
      open={Boolean(order)}
      onClose={onClose}
      title={`Hủy đơn ${order?.code ?? ""}`}
      subtitle={
        order ? `${order.machine_code} • ${order.customer_name} • ${formatVnd(order.net_amount)}` : undefined
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
        className="space-y-4"
      >
        <div>
          <label className="mb-1.5 block text-xs font-medium text-fg-muted">
            Lý do hủy đơn {needsReason ? "(bắt buộc khi bếp đang làm)" : "(tùy chọn)"}
          </label>
          <textarea
            rows={3}
            required={needsReason}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Ví dụ: Khách đổi món, hết nguyên liệu đột xuất..."
            className="w-full rounded-xl border border-border-strong bg-surface-elevated px-3.5 py-2.5 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button type="submit" variant="danger" disabled={mutation.isPending}>
            {mutation.isPending ? "Đang hủy..." : "Xác nhận hủy đơn"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Menu Category Modal (Create / Edit)                                     */
/* -------------------------------------------------------------------------- */
export function MenuCategoryModal({
  open,
  category,
  onClose,
}: {
  open: boolean;
  category: MenuCategory | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [page, setPage] = useState<"FOOD" | "DRINK">("FOOD");
  const [sortOrder, setSortOrder] = useState("10");
  const [isActive, setIsActive] = useState(true);

  useEffect(() => {
    if (category) {
      setName(category.name);
      setPage(category.page);
      setSortOrder(String(category.sort_order));
      setIsActive(category.is_active);
    } else {
      setName("");
      setPage("FOOD");
      setSortOrder("10");
      setIsActive(true);
    }
  }, [category, open]);

  const mutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        page,
        sort_order: Number(sortOrder) || 0,
        is_active: isActive,
      };
      return category
        ? api.pos.updateCategory(category.id, payload)
        : api.pos.createCategory(payload);
    },
    onSuccess: () => {
      toast.success(category ? "Đã cập nhật nhóm món" : "Đã tạo nhóm món mới");
      void qc.invalidateQueries({ queryKey: ["pos", "menu"] });
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu nhóm món");
    },
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={category ? `Sửa nhóm món: ${category.name}` : "Thêm nhóm món mới"}
      subtitle="Phân loại món ăn và đồ uống hiển thị trên Cổng Khách hàng."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
        className="space-y-4"
      >
        <div>
          <label className="mb-1.5 block text-xs font-medium text-fg-muted">Tên nhóm món</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ví dụ: Combo Khuya, Trà trái cây..."
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3.5 text-sm text-fg focus:border-cyan-500 focus:outline-none"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Trang thực đơn</label>
            <select
              value={page}
              onChange={(e) => setPage(e.target.value as "FOOD" | "DRINK")}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
            >
              <option value="FOOD">Đồ ăn (FOOD)</option>
              <option value="DRINK">Đồ uống (DRINK)</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Thứ tự sắp xếp</label>
            <input
              type="number"
              min={0}
              max={9999}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg focus:border-cyan-500 focus:outline-none"
            />
          </div>
        </div>
        <label className="flex items-center gap-2.5 text-sm text-fg cursor-pointer">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="h-4 w-4 accent-cyan-500"
          />
          Hiển thị nhóm món này trên thực đơn khách hàng
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Hủy
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? "Đang lưu..." : "Lưu nhóm món"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Menu Item Modal (Create / Edit + Image Upload + Audit History)          */
/* -------------------------------------------------------------------------- */
export function MenuItemModal({
  open,
  item,
  categories,
  onClose,
}: {
  open: boolean;
  item: MenuItem | null;
  categories: MenuCategory[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"edit" | "history">("edit");
  const [categoryId, setCategoryId] = useState<number>(categories[0]?.id ?? 1);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("25000");
  const [sortOrder, setSortOrder] = useState("10");
  const [isVisible, setIsVisible] = useState(true);
  const [isAvailable, setIsAvailable] = useState(true);

  useEffect(() => {
    setTab("edit");
    if (item) {
      setCategoryId(item.category_id);
      setName(item.name);
      setDescription(item.description);
      setPrice(String(item.price));
      setSortOrder(String(item.sort_order));
      setIsVisible(item.is_visible);
      setIsAvailable(item.is_available);
    } else {
      setCategoryId(categories[0]?.id ?? 1);
      setName("");
      setDescription("");
      setPrice("25000");
      setSortOrder("10");
      setIsVisible(true);
      setIsAvailable(true);
    }
  }, [item, categories, open]);

  const historyQuery = useQuery({
    queryKey: ["pos", "item-history", item?.id],
    queryFn: () => api.pos.itemHistory(item!.id),
    enabled: open && Boolean(item) && tab === "history",
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        category_id: categoryId,
        name: name.trim(),
        description: description.trim(),
        price: Number(price),
        sort_order: Number(sortOrder) || 0,
        is_visible: isVisible,
        is_available: isAvailable,
      };
      return item ? api.pos.updateItem(item.id, payload) : api.pos.createItem(payload);
    },
    onSuccess: () => {
      toast.success(item ? "Đã cập nhật món" : "Đã thêm món mới vào thực đơn");
      void qc.invalidateQueries({ queryKey: ["pos", "menu"] });
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu món");
    },
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => api.pos.uploadItemImage(item!.id, file),
    onSuccess: () => {
      toast.success("Đã cập nhật ảnh món ăn");
      void qc.invalidateQueries({ queryKey: ["pos", "menu"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Ảnh không hợp lệ (PNG/JPG/WebP)");
    },
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={item ? `Cấu hình món: ${item.name}` : "Thêm món ăn / đồ uống mới"}
      subtitle="Giá luôn được backend xác thực và lưu nhật ký thay đổi."
      maxWidthClass="max-w-xl"
    >
      {item && (
        <div className="mb-4 flex gap-1.5 rounded-xl border border-border bg-surface-elevated p-1">
          <button
            type="button"
            onClick={() => setTab("edit")}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer",
              tab === "edit" ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg",
            )}
          >
            <UtensilsCrossed className="h-3.5 w-3.5" />
            Thông tin &amp; Ảnh
          </button>
          <button
            type="button"
            onClick={() => setTab("history")}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer",
              tab === "history" ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg",
            )}
          >
            <History className="h-3.5 w-3.5" />
            Lịch sử sửa giá / trạng thái
          </button>
        </div>
      )}

      {tab === "edit" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">Tên món</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ví dụ: Mì cay hải sản"
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3.5 text-sm text-fg focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">Nhóm món</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(Number(e.target.value))}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.page === "FOOD" ? "Đồ ăn" : "Đồ uống"})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">Đơn giá (VND)</label>
              <input
                type="number"
                required
                min={1000}
                step={1000}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3.5 font-mono text-sm text-fg focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">Thứ tự</label>
              <input
                type="number"
                min={0}
                max={9999}
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3.5 font-mono text-sm text-fg focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Mô tả ngắn</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={200}
              placeholder="Mô tả thành phần, hương vị..."
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3.5 text-sm text-fg focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-5">
            <label className="flex items-center gap-2 text-sm text-fg cursor-pointer">
              <input
                type="checkbox"
                checked={isVisible}
                onChange={(e) => setIsVisible(e.target.checked)}
                className="h-4 w-4 accent-cyan-500"
              />
              Hiển thị với khách
            </label>
            <label className="flex items-center gap-2 text-sm text-fg cursor-pointer">
              <input
                type="checkbox"
                checked={isAvailable}
                onChange={(e) => setIsAvailable(e.target.checked)}
                className="h-4 w-4 accent-emerald-500"
              />
              Đang còn món
            </label>
          </div>

          {item && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated/60 p-3">
              <div className="flex items-center gap-3">
                {item.image_version ? (
                  <img
                    src={api.pos.itemImageUrl(item.id, item.image_version)}
                    alt={item.name}
                    className="h-12 w-12 rounded-lg object-cover ring-1 ring-border"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-surface text-fg-subtle ring-1 ring-border">
                    <ImagePlus className="h-5 w-5" />
                  </div>
                )}
                <div className="text-xs">
                  <div className="font-semibold text-fg">Ảnh minh họa món ăn</div>
                  <div className="text-fg-muted">Hỗ trợ PNG/JPG/WebP, tự động nén WebP chuẩn</div>
                </div>
              </div>
              <label className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 text-xs font-medium text-fg transition hover:bg-surface-elevated cursor-pointer">
                <ImagePlus className="h-3.5 w-3.5" />
                {uploadMutation.isPending ? "Đang tải..." : "Tải ảnh"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) uploadMutation.mutate(f);
                  }}
                />
              </label>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? "Đang lưu..." : "Lưu món"}
            </Button>
          </div>
        </form>
      ) : (
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {historyQuery.isLoading ? (
            <div className="py-8 text-center text-xs text-fg-muted">Đang tải nhật ký...</div>
          ) : (historyQuery.data?.length ?? 0) === 0 ? (
            <div className="py-8 text-center text-xs text-fg-muted">Chưa có lịch sử chỉnh sửa.</div>
          ) : (
            historyQuery.data!.map((h, i) => (
              <div
                key={`${h.created_at}-${i}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated/50 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-cyan-600 dark:text-cyan-300">
                    {h.field}
                  </span>{" "}
                  <span className="text-fg-muted">
                    {h.old_value ? `${h.old_value} → ` : ""}
                    <strong className="text-fg">{h.new_value ?? "—"}</strong>
                  </span>
                  <div className="mt-0.5 text-[11px] text-fg-subtle">Bởi {h.employee_name}</div>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-fg-subtle">
                  {formatDateTime(h.created_at)}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. POS Promotion Modal                                                     */
/* -------------------------------------------------------------------------- */
export function PosPromotionModal({
  open,
  promotion,
  items,
  categories,
  onClose,
}: {
  open: boolean;
  promotion: PosPromotion | null;
  items: MenuItem[];
  categories: MenuCategory[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<"PLAY_DRINK" | "BOGO" | "TIER_PERCENT">("PLAY_DRINK");
  const [itemId, setItemId] = useState<number | "">("");
  const [value, setValue] = useState("5000");
  const [minimumTier, setMinimumTier] = useState<"BRONZE" | "SILVER" | "GOLD" | "PLATINUM">("GOLD");
  const [daysValid, setDaysValid] = useState("30");
  const [isActive, setIsActive] = useState(true);

  const drinkCategoryIds = new Set(categories.filter((c) => c.page === "DRINK").map((c) => c.id));
  const selectableItems = kind === "PLAY_DRINK" ? items.filter((i) => drinkCategoryIds.has(i.category_id)) : items;

  useEffect(() => {
    if (promotion) {
      setCode(promotion.code);
      setKind(promotion.kind);
      setItemId(promotion.item_id ?? "");
      setValue(String(promotion.value));
      setMinimumTier((promotion.minimum_tier as "BRONZE" | "SILVER" | "GOLD" | "PLATINUM") || "GOLD");
      setIsActive(promotion.is_active);
    } else {
      setCode("");
      setKind("PLAY_DRINK");
      setItemId(items.find((i) => drinkCategoryIds.has(i.category_id))?.id ?? items[0]?.id ?? "");
      setValue("5000");
      setMinimumTier("GOLD");
      setDaysValid("30");
      setIsActive(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promotion, open]);

  const mutation = useMutation({
    mutationFn: () => {
      const now = new Date();
      const startsAt = promotion ? promotion.starts_at : now.toISOString();
      const endsAt = promotion
        ? promotion.ends_at
        : new Date(now.getTime() + (Number(daysValid) || 30) * 86_400_000).toISOString();
      return api.pos.savePromotion({
        promotion_id: promotion?.id ?? null,
        code: code.trim().toUpperCase(),
        kind,
        item_id: kind === "TIER_PERCENT" ? null : Number(itemId) || null,
        value: kind === "BOGO" ? 1 : Number(value),
        minimum_tier: kind === "TIER_PERCENT" ? minimumTier : null,
        starts_at: startsAt,
        ends_at: endsAt,
        is_active: isActive,
      });
    },
    onSuccess: () => {
      toast.success("Đã lưu ưu đãi POS");
      void qc.invalidateQueries({ queryKey: ["pos", "promotions"] });
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu ưu đãi");
    },
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={promotion ? `Sửa ưu đãi ${promotion.code}` : "Tạo ưu đãi POS F&B"}
      subtitle="Tự động tính giảm giá ở backend ngay khi khách gửi đơn."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
        className="space-y-4"
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Mã ưu đãi</label>
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="DRINK_5K"
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm uppercase text-fg focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Loại ưu đãi</label>
            <select
              value={kind}
              onChange={(e) => {
                const next = e.target.value as "PLAY_DRINK" | "BOGO" | "TIER_PERCENT";
                setKind(next);
                if (next === "BOGO") setValue("1");
                else if (next === "TIER_PERCENT") setValue("10");
                else setValue("5000");
              }}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
            >
              <option value="PLAY_DRINK">Giảm tiền đồ uống (VND)</option>
              <option value="BOGO">Mua 3 trả 2 (BOGO)</option>
              <option value="TIER_PERCENT">Giảm % theo hạng thành viên</option>
            </select>
          </div>
        </div>

        {kind === "TIER_PERCENT" ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">Hạng tối thiểu</label>
              <select
                value={minimumTier}
                onChange={(e) =>
                  setMinimumTier(e.target.value as "BRONZE" | "SILVER" | "GOLD" | "PLATINUM")
                }
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
              >
                <option value="BRONZE">BRONZE</option>
                <option value="SILVER">SILVER</option>
                <option value="GOLD">GOLD</option>
                <option value="PLATINUM">PLATINUM</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">Mức giảm (%)</label>
              <input
                type="number"
                min={1}
                max={100}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">Món áp dụng</label>
              <select
                required
                value={itemId}
                onChange={(e) => setItemId(Number(e.target.value))}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
              >
                <option value="">— Chọn món —</option>
                {selectableItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.name} ({formatVnd(it.price)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">
                {kind === "BOGO" ? "Số món tặng (cố định = 1)" : "Mức giảm (VND)"}
              </label>
              <input
                type="number"
                disabled={kind === "BOGO"}
                min={1}
                value={kind === "BOGO" ? "1" : value}
                onChange={(e) => setValue(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg disabled:opacity-60 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        {!promotion && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-fg-muted">Số ngày hiệu lực</label>
            <input
              type="number"
              min={1}
              max={365}
              value={daysValid}
              onChange={(e) => setDaysValid(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg focus:border-cyan-500 focus:outline-none"
            />
          </div>
        )}

        <label className="flex items-center gap-2 text-sm text-fg cursor-pointer">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="h-4 w-4 accent-cyan-500"
          />
          Kích hoạt ưu đãi ngay
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? "Đang lưu..." : "Lưu ưu đãi"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. POS Reversal Request & Maker-Checker Decision Modals                    */
/* -------------------------------------------------------------------------- */
export function RequestPosReversalModal({
  order,
  onClose,
}: {
  order: MenuOrder | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [disposition, setDisposition] = useState<"RESTOCK" | "WASTE">("WASTE");
  const [reason, setReason] = useState("");

  useEffect(() => {
    setDisposition("WASTE");
    setReason("");
  }, [order?.id]);

  const mutation = useMutation({
    mutationFn: () =>
      api.pos.requestReversal(order!.id, {
        disposition,
        reason: reason.trim(),
      }),
    onSuccess: () => {
      toast.success(`Đã gửi đề xuất hủy/hoàn cho đơn ${order?.code}`);
      void qc.invalidateQueries({ queryKey: ["pos"] });
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể gửi yêu cầu");
    },
  });

  return (
    <Modal
      open={Boolean(order)}
      onClose={onClose}
      title={`Đề xuất hủy / hoàn đơn ${order?.code ?? ""}`}
      subtitle="Áp dụng quy trình Maker-Checker: Quản lý khác sẽ kiểm duyệt và xử lý hoàn tiền."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
        className="space-y-4"
      >
        <div>
          <label className="mb-1.5 block text-xs font-medium text-fg-muted">Xử lý tồn kho nguyên liệu</label>
          <div className="grid grid-cols-2 gap-2.5">
            {(
              [
                { id: "WASTE", label: "Hao hụt (WASTE)", desc: "Món đã chế biến / không tái sử dụng" },
                { id: "RESTOCK", label: "Nhập trả kho (RESTOCK)", desc: "Đồ đóng chai nguyên seal" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDisposition(opt.id)}
                className={cn(
                  "rounded-xl border p-3 text-left transition cursor-pointer",
                  disposition === opt.id
                    ? "border-cyan-500/50 bg-cyan-500/10"
                    : "border-border bg-surface-elevated/60 hover:border-border-strong",
                )}
              >
                <div className="text-xs font-semibold text-fg">{opt.label}</div>
                <div className="mt-0.5 text-[11px] text-fg-muted">{opt.desc}</div>
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-fg-muted">Lý do chi tiết (tối thiểu 5 ký tự)</label>
          <textarea
            required
            minLength={5}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Mô tả lý do khách phản hồi / sự cố chế biến..."
            className="w-full rounded-xl border border-border-strong bg-surface-elevated px-3.5 py-2.5 text-sm text-fg focus:border-cyan-500 focus:outline-none"
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? "Đang gửi..." : "Gửi yêu cầu duyệt"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function DecidePosReversalModal({
  reversal,
  order,
  onClose,
}: {
  reversal: PosReversal | null;
  order: MenuOrder | undefined;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [approve, setApprove] = useState(true);
  const [refundConfirmed, setRefundConfirmed] = useState(true);
  const [refundMethod, setRefundMethod] = useState<"CASH" | "TRANSFER">("CASH");
  const [refundRef, setRefundRef] = useState("");
  const isPaid = order?.status === "PAID";

  useEffect(() => {
    setApprove(true);
    setRefundConfirmed(true);
    setRefundMethod("CASH");
    setRefundRef("");
  }, [reversal?.id]);

  const mutation = useMutation({
    mutationFn: () =>
      api.pos.decideReversal(reversal!.order_id, {
        approve,
        refund_confirmed: approve && isPaid ? refundConfirmed : false,
        refund_method: approve && isPaid ? refundMethod : null,
        refund_reference: approve && isPaid && refundMethod === "TRANSFER" ? refundRef.trim() : null,
      }),
    onSuccess: () => {
      toast.success(approve ? "Đã phê duyệt hủy/hoàn đơn POS" : "Đã từ chối yêu cầu");
      void qc.invalidateQueries({ queryKey: ["pos"] });
      void qc.invalidateQueries({ queryKey: ["revenue"] });
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể xử lý quyết định");
    },
  });

  return (
    <Modal
      open={Boolean(reversal)}
      onClose={onClose}
      title={`Duyệt hủy/hoàn đơn #${reversal?.order_id ?? ""}`}
      subtitle={order ? `${order.code} • ${order.customer_name} • ${formatVnd(order.net_amount)}` : undefined}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
        className="space-y-4"
      >
        <div className="rounded-xl border border-border bg-surface-elevated/60 p-3.5 text-xs">
          <div className="font-semibold text-fg">Lý do đề xuất ({reversal?.disposition}):</div>
          <p className="mt-1 text-fg-muted">{reversal?.reason}</p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant={approve ? "primary" : "secondary"}
            onClick={() => setApprove(true)}
          >
            Phê duyệt
          </Button>
          <Button
            type="button"
            variant={!approve ? "danger" : "secondary"}
            onClick={() => setApprove(false)}
          >
            Từ chối
          </Button>
        </div>

        {approve && isPaid && (
          <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/8 p-3.5">
            <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Đơn đã thu tiền ({formatVnd(order?.net_amount ?? 0)}) — Xác nhận hoàn trả:
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(["CASH", "TRANSFER"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setRefundMethod(m)}
                  className={cn(
                    "rounded-lg border py-2 text-xs font-semibold cursor-pointer",
                    refundMethod === m
                      ? "border-cyan-500 bg-cyan-500/15 text-fg"
                      : "border-border bg-surface text-fg-muted",
                  )}
                >
                  {m === "CASH" ? "Tiền mặt" : "Chuyển khoản"}
                </button>
              ))}
            </div>
            {refundMethod === "TRANSFER" && (
              <input
                required
                minLength={3}
                value={refundRef}
                onChange={(e) => setRefundRef(e.target.value)}
                placeholder="Mã giao dịch chuyển khoản hoàn tiền..."
                className="h-9 w-full rounded-lg border border-border-strong bg-surface px-3 font-mono text-xs text-fg focus:border-cyan-500 focus:outline-none"
              />
            )}
            <label className="flex items-center gap-2 text-xs text-fg cursor-pointer">
              <input
                type="checkbox"
                checked={refundConfirmed}
                onChange={(e) => setRefundConfirmed(e.target.checked)}
                className="h-4 w-4 accent-cyan-500"
              />
              Tôi xác nhận đã hoàn đủ tiền cho khách hàng
            </label>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button type="submit" variant={approve ? "primary" : "danger"} disabled={mutation.isPending}>
            {mutation.isPending ? "Đang xử lý..." : approve ? "Xác nhận phê duyệt" : "Xác nhận từ chối"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Counter Voucher Lookup & Redemption Modal                               */
/* -------------------------------------------------------------------------- */
export function CounterVoucherModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [lookup, setLookup] = useState<PosVoucherLookup | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<number | "">("");

  useEffect(() => {
    if (!open) {
      setCode("");
      setLookup(null);
      setSelectedOrderId("");
    }
  }, [open]);

  const lookupMutation = useMutation({
    mutationFn: () => api.pos.lookupVoucher(code.trim()),
    onSuccess: (res) => {
      setLookup(res);
      setSelectedOrderId(res.orders?.[0]?.id ?? "");
    },
    onError: (err) => {
      setLookup(null);
      toast.error(err instanceof CyberHubApiError ? err.message : "Không tìm thấy mã voucher");
    },
  });

  const redeemMutation = useMutation({
    mutationFn: () =>
      api.pos.redeemVoucher({
        code: lookup!.voucher.code,
        customer_id: lookup!.voucher.customer_id,
        order_id:
          lookup!.voucher.reward_type === "FOOD_DISCOUNT" || lookup!.voucher.reward_type === "FREE_DRINK"
            ? Number(selectedOrderId) || null
            : null,
      }),
    onSuccess: (res) => {
      const msg =
        res.discount > 0
          ? `Đã giảm ${formatVnd(res.discount)} vào đơn POS!`
          : res.bonus_credited > 0
            ? `Đã cộng ${formatVnd(res.bonus_credited)} vào ví khuyến mãi!`
            : `Đã cộng ${res.points_granted} điểm thành viên!`;
      toast.success(msg);
      void qc.invalidateQueries({ queryKey: ["pos"] });
      void qc.invalidateQueries({ queryKey: ["customers"] });
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể áp dụng voucher");
    },
  });

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (code.trim().length >= 4) lookupMutation.mutate();
  }

  const isFoodVoucher =
    lookup &&
    (lookup.voucher.reward_type === "FOOD_DISCOUNT" || lookup.voucher.reward_type === "FREE_DRINK");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tra cứu & Áp dụng Voucher tại quầy"
      subtitle="Nhập mã voucher khách cung cấp (ví dụ: CHDEMO0001) để kiểm tra và áp vào đơn POS hoặc ví giờ chơi."
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Ticket className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Nhập mã voucher (VD: CHDEMO0001)"
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated pl-9 pr-3 font-mono text-sm uppercase text-fg focus:border-cyan-500 focus:outline-none"
          />
        </div>
        <Button type="submit" variant="primary" disabled={lookupMutation.isPending}>
          <Search className="h-4 w-4" />
          Kiểm tra
        </Button>
      </form>

      {lookup && (
        <div className="mt-4 space-y-4 rounded-2xl border border-border-strong bg-surface-elevated/60 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">
                {lookup.voucher.code}
              </div>
              <div className="mt-0.5 text-sm font-semibold text-fg">{lookup.voucher.name}</div>
              <div className="mt-1 text-xs text-fg-muted">
                Chủ sở hữu: <strong className="text-fg">{lookup.voucher.customer_name}</strong> • HSD:{" "}
                <span className="font-mono">{formatDateTime(lookup.voucher.expires_at)}</span>
              </div>
            </div>
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                lookup.voucher.state === "ACTIVE"
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                  : "bg-rose-500/15 text-rose-600 dark:text-rose-300",
              )}
            >
              {lookup.voucher.state}
            </span>
          </div>

          {isFoodVoucher && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg-muted">
                Chọn đơn đồ ăn của khách để áp giảm giá
              </label>
              {(lookup.orders ?? []).length === 0 ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                  Khách chưa có đơn POS nào đang mở tại cơ sở này.
                </div>
              ) : (
                <select
                  value={selectedOrderId}
                  onChange={(e) => setSelectedOrderId(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
                >
                  {(lookup.orders ?? []).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.code} ({o.machine_code}) • {formatVnd(o.net_amount)} [{o.status}]
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="primary"
              disabled={
                lookup.voucher.state !== "ACTIVE" ||
                !lookup.applies_here ||
                (isFoodVoucher && !selectedOrderId) ||
                redeemMutation.isPending
              }
              onClick={() => redeemMutation.mutate()}
            >
              <CheckCircle2 className="h-4 w-4" />
              {redeemMutation.isPending ? "Đang áp dụng..." : "Xác nhận áp Voucher"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
