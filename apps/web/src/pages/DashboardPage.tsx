import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Activity,
  Ban,
  CheckCircle2,
  Clock,
  CreditCard,
  LayoutGrid,
  Layers,
  Monitor,
  Play,
  RefreshCw,
  Search,
  User,
  Wallet,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import type { Machine } from "@cyberhub/api-contract";
import { Button, Modal, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  cn,
  formatDuration,
  formatVnd,
  MACHINE_STATUS_META,
  ROOM_META,
} from "@/lib/utils";

const ROOM_ORDER = ["STANDARD", "VIP", "COUPLE", "SUPER_VIP"];

export function DashboardPage() {
  const { actor, can } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusedCode = searchParams.get("focus") ?? "";

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "IN_USE" | "AVAILABLE" | "MAINTENANCE">(
    "ALL",
  );
  const [roomFilter, setRoomFilter] = useState<string>("ALL");
  const [viewMode, setViewMode] = useState<"grouped" | "grid">("grouped");
  const [tick, setTick] = useState(0);

  const [openModalMachine, setOpenModalMachine] = useState<Machine | null>(null);
  const [checkoutMachine, setCheckoutMachine] = useState<Machine | null>(null);

  const machinesQuery = useQuery({
    queryKey: ["machines", actor?.store_id],
    queryFn: () => api.machines.list(),
    refetchInterval: 30_000,
  });

  // Reset elapsed offset whenever fresh server data arrives, tick every second for smooth timers
  useEffect(() => {
    setTick(0);
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, [machinesQuery.dataUpdatedAt]);

  useEffect(() => {
    if (!focusedCode) return;
    setSearch(focusedCode);
    const timer = window.setTimeout(() => {
      searchParams.delete("focus");
      setSearchParams(searchParams, { replace: true });
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [focusedCode, searchParams, setSearchParams]);

  const cancelMutation = useMutation({
    mutationFn: (machineId: number) => api.machines.cancelSession(machineId),
    onSuccess: (res) => {
      toast.success(`Đã hủy phiên trên máy ${res.machine_code}`);
      void queryClient.invalidateQueries({ queryKey: ["machines"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Không thể hủy phiên"),
  });

  const maintenanceMutation = useMutation({
    mutationFn: ({ machineId, enabled }: { machineId: number; enabled: boolean }) =>
      api.machines.setMaintenance(machineId, enabled),
    onSuccess: (res) => {
      toast.success(
        res.status === "MAINTENANCE"
          ? `Đã chuyển ${res.machine_code} sang chế độ bảo trì`
          : `Đã mở lại ${res.machine_code} sẵn sàng phục vụ`,
      );
      void queryClient.invalidateQueries({ queryKey: ["machines"] });
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : "Không thể đổi trạng thái bảo trì"),
  });

  const data = machinesQuery.data;
  const counts = data?.counts ?? {
    total: 0,
    available: 0,
    in_use: 0,
    maintenance: 0,
    online_customers: 0,
  };
  const utilization = counts.total > 0 ? Math.round((counts.in_use / counts.total) * 100) : 0;

  const filteredMachines = useMemo(() => {
    const items = data?.items ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((m) => {
      if (statusFilter !== "ALL" && m.status !== statusFilter) return false;
      if (roomFilter !== "ALL" && m.room_type !== roomFilter) return false;
      if (!q) return true;
      return (
        m.machine_code.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        (m.active_session?.session.customer_name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [data?.items, search, statusFilter, roomFilter]);

  const groupedByRoom = useMemo(() => {
    const map = new Map<string, Machine[]>();
    for (const m of filteredMachines) {
      const key = m.room_type || "STANDARD";
      const list = map.get(key) ?? [];
      list.push(m);
      map.set(key, list);
    }
    return [...map.entries()].sort(
      ([a], [b]) =>
        (ROOM_ORDER.indexOf(a) === -1 ? 99 : ROOM_ORDER.indexOf(a)) -
        (ROOM_ORDER.indexOf(b) === -1 ? 99 : ROOM_ORDER.indexOf(b)),
    );
  }, [filteredMachines]);

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-cyan-600 dark:text-cyan-400">
            <Activity className="h-3.5 w-3.5" />
            <span>{actor?.store_name}</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-fg">
            Trung tâm điều hành dàn máy
          </h1>
          <p className="mt-1 text-xs text-fg-muted">
            Theo dõi phiên chơi thời gian thực, mở máy, thanh toán nhanh và kiểm soát bảo trì.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void machinesQuery.refetch()}
            disabled={machinesQuery.isFetching}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", machinesQuery.isFetching && "animate-spin")} />
            Làm mới
          </Button>
          <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("grouped")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer",
                viewMode === "grouped"
                  ? "bg-surface-elevated text-fg shadow-xs"
                  : "text-fg-muted hover:text-fg",
              )}
            >
              <Layers className="h-3.5 w-3.5" />
              Theo khu
            </button>
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer",
                viewMode === "grid"
                  ? "bg-surface-elevated text-fg shadow-xs"
                  : "text-fg-muted hover:text-fg",
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Lưới phẳng
            </button>
          </div>
        </div>
      </div>

      {/* KPI Tiles */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <KpiCard
          label="Tổng công suất"
          value={`${counts.in_use}/${counts.total}`}
          sub={`${utilization}% dàn máy đang hoạt động`}
          icon={Monitor}
          tone="cyan"
          progress={utilization}
        />
        <KpiCard
          label="Đang chơi"
          value={String(counts.in_use)}
          sub="Phiên hoạt động trực tiếp"
          icon={Activity}
          tone="sky"
        />
        <KpiCard
          label="Sẵn sàng"
          value={String(counts.available)}
          sub="Có thể mở máy ngay"
          icon={CheckCircle2}
          tone="emerald"
        />
        <KpiCard
          label="Bảo trì"
          value={String(counts.maintenance)}
          sub="Tạm khóa phục vụ"
          icon={Wrench}
          tone="amber"
        />
      </div>

      {/* Filters toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface/85 p-3.5 backdrop-blur-md lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 lg:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Lọc theo mã máy hoặc tên khách..."
            className="h-9 w-full rounded-xl border border-border bg-surface-elevated/70 pl-9 pr-3 text-xs text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["ALL", "Tất cả"],
              ["IN_USE", "Đang chơi"],
              ["AVAILABLE", "Sẵn sàng"],
              ["MAINTENANCE", "Bảo trì"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer",
                statusFilter === key
                  ? "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 ring-1 ring-cyan-500/30"
                  : "text-fg-muted hover:bg-surface-elevated hover:text-fg",
              )}
            >
              {label}
            </button>
          ))}

          <div className="mx-1 hidden h-4 w-px bg-border sm:block" />

          <select
            value={roomFilter}
            onChange={(e) => setRoomFilter(e.target.value)}
            className="h-8 rounded-lg border border-border bg-surface-elevated px-2.5 text-xs font-medium text-fg focus:border-cyan-500 focus:outline-none cursor-pointer"
          >
            <option value="ALL">Mọi khu phòng</option>
            {ROOM_ORDER.map((r) => (
              <option key={r} value={r}>
                {ROOM_META[r]?.label ?? r}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Machine Cards */}
      {machinesQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-48 rounded-2xl" />
          ))}
        </div>
      ) : filteredMachines.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border-strong bg-surface/50 py-16 text-center">
          <Monitor className="mb-3 h-8 w-8 text-fg-subtle" />
          <p className="text-sm font-medium text-fg">Không có máy nào khớp bộ lọc hiện tại</p>
          <p className="mt-1 text-xs text-fg-muted">
            Thử xóa từ khóa tìm kiếm hoặc chọn lại trạng thái hiển thị.
          </p>
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredMachines.map((m) => (
            <MachineCard
              key={m.machine_id}
              machine={m}
              tick={tick}
              highlighted={focusedCode.toUpperCase() === m.machine_code.toUpperCase()}
              canOperate={can("operate")}
              canManageMachines={can("manage_machines")}
              onOpen={() => setOpenModalMachine(m)}
              onCheckout={() => setCheckoutMachine(m)}
              onCancel={() => cancelMutation.mutate(m.machine_id)}
              onToggleMaintenance={(enabled) =>
                maintenanceMutation.mutate({ machineId: m.machine_id, enabled })
              }
            />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {groupedByRoom.map(([roomType, machines]) => {
            const room = ROOM_META[roomType] ?? ROOM_META.STANDARD;
            const activeCount = machines.filter((m) => m.status === "IN_USE").length;
            return (
              <section key={roomType} className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={cn(
                        "rounded-lg border px-2.5 py-1 text-xs font-semibold",
                        room.tone,
                        room.border,
                      )}
                    >
                      {room.label}
                    </span>
                    <span className="font-mono text-xs text-fg-muted tabular-nums">
                      {activeCount}/{machines.length} đang chơi
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {machines.map((m) => (
                    <MachineCard
                      key={m.machine_id}
                      machine={m}
                      tick={tick}
                      highlighted={focusedCode.toUpperCase() === m.machine_code.toUpperCase()}
                      canOperate={can("operate")}
                      canManageMachines={can("manage_machines")}
                      onOpen={() => setOpenModalMachine(m)}
                      onCheckout={() => setCheckoutMachine(m)}
                      onCancel={() => cancelMutation.mutate(m.machine_id)}
                      onToggleMaintenance={(enabled) =>
                        maintenanceMutation.mutate({ machineId: m.machine_id, enabled })
                      }
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Open Session Modal */}
      <OpenSessionModal
        machine={openModalMachine}
        onClose={() => setOpenModalMachine(null)}
      />

      {/* Checkout Modal */}
      <CheckoutModal
        machine={checkoutMachine}
        onClose={() => setCheckoutMachine(null)}
      />
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  tone,
  progress,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: "cyan" | "sky" | "emerald" | "amber";
  progress?: number;
}) {
  const iconTone = {
    cyan: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-300 ring-cyan-500/20",
    sky: "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/20",
    emerald: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/20",
    amber: "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/20",
  }[tone];

  return (
    <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-medium text-fg-muted">{label}</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-fg tabular-nums">
            {value}
          </div>
        </div>
        <div className={cn("flex h-9 w-9 items-center justify-center rounded-xl ring-1", iconTone)}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
      <div className="mt-2.5 text-[11px] text-fg-subtle">{sub}</div>
      {progress !== undefined && (
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated">
          <div
            className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-sky-500 transition-all duration-500"
            style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
          />
        </div>
      )}
    </div>
  );
}

function MachineCard({
  machine,
  tick,
  highlighted,
  canOperate,
  canManageMachines,
  onOpen,
  onCheckout,
  onCancel,
  onToggleMaintenance,
}: {
  machine: Machine;
  tick: number;
  highlighted: boolean;
  canOperate: boolean;
  canManageMachines: boolean;
  onOpen: () => void;
  onCheckout: () => void;
  onCancel: () => void;
  onToggleMaintenance: (enabled: boolean) => void;
}) {
  const status = MACHINE_STATUS_META[machine.status] ?? MACHINE_STATUS_META.AVAILABLE;
  const room = ROOM_META[machine.room_type] ?? ROOM_META.STANDARD;
  const active = machine.active_session;
  const liveElapsed = active ? active.elapsed_seconds + tick : 0;
  const liveCost = active
    ? Math.max(active.estimated_cost, Math.ceil((liveElapsed / 3600) * machine.hourly_rate))
    : 0;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={cn(
        "group flex flex-col justify-between rounded-2xl border border-border bg-surface p-4 transition-all duration-200",
        status.cardAccent,
        highlighted && "ring-2 ring-cyan-400 ring-offset-2 ring-offset-bg",
      )}
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-base font-bold tracking-tight text-fg">
                {machine.machine_code}
              </span>
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold",
                  room.tone,
                )}
              >
                {room.short}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-fg-muted">{machine.name}</div>
          </div>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium",
              status.badge,
            )}
          >
            <span className={cn("h-1.5 w-1.5 rounded-full", status.dot)} />
            {status.label}
          </span>
        </div>

        {/* Active session telemetry vs idle rate */}
        {active ? (
          <div className="mt-4 space-y-2.5 rounded-xl border border-cyan-500/20 bg-cyan-500/[0.04] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-fg">
                <User className="h-3.5 w-3.5 shrink-0 text-cyan-500" />
                <span className="truncate">{active.session.customer_name}</span>
              </div>
              <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-300 tabular-nums">
                <Clock className="h-3 w-3" />
                {formatDuration(liveElapsed)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-border/70 pt-2 text-[11px]">
              <div>
                <div className="text-fg-subtle">Tạm tính giờ</div>
                <div className="font-mono font-semibold text-fg tabular-nums">
                  {formatVnd(liveCost)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-fg-subtle">Số dư ví</div>
                <div
                  className={cn(
                    "font-mono font-semibold tabular-nums",
                    active.projected_balance < 0
                      ? "text-rose-500"
                      : "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {formatVnd(active.account_balance)}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex items-center justify-between rounded-xl border border-border/80 bg-surface-elevated/50 px-3 py-2.5 text-xs">
            <span className="text-fg-muted">Đơn giá giờ chơi</span>
            <span className="font-mono font-semibold text-fg tabular-nums">
              {formatVnd(machine.hourly_rate)}/h
            </span>
          </div>
        )}
      </div>

      {/* Action Footer */}
      <div className="mt-4 flex items-center gap-2 pt-1">
        {machine.status === "AVAILABLE" && canOperate && (
          <Button variant="primary" size="sm" className="flex-1" onClick={onOpen}>
            <Play className="h-3.5 w-3.5 fill-current" />
            Mở máy
          </Button>
        )}
        {machine.status === "IN_USE" && canOperate && (
          <>
            <Button variant="primary" size="sm" className="flex-1" onClick={onCheckout}>
              <CreditCard className="h-3.5 w-3.5" />
              Thanh toán
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={onCancel}
              title="Hủy phiên đang chạy"
            >
              <Ban className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
        {machine.status === "AVAILABLE" && canManageMachines && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onToggleMaintenance(true)}
            title="Chuyển sang bảo trì"
          >
            <Wrench className="h-3.5 w-3.5" />
          </Button>
        )}
        {machine.status === "MAINTENANCE" && canManageMachines && (
          <Button
            variant="secondary"
            size="sm"
            className="flex-1"
            onClick={() => onToggleMaintenance(false)}
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            Hoàn tất bảo trì
          </Button>
        )}
      </div>
    </motion.div>
  );
}

function OpenSessionModal({
  machine,
  onClose,
}: {
  machine: Machine | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [customerSearch, setCustomerSearch] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);

  const customersQuery = useQuery({
    queryKey: ["customers", customerSearch],
    queryFn: () => api.customers.list(customerSearch),
    enabled: Boolean(machine),
  });

  const previewQuery = useQuery({
    queryKey: ["open-preview", machine?.machine_id, selectedCustomerId],
    queryFn: () => api.machines.previewOpen(machine!.machine_id, selectedCustomerId!),
    enabled: Boolean(machine && selectedCustomerId),
    retry: false,
  });

  const openMutation = useMutation({
    mutationFn: () => api.machines.openSession(machine!.machine_id, selectedCustomerId!),
    onSuccess: (res) => {
      toast.success(`Đã mở máy ${res.machine_code} cho ${res.customer_name}`);
      void queryClient.invalidateQueries({ queryKey: ["machines"] });
      setSelectedCustomerId(null);
      setCustomerSearch("");
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể mở máy");
    },
  });

  return (
    <Modal
      open={Boolean(machine)}
      onClose={onClose}
      title={machine ? `Mở phiên mới — ${machine.machine_code}` : "Mở máy"}
      subtitle={
        machine
          ? `${machine.name} • Đơn giá ${formatVnd(machine.hourly_rate)}/giờ`
          : undefined
      }
    >
      <div className="space-y-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
          <input
            value={customerSearch}
            onChange={(e) => setCustomerSearch(e.target.value)}
            placeholder="Tìm hội viên theo tên, SĐT hoặc username..."
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated/70 pl-9 pr-3 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
          />
        </div>

        <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-border bg-surface-elevated/40 p-2">
          {customersQuery.isLoading ? (
            <Skeleton className="h-24" />
          ) : (customersQuery.data ?? []).length === 0 ? (
            <div className="py-6 text-center text-xs text-fg-muted">
              Không tìm thấy hội viên phù hợp.
            </div>
          ) : (
            (customersQuery.data ?? []).map((c) => {
              const selected = selectedCustomerId === c.customer_id;
              return (
                <button
                  key={c.customer_id}
                  type="button"
                  onClick={() => setSelectedCustomerId(c.customer_id)}
                  className={cn(
                    "flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition cursor-pointer",
                    selected
                      ? "bg-cyan-500/15 ring-1 ring-cyan-500/40"
                      : "hover:bg-surface",
                  )}
                >
                  <div>
                    <div className="text-sm font-semibold text-fg">{c.full_name}</div>
                    <div className="font-mono text-[11px] text-fg-subtle">
                      @{c.username} • {c.phone}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {formatVnd(c.balance)}
                    </div>
                    <div className="text-[10px] text-fg-subtle">{c.account_status}</div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {previewQuery.data && (
          <div className="rounded-xl border border-border bg-surface-elevated/60 p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-fg-muted">Số dư khả dụng</span>
              <span className="font-mono font-semibold text-fg tabular-nums">
                {formatVnd(previewQuery.data.balance)}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between">
              <span className="text-fg-muted">Yêu cầu tối thiểu để mở máy</span>
              <span className="font-mono font-semibold text-fg tabular-nums">
                {formatVnd(previewQuery.data.minimum_balance)}
              </span>
            </div>
            {!previewQuery.data.can_open && (
              <div className="mt-2 rounded-lg bg-rose-500/12 px-2.5 py-1.5 text-rose-500">
                {previewQuery.data.blocked_reason ||
                  `Cần nạp thêm tối thiểu ${formatVnd(
                    Math.max(0, previewQuery.data.minimum_balance - previewQuery.data.balance),
                  )} để mở máy.`}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button
            variant="primary"
            disabled={
              !selectedCustomerId ||
              openMutation.isPending ||
              (previewQuery.data !== undefined && !previewQuery.data.can_open)
            }
            onClick={() => openMutation.mutate()}
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {openMutation.isPending ? "Đang mở máy..." : "Xác nhận mở máy"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function CheckoutModal({
  machine,
  onClose,
}: {
  machine: Machine | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<"CASH" | "TRANSFER">("CASH");

  const previewQuery = useQuery({
    queryKey: ["checkout-preview", machine?.machine_id],
    queryFn: () => api.machines.previewCheckout(machine!.machine_id),
    enabled: Boolean(machine),
  });

  const checkoutMutation = useMutation({
    mutationFn: () => {
      const settlement = previewQuery.data?.settlement_required ?? 0;
      return api.machines.checkout(machine!.machine_id, {
        settlement_amount: settlement,
        method: settlement > 0 ? method : null,
      });
    },
    onSuccess: (res) => {
      toast.success(`Thanh toán thành công — Hóa đơn ${res.invoice.invoice.invoice_code}`, {
        description: `Tổng tiền giờ: ${formatVnd(res.invoice.invoice.total_amount)}`,
      });
      void queryClient.invalidateQueries({ queryKey: ["machines"] });
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
      void queryClient.invalidateQueries({ queryKey: ["revenue"] });
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Thanh toán thất bại");
    },
  });

  const preview = previewQuery.data;

  return (
    <Modal
      open={Boolean(machine)}
      onClose={onClose}
      title={machine ? `Thanh toán phiên — ${machine.machine_code}` : "Thanh toán"}
      subtitle={machine?.active_session?.session.customer_name}
    >
      {previewQuery.isLoading || !preview ? (
        <div className="space-y-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-12" />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-2.5 rounded-2xl border border-border bg-surface-elevated/60 p-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-fg-muted">Thời gian sử dụng</span>
              <span className="font-mono font-semibold text-fg tabular-nums">
                {formatDuration(preview.elapsed_seconds)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-fg-muted">Tiền giờ phát sinh</span>
              <span className="font-mono text-base font-bold text-cyan-600 dark:text-cyan-300 tabular-nums">
                {formatVnd(preview.usage_cost)}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs">
              <span className="text-fg-muted">Số dư ví trước thanh toán</span>
              <span className="font-mono font-medium text-fg tabular-nums">
                {formatVnd(preview.balance_before)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-fg-muted">Trừ từ khuyến mãi (Bonus)</span>
              <span className="font-mono font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                -{formatVnd(preview.bonus_used)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-fg-muted">Số dư dự kiến sau phiên</span>
              <span className="font-mono font-semibold text-fg tabular-nums">
                {formatVnd(preview.projected_balance)}
              </span>
            </div>
          </div>

          {preview.settlement_required > 0 && (
            <div className="space-y-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                  <Wallet className="h-4 w-4" />
                  Cần thu thêm tại quầy
                </span>
                <span className="font-mono text-base font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                  {formatVnd(preview.settlement_required)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(["CASH", "TRANSFER"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMethod(m)}
                    className={cn(
                      "rounded-xl border py-2 text-xs font-semibold transition cursor-pointer",
                      method === m
                        ? "border-amber-500 bg-amber-500/20 text-fg"
                        : "border-border bg-surface text-fg-muted hover:text-fg",
                    )}
                  >
                    {m === "CASH" ? "Tiền mặt" : "Chuyển khoản"}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={onClose}>
              Hủy
            </Button>
            <Button
              variant="primary"
              disabled={checkoutMutation.isPending}
              onClick={() => checkoutMutation.mutate()}
            >
              <CreditCard className="h-3.5 w-3.5" />
              {checkoutMutation.isPending ? "Đang xử lý..." : "Xác nhận thanh toán"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
