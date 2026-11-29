import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChefHat, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button, Modal } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { cn, formatVnd } from "@/lib/utils";

interface RecipePartDraft {
  ingredient_id: string;
  quantity_per_unit: string;
}

interface InventoryRecipeBomPanelProps {
  items: Record<string, unknown>[];
  ingredients: Record<string, unknown>[];
  recipes: Record<string, unknown>[];
  tracking: Record<string, boolean>;
}

export function InventoryRecipeBomPanel({
  items,
  ingredients,
  recipes,
  tracking,
}: InventoryRecipeBomPanelProps) {
  const qc = useQueryClient();
  const [targetItem, setTargetItem] = useState<Record<string, unknown> | null>(null);
  const [trackStock, setTrackStock] = useState(true);
  const [parts, setParts] = useState<RecipePartDraft[]>([]);

  const ingMap = new Map<number, { name: string; unit: string }>(
    ingredients.map((i) => [Number(i.id), { name: String(i.name ?? `#${i.id}`), unit: String(i.unit ?? "") }]),
  );

  const recipeMap = new Map<number, Record<string, unknown>[]>(
    recipes.map((r) => [Number(r.item_id), (r.parts ?? []) as Record<string, unknown>[]]),
  );

  function openBomModal(item: Record<string, unknown>) {
    const itemId = Number(item.id);
    const existing = recipeMap.get(itemId) ?? [];
    const tracked = Boolean(tracking[String(itemId)] ?? existing.length > 0);
    setTargetItem(item);
    setTrackStock(tracked);
    setParts(
      existing.length > 0
        ? existing.map((p) => ({
            ingredient_id: String(p.ingredient_id),
            quantity_per_unit: String(p.quantity_per_unit ?? 1),
          }))
        : ingredients[0]
          ? [{ ingredient_id: String(ingredients[0].id), quantity_per_unit: "1" }]
          : [],
    );
  }

  const saveRecipeMut = useMutation({
    mutationFn: () =>
      api.backoffice.saveItemRecipe(Number(targetItem!.id), {
        track_stock: trackStock,
        parts: parts
          .filter((p) => Number(p.ingredient_id) > 0 && Number(p.quantity_per_unit) > 0)
          .map((p) => ({
            ingredient_id: Number(p.ingredient_id),
            quantity_per_unit: Number(p.quantity_per_unit),
          })),
      }),
    onSuccess: () => {
      toast.success(`Đã lưu định mức công thức BOM cho món "${String(targetItem?.name ?? "")}"`);
      void qc.invalidateQueries({ queryKey: ["backoffice", "inventory"] });
      setTargetItem(null);
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu định mức món"),
  });

  if (items.length === 0) return null;

  return (
    <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-bold text-fg">
            <ChefHat className="h-5 w-5 text-cyan-500" />
            Định mức công thức món ăn (Recipe BOM — Tự trừ kho POS)
          </h3>
          <p className="mt-1 text-sm text-fg-muted">
            Khi bật quản lý kho, mỗi đơn đặt món sẽ tự động giữ chỗ &amp; trừ nguyên liệu theo đúng định lượng công thức.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => {
          const itemId = Number(item.id);
          const itemParts = recipeMap.get(itemId) ?? [];
          const tracked = Boolean(tracking[String(itemId)]);
          return (
            <div key={itemId} className="rounded-xl border border-border bg-surface-elevated/55 p-4 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[15px] font-bold text-fg">{String(item.name)}</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-fg-muted">
                    {formatVnd(Number(item.price ?? 0))}
                  </div>
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold",
                    tracked
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "bg-slate-500/15 text-fg-muted",
                  )}
                >
                  {tracked ? "Tự trừ kho" : "Không theo dõi"}
                </span>
              </div>

              <div className="mt-2.5 min-h-[36px] text-[13px] text-fg-muted">
                {itemParts.length === 0 ? (
                  <span className="italic text-fg-subtle">Chưa gắn định mức nguyên liệu</span>
                ) : (
                  itemParts
                    .map((p) => {
                      const info = ingMap.get(Number(p.ingredient_id));
                      return `${String(p.ingredient_name ?? info?.name ?? `#${p.ingredient_id}`)} × ${String(p.quantity_per_unit)} ${String(p.unit ?? info?.unit ?? "")}`;
                    })
                    .join(" · ")
                )}
              </div>

              <div className="mt-3 flex justify-end">
                <Button size="sm" variant="secondary" onClick={() => openBomModal(item)}>
                  <SlidersHorizontal className="h-4 w-4" />
                  Định mức BOM
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <Modal
        open={Boolean(targetItem)}
        onClose={() => setTargetItem(null)}
        title={`Định mức công thức (BOM): ${String(targetItem?.name ?? "")}`}
        subtitle="Gắn nguyên liệu tiêu hao cho 1 phần món ăn khi khách đặt qua POS."
      >
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveRecipeMut.mutate();
          }}
          className="space-y-4"
        >
          <label className="flex items-center gap-2 rounded-xl border border-border bg-surface-elevated/50 px-3 py-2.5 text-sm text-fg cursor-pointer">
            <input
              type="checkbox"
              checked={trackStock}
              onChange={(e) => setTrackStock(e.target.checked)}
              className="h-4 w-4 accent-cyan-500"
            />
            Bật tự động giữ hàng &amp; trừ kho nguyên liệu khi có đơn POS
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-fg">Nguyên liệu tiêu hao / 1 món</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={ingredients.length === 0 || parts.length >= 30}
                onClick={() =>
                  setParts((prev) => [
                    ...prev,
                    { ingredient_id: ingredients[0] ? String(ingredients[0].id) : "", quantity_per_unit: "1" },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" />
                Thêm nguyên liệu
              </Button>
            </div>

            {parts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-fg-muted">
                Chưa có dòng nguyên liệu nào.
              </div>
            ) : (
              parts.map((part, idx) => (
                <div key={idx} className="grid grid-cols-12 items-center gap-2">
                  <select
                    required={trackStock}
                    value={part.ingredient_id}
                    onChange={(e) =>
                      setParts((prev) =>
                        prev.map((it, i) => (i === idx ? { ...it, ingredient_id: e.target.value } : it)),
                      )
                    }
                    className="col-span-7 h-10 rounded-xl border border-border-strong bg-surface-elevated px-2.5 text-xs text-fg"
                  >
                    <option value="">— Chọn nguyên liệu —</option>
                    {ingredients.map((ing) => (
                      <option key={String(ing.id)} value={String(ing.id)}>
                        {String(ing.name)} ({String(ing.unit)})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    required={trackStock}
                    min={1}
                    value={part.quantity_per_unit}
                    onChange={(e) =>
                      setParts((prev) =>
                        prev.map((it, i) => (i === idx ? { ...it, quantity_per_unit: e.target.value } : it)),
                      )
                    }
                    placeholder="Định lượng"
                    className="col-span-4 h-10 rounded-xl border border-border-strong bg-surface-elevated px-2.5 font-mono text-xs text-fg"
                  />
                  <button
                    type="button"
                    onClick={() => setParts((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 flex h-10 items-center justify-center rounded-lg text-fg-muted hover:bg-rose-500/10 hover:text-rose-400 cursor-pointer"
                    title="Xóa dòng"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setTargetItem(null)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={saveRecipeMut.isPending}>
              Lưu định mức BOM
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
