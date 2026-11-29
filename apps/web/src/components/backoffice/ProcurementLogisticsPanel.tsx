import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, CheckCircle2, FileText, PackageCheck, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button, Modal } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatVnd } from "@/lib/utils";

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

interface PoLineDraft {
  ingredient_id: number;
  name: string;
  unit: string;
  quantity: number;
  unit_cost: string;
}

interface GrLineDraft {
  ingredient_id: number;
  name: string;
  remaining: number;
  accepted: string;
  damaged: string;
  missing: string;
}

export function ProcurementLogisticsPanel() {
  const { actor, can } = useAuth();
  const qc = useQueryClient();

  const procQuery = useQuery({
    queryKey: ["backoffice", "procurement"],
    queryFn: () => api.backoffice.procurement(),
  });

  // Supplier modal
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [supCode, setSupCode] = useState("");
  const [supName, setSupName] = useState("");
  const [supTerms, setSupTerms] = useState("14");

  // Purchase request modal
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [prReason, setPrReason] = useState("");
  const [prIngId, setPrIngId] = useState("");
  const [prQty, setPrQty] = useState("24");

  // Create PO from approved PR modal
  const [poTargetPr, setPoTargetPr] = useState<Record<string, unknown> | null>(null);
  const [poSupplierId, setPoSupplierId] = useState("");
  const [poExpectedDate, setPoExpectedDate] = useState("");
  const [poLines, setPoLines] = useState<PoLineDraft[]>([]);

  // Receive Goods (GR) modal
  const [grTargetPo, setGrTargetPo] = useState<Record<string, unknown> | null>(null);
  const [grNote, setGrNote] = useState("");
  const [grLines, setGrLines] = useState<GrLineDraft[]>([]);

  // Pay Payable modal
  const [payTarget, setPayTarget] = useState<Record<string, unknown> | null>(null);
  const [payMethod, setPayMethod] = useState<"TRANSFER" | "CASH">("TRANSFER");

  const suppliers = (procQuery.data?.suppliers ?? []) as Record<string, unknown>[];
  const procIngs = (procQuery.data?.ingredients ?? []) as Record<string, unknown>[];
  const requests = (procQuery.data?.requests ?? []) as Record<string, unknown>[];
  const orders = (procQuery.data?.orders ?? []) as Record<string, unknown>[];
  const payables = (procQuery.data?.payables ?? []) as Record<string, unknown>[];
  const approvalRequired = Boolean(procQuery.data?.approval_required);

  const ingLookup = new Map<number, { name: string; unit: string }>(
    procIngs.map((i) => [Number(i.id), { name: String(i.name ?? `#${i.id}`), unit: String(i.unit ?? "") }]),
  );

  function openPoModal(pr: Record<string, unknown>) {
    const rawLines = (pr.lines ?? []) as Record<string, unknown>[];
    setPoTargetPr(pr);
    setPoSupplierId(suppliers[0] ? String(suppliers[0].id) : "");
    setPoExpectedDate("");
    setPoLines(
      rawLines.map((ln) => {
        const iid = Number(ln.ingredient_id);
        const info = ingLookup.get(iid);
        return {
          ingredient_id: iid,
          name: String(ln.ingredient_name ?? info?.name ?? `NL #${iid}`),
          unit: String(ln.unit ?? info?.unit ?? ""),
          quantity: Number(ln.quantity ?? 1),
          unit_cost: "10000",
        };
      }),
    );
  }

  function openGrModal(order: Record<string, unknown>) {
    const rawLines = (order.lines ?? []) as Record<string, unknown>[];
    const drafts: GrLineDraft[] = [];
    for (const ln of rawLines) {
      const iid = Number(ln.ingredient_id);
      const info = ingLookup.get(iid);
      const qty = Number(ln.quantity ?? 0);
      const rec = Number(ln.received_quantity ?? 0);
      const dmg = Number(ln.damaged_quantity ?? 0);
      const remaining = Math.max(0, qty - rec - dmg);
      if (remaining > 0) {
        drafts.push({
          ingredient_id: iid,
          name: String(ln.ingredient_name ?? info?.name ?? `NL #${iid}`),
          remaining,
          accepted: String(remaining),
          damaged: "0",
          missing: "0",
        });
      }
    }
    setGrTargetPo(order);
    setGrNote("");
    setGrLines(drafts);
  }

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

  const createPoMut = useMutation({
    mutationFn: () =>
      api.backoffice.createPurchaseOrder({
        request_id: Number(poTargetPr!.id),
        supplier_id: Number(poSupplierId),
        expected_at: poExpectedDate ? `${poExpectedDate}T10:00:00` : null,
        lines: poLines.map((ln) => ({
          ingredient_id: ln.ingredient_id,
          quantity: ln.quantity,
          unit_cost: Number(ln.unit_cost) || 0,
        })),
      }),
    onSuccess: () => {
      toast.success("Đã lập đơn mua hàng (PO) gửi nhà cung cấp");
      void qc.invalidateQueries({ queryKey: ["backoffice", "procurement"] });
      setPoTargetPr(null);
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể lập đơn mua PO"),
  });

  const receivePoMut = useMutation({
    mutationFn: () =>
      api.backoffice.receivePurchaseOrder(Number(grTargetPo!.id), {
        request_id: newUuidV4(),
        note: grNote.trim(),
        lines: grLines
          .map((ln) => ({
            ingredient_id: ln.ingredient_id,
            accepted_quantity: Number(ln.accepted) || 0,
            damaged_quantity: Number(ln.damaged) || 0,
            missing_quantity: Number(ln.missing) || 0,
          }))
          .filter((ln) => ln.accepted_quantity + ln.damaged_quantity + ln.missing_quantity > 0),
      }),
    onSuccess: () => {
      toast.success("Đã ghi nhận phiếu nhập kho (GR) & cập nhật tồn kho + công nợ");
      void qc.invalidateQueries({ queryKey: ["backoffice", "procurement"] });
      void qc.invalidateQueries({ queryKey: ["backoffice", "inventory"] });
      setGrTargetPo(null);
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể nhập hàng theo PO"),
  });

  const approvePayMut = useMutation({
    mutationFn: (id: number) => api.backoffice.approvePayable(id, "Đã đối chiếu chứng từ nhận hàng"),
    onSuccess: () => {
      toast.success("Đã duyệt thanh toán công nợ NCC");
      void qc.invalidateQueries({ queryKey: ["backoffice", "procurement"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể duyệt công nợ"),
  });

  const payPayableMut = useMutation({
    mutationFn: () => api.backoffice.payPayable(Number(payTarget!.id), payMethod),
    onSuccess: () => {
      toast.success("Đã chi trả công nợ nhà cung cấp & hạch toán két ca");
      void qc.invalidateQueries({ queryKey: ["backoffice", "procurement"] });
      void qc.invalidateQueries({ queryKey: ["backoffice", "shifts"] });
      setPayTarget(null);
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể thanh toán công nợ"),
  });

  const unpaidTotal = payables
    .filter((p) => p.status === "UNPAID")
    .reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
  const openOrdersCount = orders.filter((o) => o.status === "OPEN" || o.status === "PARTIALLY_RECEIVED").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-fg">
            Nhà cung cấp &amp; Chuỗi mua hàng (PR → PO → GR → Công nợ)
          </h2>
          <p className="mt-1 text-sm text-fg-muted">
            Quản lý trọn quy trình đề nghị mua, lập đơn đặt hàng, kiểm nhận nhập kho và đối chiếu thanh toán công nợ.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          {can("procurement_manage_suppliers") && (
            <Button size="md" variant="secondary" onClick={() => setSupModalOpen(true)}>
              <Plus className="h-4 w-4" /> Nhà cung cấp
            </Button>
          )}
          {can("procurement_request") && (
            <Button size="md" variant="primary" onClick={() => setPrModalOpen(true)}>
              <Plus className="h-4 w-4" /> Đề nghị mua hàng
            </Button>
          )}
        </div>
      </div>

      {/* Balanced Executive KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Nhà cung cấp</div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-fg tabular-nums">{suppliers.length}</div>
          <div className="mt-0.5 text-xs text-fg-muted">Đối tác cung ứng đang hoạt động</div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Đề nghị mua (PR)</div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-cyan-600 dark:text-cyan-300 tabular-nums">
            {requests.length}
          </div>
          <div className="mt-0.5 text-xs text-fg-muted">Yêu cầu nhập hàng từ kho</div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Đơn mua (PO)</div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-indigo-500 dark:text-indigo-300 tabular-nums">
            {orders.length}
          </div>
          <div className="mt-0.5 text-xs text-fg-muted">{openOrdersCount} đơn đang chờ nhận hàng</div>
        </div>
        <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.05] p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-300">
            Công nợ chưa thanh toán
          </div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-amber-600 dark:text-amber-300 tabular-nums">
            {formatVnd(unpaidTotal)}
          </div>
          <div className="mt-0.5 text-xs text-fg-muted">{payables.length} phiếu công nợ NCC</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Suppliers */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
            <h3 className="text-base font-bold text-fg">Nhà cung cấp</h3>
            <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 font-mono text-xs font-bold text-fg-muted">
              {suppliers.length}
            </span>
          </div>
          <div className="space-y-3 text-sm">
            {suppliers.map((s) => (
              <div key={String(s.id)} className="rounded-xl border border-border/70 bg-surface-elevated/60 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">{String(s.code)}</span>
                  <span className="rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    Công nợ {String(s.payment_terms_days)} ngày
                  </span>
                </div>
                <div className="mt-1.5 text-[15px] font-semibold text-fg">{String(s.name)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Requests & Purchase Orders */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
            <h3 className="text-base font-bold text-fg">Đề nghị &amp; Đơn mua</h3>
            <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 font-mono text-xs font-bold text-fg-muted">
              {requests.length} PR · {orders.length} PO
            </span>
          </div>
          <div className="space-y-3 text-sm">
            {requests.map((r) => {
              const rLines = (r.lines ?? []) as Record<string, unknown>[];
              return (
                <div key={String(r.id)} className="rounded-xl border border-border bg-surface-elevated/50 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-fg">{String(r.code)}</span>
                    <span className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-xs font-semibold text-fg-muted">
                      {String(r.status)}
                    </span>
                  </div>
                  <div className="mt-1.5 text-sm font-medium text-fg">{String(r.reason)}</div>
                  {rLines.length > 0 && (
                    <div className="mt-1 text-[13px] text-fg-muted">
                      {rLines
                        .map((ln) => {
                          const info = ingLookup.get(Number(ln.ingredient_id));
                          return `${String(ln.ingredient_name ?? info?.name ?? `#${ln.ingredient_id}`)} × ${String(ln.quantity)}`;
                        })
                        .join(" · ")}
                    </div>
                  )}
                  {r.status === "PENDING" && can("procurement_approve") && r.requested_by !== actor?.employee_id && (
                    <div className="mt-3 flex gap-2">
                      <Button size="sm" variant="primary" onClick={() => decidePrMut.mutate({ id: Number(r.id), approve: true })}>
                        Duyệt đề nghị
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => decidePrMut.mutate({ id: Number(r.id), approve: false })}>
                        Từ chối
                      </Button>
                    </div>
                  )}
                  {r.status === "APPROVED" && can("procurement_approve") && (
                    <div className="mt-3">
                      <Button size="sm" variant="primary" onClick={() => openPoModal(r)}>
                        <FileText className="h-4 w-4" />
                        Lập đơn mua (PO)
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}

            {orders.map((o) => {
              const canReceiveOrder =
                can("procurement_receive") && (o.status === "OPEN" || o.status === "PARTIALLY_RECEIVED");
              const oLines = (o.lines ?? []) as Record<string, unknown>[];
              return (
                <div key={String(o.id)} className="rounded-xl border border-cyan-500/30 bg-cyan-500/[0.07] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">{String(o.code)}</span>
                    <span className="font-mono text-[15px] font-extrabold text-fg tabular-nums">
                      {formatVnd(Number(o.total_amount ?? 0))}
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-medium text-fg">
                    {String(o.supplier_name)}{" "}
                    <span className="ml-1 rounded-full bg-surface px-2 py-0.5 font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-300">
                      {String(o.status)}
                    </span>
                  </div>
                  {oLines.length > 0 && (
                    <div className="mt-1.5 text-[13px] text-fg-muted">
                      {oLines
                        .map((ln) => {
                          const info = ingLookup.get(Number(ln.ingredient_id));
                          return `${String(ln.ingredient_name ?? info?.name ?? `#${ln.ingredient_id}`)}: nhận ${String(ln.received_quantity ?? 0)}/${String(ln.quantity)}`;
                        })
                        .join(" · ")}
                    </div>
                  )}
                  {canReceiveOrder && (
                    <div className="mt-3">
                      <Button size="sm" variant="primary" onClick={() => openGrModal(o)}>
                        <PackageCheck className="h-4 w-4" />
                        Nhập hàng (GR)
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Payables */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
            <h3 className="text-base font-bold text-fg">Công nợ phải trả</h3>
            <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 font-mono text-xs font-bold text-fg-muted">
              {payables.length}
            </span>
          </div>
          <div className="space-y-3 text-sm">
            {payables.map((p) => {
              const isApproved = Boolean(p.approved_by);
              const canPayNow =
                p.status === "UNPAID" &&
                can("procurement_pay") &&
                (!approvalRequired || (isApproved && p.approved_by !== actor?.employee_id));
              return (
                <div key={String(p.id)} className="rounded-xl border border-border bg-surface-elevated/60 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-fg">{String(p.order_code)}</span>
                    <span className="font-mono text-base font-extrabold text-amber-600 dark:text-amber-300 tabular-nums">
                      {formatVnd(Number(p.amount ?? 0))}
                    </span>
                  </div>
                  <div className="mt-1.5 text-sm text-fg-muted">
                    {String(p.supplier_name)}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-xs font-semibold text-fg">
                      {String(p.status)}
                    </span>
                    {isApproved && (
                      <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                        Đã duyệt chi
                      </span>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {p.status === "UNPAID" && !isApproved && can("procurement_approve_payment") && (
                      <Button size="sm" variant="secondary" onClick={() => approvePayMut.mutate(Number(p.id))}>
                        <CheckCircle2 className="h-4 w-4" />
                        Duyệt chi
                      </Button>
                    )}
                    {canPayNow && (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          setPayTarget(p);
                          setPayMethod("TRANSFER");
                        }}
                      >
                        <Banknote className="h-4 w-4" />
                        Chi trả NCC
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Modals */}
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

      <Modal
        open={Boolean(poTargetPr)}
        onClose={() => setPoTargetPr(null)}
        title={`Lập đơn mua (PO) từ ${String(poTargetPr?.code ?? "")}`}
        subtitle="Chọn nhà cung cấp và nhập đơn giá cho từng nguyên liệu đã được duyệt."
      >
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); createPoMut.mutate(); }} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Nhà cung cấp</label>
              <select
                required
                value={poSupplierId}
                onChange={(e) => setPoSupplierId(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
              >
                <option value="">— Chọn NCC —</option>
                {suppliers
                  .filter((s) => s.is_active !== false)
                  .map((s) => (
                    <option key={String(s.id)} value={String(s.id)}>
                      {String(s.code)} — {String(s.name)}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Ngày giao dự kiến</label>
              <input
                type="date"
                value={poExpectedDate}
                onChange={(e) => setPoExpectedDate(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-fg">Chi tiết mặt hàng</div>
            {poLines.map((ln, idx) => (
              <div key={ln.ingredient_id} className="grid grid-cols-12 items-center gap-2 rounded-xl bg-surface-elevated/55 p-2.5 text-xs">
                <div className="col-span-6">
                  <div className="font-semibold text-fg">{ln.name}</div>
                  <div className="text-fg-muted">
                    Số lượng duyệt: <strong className="font-mono">{ln.quantity}</strong> {ln.unit}
                  </div>
                </div>
                <div className="col-span-6">
                  <label className="mb-0.5 block text-[11px] text-fg-subtle">Đơn giá (VND)</label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={ln.unit_cost}
                    onChange={(e) =>
                      setPoLines((prev) =>
                        prev.map((it, i) => (i === idx ? { ...it, unit_cost: e.target.value } : it)),
                      )
                    }
                    className="h-9 w-full rounded-lg border border-border-strong bg-surface px-2.5 font-mono text-xs text-fg"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setPoTargetPr(null)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={createPoMut.isPending}>Tạo đơn mua (PO)</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(grTargetPo)}
        onClose={() => setGrTargetPo(null)}
        title={`Nhập hàng (GR) cho ${String(grTargetPo?.code ?? "")}`}
        subtitle="Số lượng đạt chuẩn sẽ tự động cộng vào sổ kho và tạo công nợ tương ứng."
      >
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); receivePoMut.mutate(); }} className="space-y-3.5">
          {grLines.map((ln, idx) => (
            <div key={ln.ingredient_id} className="space-y-2 rounded-xl border border-border bg-surface-elevated/50 p-3 text-xs">
              <div className="flex items-center justify-between">
                <strong className="text-fg">{ln.name}</strong>
                <span className="font-mono text-cyan-600 dark:text-cyan-300">Còn chờ: {ln.remaining}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-0.5 block text-[11px] text-fg-subtle">Đạt chuẩn</label>
                  <input
                    type="number"
                    min={0}
                    max={ln.remaining}
                    value={ln.accepted}
                    onChange={(e) =>
                      setGrLines((prev) => prev.map((it, i) => (i === idx ? { ...it, accepted: e.target.value } : it)))
                    }
                    className="h-9 w-full rounded-lg border border-border-strong bg-surface px-2 font-mono text-xs text-fg"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-fg-subtle">Hư hỏng</label>
                  <input
                    type="number"
                    min={0}
                    max={ln.remaining}
                    value={ln.damaged}
                    onChange={(e) =>
                      setGrLines((prev) => prev.map((it, i) => (i === idx ? { ...it, damaged: e.target.value } : it)))
                    }
                    className="h-9 w-full rounded-lg border border-border-strong bg-surface px-2 font-mono text-xs text-fg"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-fg-subtle">Thiếu hàng</label>
                  <input
                    type="number"
                    min={0}
                    max={ln.remaining}
                    value={ln.missing}
                    onChange={(e) =>
                      setGrLines((prev) => prev.map((it, i) => (i === idx ? { ...it, missing: e.target.value } : it)))
                    }
                    className="h-9 w-full rounded-lg border border-border-strong bg-surface px-2 font-mono text-xs text-fg"
                  />
                </div>
              </div>
            </div>
          ))}
          <input
            value={grNote}
            onChange={(e) => setGrNote(e.target.value)}
            placeholder="Ghi chú kiểm nhận hàng hóa (tùy chọn)..."
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setGrTargetPo(null)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={receivePoMut.isPending || grLines.length === 0}>
              Xác nhận nhập kho
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(payTarget)}
        onClose={() => setPayTarget(null)}
        title={`Chi trả công nợ ${String(payTarget?.order_code ?? "")}`}
        subtitle={`Nhà cung cấp: ${String(payTarget?.supplier_name ?? "")} • Số tiền: ${formatVnd(Number(payTarget?.amount ?? 0))}`}
      >
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); payPayableMut.mutate(); }} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs text-fg-muted">Phương thức chi trả</label>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as "TRANSFER" | "CASH")}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            >
              <option value="TRANSFER">Chuyển khoản ngân hàng (TRANSFER)</option>
              <option value="CASH">Chi tiền mặt tại két ca (CASH)</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPayTarget(null)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={payPayableMut.isPending}>Xác nhận chi trả</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
