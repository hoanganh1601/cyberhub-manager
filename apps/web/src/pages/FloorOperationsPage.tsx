import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  Box,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  LayoutGrid,
  Layers,
  Map as MapIcon,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  User,
  Wallet,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import type { Floor3DMachine, Machine } from "@cyberhub/api-contract";
import { FloorPlanView } from "@/components/FloorPlanView";
import { CyberHubFloor3DPanel } from "@/components/floor3d/CyberHubFloor3DPanel";
import { Button, Modal, Skeleton, VndInput } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  cn,
  formatDateTime,
  formatDuration,
  formatVnd,
  MACHINE_STATUS_META,
  ROOM_META,
} from "@/lib/utils";

const ROOM_ORDER = ["STANDARD", "VIP", "COUPLE", "SUPER_VIP"] as const;
type RoomType = (typeof ROOM_ORDER)[number];

export function FloorOperationsPage() {
  const { actor, can } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusedCode = searchParams.get("focus") ?? "";

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "IN_USE" | "AVAILABLE" | "MAINTENANCE">(
    "ALL",
  );
  const [roomFilter, setRoomFilter] = useState<string>("ALL");
  const [viewMode, setViewMode] = useState<"3d" | "floor" | "grouped" | "grid">("3d");
  const [tick, setTick] = useState(0);

  const [openModalMachine, setOpenModalMachine] = useState<Machine | null>(null);
  const [transferMachine, setTransferMachine] = useState<Machine | null>(null);
  const [checkoutMachine, setCheckoutMachine] = useState<Machine | null>(null);
  const [reserveTarget, setReserveTarget] = useState<Floor3DMachine | null>(null);
  const [configTarget, setConfigTarget] = useState<{ mode: "create" } | { mode: "edit"; machine: Machine } | null>(
    null,
  );

  const machinesQuery = useQuery({
    queryKey: ["machines", actor?.store_id],
    queryFn: () => api.machines.list(),
    refetchInterval: 30_000,
  });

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
  const allMachines = data?.items ?? [];
  const counts = data?.counts ?? {
    total: 0,
    available: 0,
    in_use: 0,
    maintenance: 0,
    online_customers: 0,
  };
  const utilization = counts.total > 0 ? Math.round((counts.in_use / counts.total) * 100) : 0;

  const filteredMachines = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allMachines.filter((m) => {
      if (statusFilter !== "ALL" && m.status !== statusFilter) return false;
      if (roomFilter !== "ALL" && m.room_type !== roomFilter) return false;
      if (!q) return true;
      return (
        m.machine_code.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        (m.active_session?.session.customer_name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [allMachines, search, statusFilter, roomFilter]);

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
        (ROOM_ORDER.indexOf(a as RoomType) === -1 ? 99 : ROOM_ORDER.indexOf(a as RoomType)) -
        (ROOM_ORDER.indexOf(b as RoomType) === -1 ? 99 : ROOM_ORDER.indexOf(b as RoomType)),
    );
  }, [filteredMachines]);

  const availableMachines = useMemo(
    () => allMachines.filter((m) => m.status === "AVAILABLE" && m.is_active),
    [allMachines],
  );

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium text-cyan-600 dark:text-cyan-400">
            <Activity className="h-4 w-4" />
            <span>{actor?.store_name}</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">
            Trung tâm điều hành dàn máy
          </h1>
          <p className="mt-1.5 text-sm text-fg-muted">
            Sơ đồ mặt bằng thời gian thực, mở máy, chuyển máy nhiều chặng giá, thanh toán hợp nhất
            và cấu hình phòng máy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {can("manage_machines") && (
            <Button
              variant="primary"
              size="md"
              onClick={() => setConfigTarget({ mode: "create" })}
            >
              <Plus className="h-4 w-4" />
              Thêm máy
            </Button>
          )}
          <Button
            variant="secondary"
            size="md"
            onClick={() => void machinesQuery.refetch()}
            disabled={machinesQuery.isFetching}
          >
            <RefreshCw className={cn("h-4 w-4", machinesQuery.isFetching && "animate-spin")} />
            Làm mới
          </Button>
          <div className="inline-flex rounded-xl border border-border bg-surface p-1">
            <button
              type="button"
              onClick={() => setViewMode("3d")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition cursor-pointer",
                viewMode === "3d"
                  ? "bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 shadow-xs ring-1 ring-cyan-500/30"
                  : "text-fg-muted hover:text-fg",
              )}
            >
              <Box className="h-4 w-4" />
              Mô hình 3D
            </button>
            <button
              type="button"
              onClick={() => setViewMode("floor")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition cursor-pointer",
                viewMode === "floor"
                  ? "bg-surface-elevated text-fg shadow-xs"
                  : "text-fg-muted hover:text-fg",
              )}
            >
              <MapIcon className="h-4 w-4" />
              Sơ đồ 2D
            </button>
            <button
              type="button"
              onClick={() => setViewMode("grouped")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition cursor-pointer",
                viewMode === "grouped"
                  ? "bg-surface-elevated text-fg shadow-xs"
                  : "text-fg-muted hover:text-fg",
              )}
            >
              <Layers className="h-4 w-4" />
              Theo khu
            </button>
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition cursor-pointer",
                viewMode === "grid"
                  ? "bg-surface-elevated text-fg shadow-xs"
                  : "text-fg-muted hover:text-fg",
              )}
            >
              <LayoutGrid className="h-4 w-4" />
              Lưới
            </button>
          </div>
        </div>
      </div>

      {/* KPI Tiles */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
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
          sub="Có thể mở hoặc chuyển máy"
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
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface/85 p-4 backdrop-blur-md lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 lg:max-w-sm">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Lọc theo mã máy hoặc tên khách..."
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated/75 pl-10 pr-3.5 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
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
                "rounded-xl px-3.5 py-2 text-sm font-medium transition cursor-pointer",
                statusFilter === key
                  ? "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 ring-1 ring-cyan-500/30"
                  : "text-fg-muted hover:bg-surface-elevated hover:text-fg",
              )}
            >
              {label}
            </button>
          ))}

          <div className="mx-1 hidden h-5 w-px bg-border sm:block" />

          <select
            value={roomFilter}
            onChange={(e) => setRoomFilter(e.target.value)}
            className="h-10 rounded-xl border border-border bg-surface-elevated px-3 text-sm font-medium text-fg focus:border-cyan-500 focus:outline-none cursor-pointer"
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

      {/* Main View */}
      {machinesQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-52 rounded-2xl" />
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
      ) : viewMode === "3d" ? (
        <CyberHubFloor3DPanel
          onStaffOpenMachine={(mid) => {
            const m = allMachines.find((x) => x.machine_id === mid);
            if (m) setOpenModalMachine(m);
          }}
          onStaffTransferMachine={(mid) => {
            const m = allMachines.find((x) => x.machine_id === mid);
            if (m) setTransferMachine(m);
          }}
          onStaffCheckoutMachine={(mid) => {
            const m = allMachines.find((x) => x.machine_id === mid);
            if (m) setCheckoutMachine(m);
          }}
          onStaffToggleMaintenance={(mid, enabled) =>
            maintenanceMutation.mutate({ machineId: mid, enabled })
          }
          onStaffReserveMachine={(m) => setReserveTarget(m)}
        />
      ) : viewMode === "floor" ? (
        <FloorPlanView
          groupedRooms={groupedByRoom}
          tick={tick}
          focusedCode={focusedCode}
          canOperate={can("operate")}
          canManageMachines={can("manage_machines")}
          onOpen={(m) => setOpenModalMachine(m)}
          onTransfer={(m) => setTransferMachine(m)}
          onCheckout={(m) => setCheckoutMachine(m)}
          onCancel={(m) => cancelMutation.mutate(m.machine_id)}
          onToggleMaintenance={(m, enabled) =>
            maintenanceMutation.mutate({ machineId: m.machine_id, enabled })
          }
          onConfigure={(m) => setConfigTarget({ mode: "edit", machine: m })}
        />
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
              onTransfer={() => setTransferMachine(m)}
              onCheckout={() => setCheckoutMachine(m)}
              onCancel={() => cancelMutation.mutate(m.machine_id)}
              onToggleMaintenance={(enabled) =>
                maintenanceMutation.mutate({ machineId: m.machine_id, enabled })
              }
              onConfigure={() => setConfigTarget({ mode: "edit", machine: m })}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-7">
          {groupedByRoom.map(([roomType, machines]) => {
            const room = ROOM_META[roomType] ?? ROOM_META.STANDARD;
            const activeCount = machines.filter((m) => m.status === "IN_USE").length;
            return (
              <section key={roomType} className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span
                      className={cn(
                        "rounded-xl border px-3 py-1.5 text-sm font-semibold",
                        room.tone,
                        room.border,
                      )}
                    >
                      {room.label}
                    </span>
                    <span className="font-mono text-sm text-fg-muted tabular-nums">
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
                      onTransfer={() => setTransferMachine(m)}
                      onCheckout={() => setCheckoutMachine(m)}
                      onCancel={() => cancelMutation.mutate(m.machine_id)}
                      onToggleMaintenance={(enabled) =>
                        maintenanceMutation.mutate({ machineId: m.machine_id, enabled })
                      }
                      onConfigure={() => setConfigTarget({ mode: "edit", machine: m })}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Modals */}
      <OpenSessionModal machine={openModalMachine} onClose={() => setOpenModalMachine(null)} />
      <TransferMachineModal
        source={transferMachine}
        availableMachines={availableMachines}
        onClose={() => setTransferMachine(null)}
      />
      <CheckoutModal machine={checkoutMachine} onClose={() => setCheckoutMachine(null)} />
      <MachineConfigModal target={configTarget} onClose={() => setConfigTarget(null)} />
      <StaffReserveSeatModal machine={reserveTarget} onClose={() => setReserveTarget(null)} />
    </div>
  );
}

function StaffReserveSeatModal({
  machine,
  onClose,
}: {
  machine: Floor3DMachine | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [holdMinutes, setHoldMinutes] = useState(15);
  const [note, setNote] = useState("");

  const customersQuery = useQuery({
    queryKey: ["customers", "reserve-picker", search],
    queryFn: () => api.customers.list(search.trim() || undefined),
    enabled: Boolean(machine),
  });

  const reserveMut = useMutation({
    mutationFn: () =>
      api.reservations.create({
        machine_id: machine!.machine_id,
        customer_id: customerId!,
        hold_minutes: holdMinutes,
        note: note.trim() || undefined,
      }),
    onSuccess: (res) => {
      const label =
        res.booking_scope === "ESPORT_ROOM"
          ? `bao trọn Sân khấu Esport 5v5 (${res.covered_machine_codes?.length ?? 10} máy)`
          : `giữ máy ${res.machine_code}`;
      toast.success(`Đã ${label} (${res.code}) cho ${res.customer_name ?? "hội viên"}`);
      void queryClient.invalidateQueries({ queryKey: ["floor-3d"] });
      void queryClient.invalidateQueries({ queryKey: ["reservations"] });
      void queryClient.invalidateQueries({ queryKey: ["machines"] });
      setCustomerId(null);
      setNote("");
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể đặt giữ chỗ hộ khách");
    },
  });

  return (
    <Modal
      open={Boolean(machine)}
      onClose={onClose}
      title={
        machine
          ? machine.booking_scope === "ESPORT_ROOM"
            ? `Bao trọn Sân khấu Esport 5v5 (${machine.bundle_seat_count ?? 10} máy)`
            : `Đặt giữ chỗ hộ khách · ${machine.machine_code}`
          : "Đặt giữ chỗ"
      }
    >
      {machine && (
        <div className="space-y-4 text-sm">
          <div className="flex items-center justify-between rounded-xl border border-border bg-surface-elevated/60 px-3.5 py-2.5 text-xs">
            <span className="text-fg-muted">
              {machine.booking_scope === "ESPORT_ROOM"
                ? `Bao trọn ${machine.bundle_seat_count ?? 10} máy (${machine.bundle_machine_codes?.[0] ?? "PC37"}–${machine.bundle_machine_codes?.[machine.bundle_machine_codes.length - 1] ?? "PC46"})`
                : `${machine.machine_code} · ${ROOM_META[machine.room_type]?.label ?? machine.room_type}`}
            </span>
            <strong className="font-mono text-cyan-500">
              Cọc trọn gói: {formatVnd(machine.recommended_deposit)}
            </strong>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-fg-muted">Chọn hội viên đặt chỗ</label>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên, username hoặc mã hội viên..."
              className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
            />
            <div className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-border p-1.5">
              {(customersQuery.data ?? []).slice(0, 12).map((c) => (
                <button
                  key={c.customer_id}
                  type="button"
                  onClick={() => setCustomerId(c.customer_id)}
                  className={cn(
                    "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition cursor-pointer",
                    customerId === c.customer_id
                      ? "bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 ring-1 ring-cyan-500/35"
                      : "hover:bg-surface-elevated text-fg",
                  )}
                >
                  <span className="font-semibold">{c.full_name} ({c.username})</span>
                  <span className="font-mono text-fg-muted">{formatVnd(c.balance)}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-fg-muted">Thời gian giữ máy (tối đa 15 phút)</div>
            <div className="grid grid-cols-3 gap-2">
              {[5, 10, 15].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setHoldMinutes(m)}
                  className={cn(
                    "rounded-xl border py-2 font-mono text-xs font-semibold cursor-pointer",
                    holdMinutes === m
                      ? "border-cyan-500 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300"
                      : "border-border bg-surface text-fg-muted",
                  )}
                >
                  Giữ {m} phút
                </button>
              ))}
            </div>
          </div>

          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ghi chú (VD: Giải đấu VIP, hẹn 20:00)..."
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
          />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Hủy
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!customerId || reserveMut.isPending}
              onClick={() => reserveMut.mutate()}
            >
              <CalendarClock className="h-4 w-4" />
              Xác nhận giữ chỗ
            </Button>
          </div>
        </div>
      )}
    </Modal>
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
    <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-medium text-fg-muted">{label}</div>
          <div className="mt-2 font-mono text-3xl font-bold tracking-tight text-fg tabular-nums">
            {value}
          </div>
        </div>
        <div className={cn("flex h-10 w-10 items-center justify-center rounded-xl ring-1", iconTone)}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
      <div className="mt-2.5 text-xs text-fg-subtle">{sub}</div>
      {progress !== undefined && (
        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-elevated">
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
  onTransfer,
  onCheckout,
  onCancel,
  onToggleMaintenance,
  onConfigure,
}: {
  machine: Machine;
  tick: number;
  highlighted: boolean;
  canOperate: boolean;
  canManageMachines: boolean;
  onOpen: () => void;
  onTransfer: () => void;
  onCheckout: () => void;
  onCancel: () => void;
  onToggleMaintenance: (enabled: boolean) => void;
  onConfigure: () => void;
}) {
  const status = MACHINE_STATUS_META[machine.status] ?? MACHINE_STATUS_META.AVAILABLE;
  const room = ROOM_META[machine.room_type] ?? ROOM_META.STANDARD;
  const active = machine.active_session;
  const liveElapsed = active ? active.elapsed_seconds + tick : 0;
  const lowTime =
    Boolean(active) &&
    (active!.estimated_remaining_minutes < 15 || active!.projected_balance <= 0);
  const liveCost = active
    ? active.estimated_cost + Math.floor((tick / 3600) * active.session.hourly_rate)
    : 0;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={cn(
        "group flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 transition-all duration-200",
        status.cardAccent,
        lowTime && "border-rose-500/45 shadow-[0_0_24px_-12px_rgba(244,63,94,0.45)]",
        highlighted && "ring-2 ring-cyan-400 ring-offset-2 ring-offset-bg",
      )}
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-lg font-bold tracking-tight text-fg">
                {machine.machine_code}
              </span>
              <span
                className={cn(
                  "rounded-md px-2 py-0.5 font-mono text-xs font-semibold",
                  room.tone,
                )}
              >
                {room.short}
              </span>
            </div>
            <div className="mt-0.5 text-sm text-fg-muted">{machine.name}</div>
          </div>

          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
                status.badge,
              )}
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", status.dot)} />
              {status.label}
            </span>
            {canManageMachines && (
              <button
                type="button"
                onClick={onConfigure}
                title="Cấu hình máy"
                className="rounded-lg p-1.5 text-fg-subtle opacity-60 transition hover:bg-surface-elevated hover:text-fg group-hover:opacity-100 cursor-pointer"
              >
                <Settings2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Active session telemetry vs idle rate */}
        {active ? (
          <div className="mt-4 space-y-3 rounded-xl border border-cyan-500/20 bg-cyan-500/[0.04] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg">
                <User className="h-4 w-4 shrink-0 text-cyan-500" />
                <span className="truncate">{active.session.customer_name}</span>
              </div>
              <span className="inline-flex items-center gap-1 font-mono text-sm font-semibold text-cyan-600 dark:text-cyan-300 tabular-nums">
                <Clock className="h-3.5 w-3.5" />
                {formatDuration(liveElapsed)}
              </span>
            </div>

            {lowTime && (
              <div className="flex items-center gap-1.5 rounded-lg bg-rose-500/12 px-2.5 py-1 text-xs font-semibold text-rose-500">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Còn dưới 15 phút ({active.estimated_remaining_minutes}p)
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 border-t border-border/70 pt-2.5 text-xs">
              <div>
                <div className="flex items-center gap-1 text-fg-subtle">
                  <span>Tạm tính giờ</span>
                  {active.segments_count > 0 && (
                    <span className="rounded bg-cyan-500/15 px-1 font-mono text-xs text-cyan-500">
                      {active.segments_count + 1} chặng
                    </span>
                  )}
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-fg tabular-nums">
                  {formatVnd(liveCost)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-fg-subtle">Số dư ví</div>
                <div
                  className={cn(
                    "mt-0.5 font-mono text-sm font-semibold tabular-nums",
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
          <div className="mt-4 flex items-center justify-between rounded-xl border border-border/80 bg-surface-elevated/50 px-3.5 py-3 text-sm">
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
          <Button variant="primary" size="md" className="flex-1" onClick={onOpen}>
            <Play className="h-3.5 w-3.5 fill-current" />
            Mở máy
          </Button>
        )}
        {machine.status === "IN_USE" && canOperate && (
          <>
            <Button variant="primary" size="md" className="flex-1" onClick={onCheckout}>
              <CreditCard className="h-4 w-4" />
              Thanh toán
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={onTransfer}
              title="Chuyển máy (giữ nguyên chặng giá cũ)"
            >
              <ArrowRightLeft className="h-4 w-4 text-cyan-500" />
            </Button>
            <Button
              variant="danger"
              size="md"
              onClick={onCancel}
              title="Hủy phiên đang chạy"
            >
              <Ban className="h-4 w-4" />
            </Button>
          </>
        )}
        {machine.status === "AVAILABLE" && canManageMachines && (
          <Button
            variant="ghost"
            size="md"
            onClick={() => onToggleMaintenance(true)}
            title="Chuyển sang bảo trì"
          >
            <Wrench className="h-4 w-4" />
          </Button>
        )}
        {machine.status === "MAINTENANCE" && canManageMachines && (
          <Button
            variant="secondary"
            size="md"
            className="flex-1"
            onClick={() => onToggleMaintenance(false)}
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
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
                    selected ? "bg-cyan-500/15 ring-1 ring-cyan-500/40" : "hover:bg-surface",
                  )}
                >
                  <div>
                    <div className="text-sm font-semibold text-fg">{c.full_name}</div>
                    <div className="font-mono text-xs text-fg-subtle">
                      @{c.username} • {c.phone}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-sm font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {formatVnd(c.balance)}
                    </div>
                    <div className="text-xs text-fg-subtle">{c.account_status}</div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {previewQuery.data && (
          <div className="rounded-xl border border-border bg-surface-elevated/60 p-3.5 text-sm">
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
              <div className="mt-2 rounded-lg bg-rose-500/12 px-3 py-2 text-xs font-medium text-rose-500">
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

function TransferMachineModal({
  source,
  availableMachines,
  onClose,
}: {
  source: Machine | null;
  availableMachines: Machine[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [targetId, setTargetId] = useState<number | null>(null);

  const transferMutation = useMutation({
    mutationFn: () => api.machines.transfer(source!.machine_id, targetId!),
    onSuccess: (res) => {
      toast.success(`Đã chuyển phiên ${res.from_machine_code} → ${res.to_machine_code}`, {
        description: `Đã chốt chặng ${res.from_machine_code}: ${formatVnd(res.closed_segment.segment_cost)}`,
      });
      void queryClient.invalidateQueries({ queryKey: ["machines"] });
      setTargetId(null);
      onClose();
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể chuyển máy"),
  });

  const targetMachine = availableMachines.find((m) => m.machine_id === targetId) ?? null;

  return (
    <Modal
      open={Boolean(source)}
      onClose={onClose}
      title={source ? `Chuyển máy từ ${source.machine_code}` : "Chuyển máy"}
      subtitle={
        source?.active_session
          ? `Khách hàng: ${source.active_session.session.customer_name} • Giá chặng cũ ${formatVnd(source.active_session.session.hourly_rate)}/h`
          : undefined
      }
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] px-4 py-3 text-xs text-fg-muted">
          Hệ thống tự động <strong className="text-fg">chốt snapshot giá chặng cũ</strong> vào bảng{" "}
          <code className="font-mono text-cyan-500">session_segments</code> và áp dụng đơn giá của
          máy mới từ thời điểm chuyển.
        </div>

        <div className="max-h-64 grid grid-cols-2 gap-2 overflow-y-auto rounded-xl border border-border bg-surface-elevated/40 p-2.5">
          {availableMachines.length === 0 ? (
            <div className="col-span-2 py-8 text-center text-sm text-fg-muted">
              Hiện không còn máy trống nào để chuyển sang.
            </div>
          ) : (
            availableMachines.map((m) => {
              const room = ROOM_META[m.room_type] ?? ROOM_META.STANDARD;
              const selected = targetId === m.machine_id;
              return (
                <button
                  key={m.machine_id}
                  type="button"
                  onClick={() => setTargetId(m.machine_id)}
                  className={cn(
                    "flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition cursor-pointer",
                    selected
                      ? "border-cyan-500 bg-cyan-500/15"
                      : "border-border bg-surface hover:border-border-strong",
                  )}
                >
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-sm font-bold text-fg">{m.machine_code}</span>
                      <span className={cn("rounded px-1.5 py-0.5 font-mono text-xs", room.tone)}>
                        {room.short}
                      </span>
                    </div>
                    <div className="text-xs text-fg-muted">{m.name}</div>
                  </div>
                  <span className="font-mono text-xs font-semibold text-fg tabular-nums">
                    {Math.round(m.hourly_rate / 1000)}k/h
                  </span>
                </button>
              );
            })
          )}
        </div>

        {source && targetMachine && (
          <div className="flex items-center justify-between rounded-xl border border-border bg-surface-elevated/70 px-4 py-3 text-sm">
            <span className="font-mono font-semibold text-fg">
              {source.machine_code} ({Math.round(source.hourly_rate / 1000)}k/h)
            </span>
            <ArrowRightLeft className="h-4 w-4 text-cyan-500" />
            <span className="font-mono font-bold text-cyan-600 dark:text-cyan-300">
              {targetMachine.machine_code} ({Math.round(targetMachine.hourly_rate / 1000)}k/h)
            </span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Hủy
          </Button>
          <Button
            variant="primary"
            disabled={!targetId || transferMutation.isPending}
            onClick={() => transferMutation.mutate()}
          >
            <ArrowRightLeft className="h-4 w-4" />
            {transferMutation.isPending ? "Đang chuyển..." : "Xác nhận chuyển máy"}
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
  const blockedByPos = preview ? !preview.can_checkout : false;

  return (
    <Modal
      open={Boolean(machine)}
      onClose={onClose}
      title={machine ? `Thanh toán hợp nhất — ${machine.machine_code}` : "Thanh toán"}
      subtitle={machine?.active_session?.session.customer_name}
      maxWidthClass="max-w-xl"
    >
      {previewQuery.isLoading || !preview ? (
        <div className="space-y-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-12" />
        </div>
      ) : (
        <div className="space-y-4">
          {/* Unified Checkout POS Guard alert */}
          {blockedByPos && (
            <div className="space-y-2 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs">
              <div className="flex items-center gap-2 text-sm font-bold text-rose-500">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Chặn thanh toán: còn đơn đồ ăn / nước chưa tất toán
              </div>
              <p className="text-fg-muted">{preview.blocked_reason}</p>
              <div className="space-y-1 pt-1">
                {(preview.unsettled_pos_orders ?? []).map((ord) => (
                  <div
                    key={ord.order_id}
                    className="flex items-center justify-between rounded-lg bg-surface/80 px-3 py-1.5 font-mono"
                  >
                    <span className="text-fg">
                      {ord.order_code} ({ord.status})
                    </span>
                    <span className="font-bold text-rose-500 tabular-nums">
                      {formatVnd(ord.total_amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Multi-segment breakdown if transferred */}
          {(preview.segments ?? []).length > 1 && (
            <div className="space-y-2 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.05] p-4 text-xs">
              <div className="flex items-center justify-between font-semibold text-fg">
                <span className="inline-flex items-center gap-1.5">
                  <ArrowRightLeft className="h-3.5 w-3.5 text-cyan-500" />
                  Chi tiết nhiều chặng chuyển máy
                </span>
                <span className="font-mono text-fg-muted">
                  {(preview.segments ?? []).length} chặng
                </span>
              </div>
              <div className="space-y-1.5">
                {(preview.segments ?? []).map((seg) => (
                  <div
                    key={seg.seq_no}
                    className="flex items-center justify-between rounded-xl bg-surface/80 px-3 py-2"
                  >
                    <div>
                      <span className="font-mono font-bold text-fg">
                        #{seg.seq_no} {seg.machine_code}
                      </span>
                      <span className="ml-2 text-fg-muted">
                        {seg.billed_minutes} phút × {formatVnd(seg.hourly_rate)}/h
                      </span>
                      <div className="font-mono text-xs text-fg-subtle">
                        {formatDateTime(seg.started_at)} → {formatDateTime(seg.ended_at)}
                      </div>
                    </div>
                    <span className="font-mono font-bold text-fg tabular-nums">
                      {formatVnd(seg.segment_cost)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2.5 rounded-2xl border border-border bg-surface-elevated/60 p-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-fg-muted">Tổng thời gian sử dụng</span>
              <span className="font-mono font-semibold text-fg tabular-nums">
                {formatDuration(preview.elapsed_seconds)} ({preview.billed_minutes} phút)
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-fg-muted">Tổng tiền giờ</span>
              <span className="font-mono text-lg font-bold text-cyan-600 dark:text-cyan-300 tabular-nums">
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
                <span className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 dark:text-amber-300">
                  <Wallet className="h-4 w-4" />
                  Cần thu thêm tại quầy
                </span>
                <span className="font-mono text-lg font-bold text-amber-700 dark:text-amber-300 tabular-nums">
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
                      "rounded-xl border py-2.5 text-sm font-semibold transition cursor-pointer",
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
              Đóng
            </Button>
            <Button
              variant="primary"
              disabled={blockedByPos || checkoutMutation.isPending}
              onClick={() => checkoutMutation.mutate()}
            >
              <CreditCard className="h-4 w-4" />
              {checkoutMutation.isPending ? "Đang xử lý..." : "Xác nhận thanh toán"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function MachineConfigModal({
  target,
  onClose,
}: {
  target: { mode: "create" } | { mode: "edit"; machine: Machine } | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const isEdit = target?.mode === "edit";
  const editing = target?.mode === "edit" ? target.machine : null;

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [hourlyRate, setHourlyRate] = useState(15000);
  const [roomType, setRoomType] = useState<RoomType>("STANDARD");

  useEffect(() => {
    if (!target) return;
    if (target.mode === "edit") {
      setCode(target.machine.machine_code);
      setName(target.machine.name);
      setHourlyRate(target.machine.hourly_rate);
      setRoomType((target.machine.room_type as RoomType) || "STANDARD");
    } else {
      setCode("");
      setName("");
      setHourlyRate(15000);
      setRoomType("STANDARD");
    }
  }, [target]);

  const saveMutation = useMutation({
    mutationFn: () =>
      isEdit && editing
        ? api.machines.update(editing.machine_id, {
            name: name.trim(),
            hourly_rate: hourlyRate,
            room_type: editing.status === "IN_USE" ? undefined : roomType,
          })
        : api.machines.create({
            code: code.trim().toUpperCase(),
            name: name.trim(),
            hourly_rate: hourlyRate,
            room_type: roomType,
          }),
    onSuccess: (res) => {
      toast.success(isEdit ? `Đã cập nhật máy ${res.machine_code}` : `Đã thêm máy ${res.machine_code}`);
      void queryClient.invalidateQueries({ queryKey: ["machines"] });
      onClose();
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu cấu hình máy"),
  });

  const archiveMutation = useMutation({
    mutationFn: () => api.machines.archive(editing!.machine_id),
    onSuccess: (res) => {
      toast.success(
        res.action === "DELETED" ? "Đã xóa máy chưa có lịch sử" : "Đã lưu trữ ngừng sử dụng máy",
      );
      void queryClient.invalidateQueries({ queryKey: ["machines"] });
      onClose();
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể ngừng sử dụng máy"),
  });

  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title={isEdit && editing ? `Cấu hình máy ${editing.machine_code}` : "Thêm máy trạm mới"}
      subtitle="Đổi đơn giá không làm ảnh hưởng phiên đang chạy (giữ nguyên giá snapshot)."
    >
      <div className="space-y-4">
        {!isEdit && (
          <div>
            <label className="mb-1.5 block text-sm font-medium text-fg">Mã máy</label>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="VD: PC21"
              className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 font-mono text-sm text-fg focus:border-cyan-500 focus:outline-none"
            />
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-sm font-medium text-fg">Tên hiển thị</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="VD: Máy VIP 21 — RTX 4070"
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 text-sm text-fg focus:border-cyan-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-fg">Đơn giá (VND/giờ)</label>
            <VndInput
              value={hourlyRate || ""}
              onValueChange={(raw) => setHourlyRate(Number(raw) || 0)}
              placeholder="15.000"
              className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 font-mono text-sm font-semibold text-fg focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-fg">Khu phòng</label>
            <select
              value={roomType}
              disabled={editing?.status === "IN_USE"}
              onChange={(e) => setRoomType(e.target.value as RoomType)}
              className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3 text-sm text-fg disabled:opacity-50 focus:border-cyan-500 focus:outline-none cursor-pointer"
            >
              {ROOM_ORDER.map((r) => (
                <option key={r} value={r}>
                  {ROOM_META[r]?.label ?? r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          {isEdit && editing && editing.status !== "IN_USE" ? (
            <Button
              variant="danger"
              size="md"
              disabled={archiveMutation.isPending}
              onClick={() => archiveMutation.mutate()}
            >
              <Trash2 className="h-4 w-4" />
              Ngừng dùng / Xóa
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Đóng
            </Button>
            <Button
              variant="primary"
              disabled={
                saveMutation.isPending || !name.trim() || (!isEdit && !code.trim()) || hourlyRate < 1000
              }
              onClick={() => saveMutation.mutate()}
            >
              {saveMutation.isPending ? "Đang lưu..." : "Lưu cấu hình"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
