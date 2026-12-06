import { useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  CheckCircle2,
  Clock,
  CreditCard,
  Monitor,
  Play,
  Settings2,
  User,
  Wrench,
} from "lucide-react";
import type { Machine } from "@cyberhub/api-contract";
import { Button } from "@/components/ui";
import { cn, formatDuration, formatVnd, MACHINE_STATUS_META, ROOM_META } from "@/lib/utils";

interface FloorPlanViewProps {
  groupedRooms: [string, Machine[]][];
  tick: number;
  focusedCode: string;
  canOperate: boolean;
  canManageMachines: boolean;
  onOpen: (m: Machine) => void;
  onTransfer: (m: Machine) => void;
  onCheckout: (m: Machine) => void;
  onCancel: (m: Machine) => void;
  onToggleMaintenance: (m: Machine, enabled: boolean) => void;
  onConfigure: (m: Machine) => void;
}

export function FloorPlanView({
  groupedRooms,
  tick,
  focusedCode,
  canOperate,
  canManageMachines,
  onOpen,
  onTransfer,
  onCheckout,
  onCancel,
  onToggleMaintenance,
  onConfigure,
}: FloorPlanViewProps) {
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const allMachines = groupedRooms.flatMap(([, list]) => list);
  const selected =
    allMachines.find((m) => m.machine_id === selectedId) ??
    allMachines.find((m) => focusedCode && m.machine_code.toUpperCase() === focusedCode.toUpperCase()) ??
    allMachines.find((m) => m.status === "IN_USE") ??
    allMachines[0] ??
    null;

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* Blueprint zones canvas (8 cols) */}
      <div className="space-y-5 xl:col-span-8">
        {/* Legend */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface/80 px-4 py-3 text-xs text-fg-muted">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
              Sẵn sàng
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 animate-pulse" />
              Đang chơi
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-ping" />
              Cảnh báo &lt; 15 phút
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
              Bảo trì
            </span>
          </div>
          <span className="font-mono text-xs text-fg-subtle">
            Nhấn vào từng vị trí máy để điều khiển nhanh
          </span>
        </div>

        <div className="ch-dot-grid space-y-5 rounded-3xl border border-border-strong bg-surface/65 p-5">
          {groupedRooms.map(([roomType, machines]) => {
            const room = ROOM_META[roomType] ?? ROOM_META.STANDARD;
            const inUse = machines.filter((m) => m.status === "IN_USE").length;
            const gridCols =
              roomType === "COUPLE"
                ? "grid-cols-2 sm:grid-cols-3"
                : roomType === "SUPER_VIP"
                  ? "grid-cols-2 sm:grid-cols-4 lg:grid-cols-5"
                  : "grid-cols-2 sm:grid-cols-4";

            return (
              <div
                key={roomType}
                className={cn(
                  "rounded-2xl border bg-surface/90 p-4 backdrop-blur-md",
                  room.border,
                )}
              >
                <div className="mb-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className={cn("rounded-lg px-2.5 py-1 text-xs font-bold", room.tone)}>
                      {room.label}
                    </span>
                    <span className="font-mono text-xs text-fg-muted tabular-nums">
                      {inUse}/{machines.length} đang chơi
                    </span>
                  </div>
                  <div className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-elevated">
                    <div
                      className="h-full rounded-full bg-cyan-400 transition-all"
                      style={{
                        width: `${machines.length ? Math.round((inUse / machines.length) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>

                <div className={cn("grid gap-2.5", gridCols)}>
                  {machines.map((m) => {
                    const active = m.active_session;
                    const isSelected = selected?.machine_id === m.machine_id;
                    const lowTime =
                      Boolean(active) &&
                      (active!.estimated_remaining_minutes < 15 || active!.projected_balance <= 0);
                    const liveElapsed = active ? active.elapsed_seconds + tick : 0;

                    return (
                      <motion.button
                        key={m.machine_id}
                        type="button"
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.985 }}
                        onClick={() => setSelectedId(m.machine_id)}
                        className={cn(
                          "relative flex flex-col justify-between rounded-xl border p-3 text-left transition cursor-pointer",
                          m.status === "IN_USE" &&
                            !lowTime &&
                            "border-cyan-500/40 bg-cyan-500/[0.08]",
                          m.status === "IN_USE" &&
                            lowTime &&
                            "border-rose-500/55 bg-rose-500/[0.10]",
                          m.status === "AVAILABLE" &&
                            "border-emerald-500/25 bg-emerald-500/[0.04] hover:border-emerald-500/45",
                          m.status === "MAINTENANCE" &&
                            "border-amber-500/35 bg-amber-500/[0.06] opacity-80",
                          isSelected && "ring-2 ring-cyan-400 ring-offset-2 ring-offset-bg",
                        )}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-mono text-sm font-bold text-fg">
                            {m.machine_code}
                          </span>
                          <span
                            className={cn(
                              "h-2 w-2 rounded-full",
                              lowTime
                                ? "bg-rose-500 animate-ping"
                                : MACHINE_STATUS_META[m.status]?.dot ?? "bg-slate-400",
                            )}
                          />
                        </div>

                        {active ? (
                          <div className="mt-2 space-y-1">
                            <div className="truncate text-xs font-semibold text-fg">
                              {active.session.customer_name}
                            </div>
                            <div className="flex items-center justify-between font-mono text-xs tabular-nums">
                              <span className="text-cyan-600 dark:text-cyan-300">
                                {formatDuration(liveElapsed)}
                              </span>
                              {lowTime ? (
                                <span className="font-semibold text-rose-500">
                                  &lt;15p
                                </span>
                              ) : (
                                <span className="text-fg-subtle">
                                  ~{active.estimated_remaining_minutes}p
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="mt-2 space-y-0.5">
                            <div className="truncate text-[11px] text-fg-subtle">{m.name}</div>
                            <div className="flex items-center justify-between text-xs text-fg-muted">
                              <span>{m.status === "MAINTENANCE" ? "Bảo trì" : "Trống"}</span>
                              <span className="font-mono tabular-nums">
                                {Math.round(m.hourly_rate / 1000)}k/h
                              </span>
                            </div>
                          </div>
                        )}
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right sticky Station Inspector Drawer (4 cols) */}
      <div className="xl:col-span-4">
        {selected ? (
          <div className="sticky top-20 rounded-3xl border border-border-strong bg-surface p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-2xl font-extrabold text-fg">
                    {selected.machine_code}
                  </span>
                  <span
                    className={cn(
                      "rounded-lg px-2 py-0.5 font-mono text-xs font-semibold",
                      (ROOM_META[selected.room_type] ?? ROOM_META.STANDARD).tone,
                    )}
                  >
                    {(ROOM_META[selected.room_type] ?? ROOM_META.STANDARD).label}
                  </span>
                </div>
                <p className="mt-1 text-sm text-fg-muted">{selected.name}</p>
              </div>
              {canManageMachines && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onConfigure(selected)}
                  title="Cấu hình máy & giá phòng"
                >
                  <Settings2 className="h-4 w-4" />
                </Button>
              )}
            </div>

            <div className="mt-5 flex items-center justify-between rounded-2xl border border-border bg-surface-elevated/60 px-4 py-3 text-sm">
              <span className="text-fg-muted">Trạng thái</span>
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold",
                  (MACHINE_STATUS_META[selected.status] ?? MACHINE_STATUS_META.AVAILABLE).badge,
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    (MACHINE_STATUS_META[selected.status] ?? MACHINE_STATUS_META.AVAILABLE).dot,
                  )}
                />
                {(MACHINE_STATUS_META[selected.status] ?? MACHINE_STATUS_META.AVAILABLE).label}
              </span>
            </div>

            <div className="mt-3 flex items-center justify-between rounded-2xl border border-border bg-surface-elevated/60 px-4 py-3 text-sm">
              <span className="text-fg-muted">Đơn giá giờ</span>
              <span className="font-mono font-bold text-fg tabular-nums">
                {formatVnd(selected.hourly_rate)}/giờ
              </span>
            </div>

            {selected.active_session ? (
              <div className="mt-4 space-y-3 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.05] p-4">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm font-bold text-fg">
                    <User className="h-4 w-4 text-cyan-500" />
                    {selected.active_session.session.customer_name}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300 tabular-nums">
                    <Clock className="h-4 w-4" />
                    {formatDuration(selected.active_session.elapsed_seconds + tick)}
                  </span>
                </div>

                {(selected.active_session.estimated_remaining_minutes < 15 ||
                  selected.active_session.projected_balance <= 0) && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-2 text-xs font-semibold text-rose-500">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Cảnh báo: Khách còn dưới 15 phút hoặc sắp hết số dư ví!
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 border-t border-border/70 pt-3 text-xs">
                  <div>
                    <div className="text-fg-subtle">Tạm tính hiện tại</div>
                    <div className="mt-1 font-mono text-base font-bold text-fg tabular-nums">
                      {formatVnd(selected.active_session.estimated_cost)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-fg-subtle">Số dư ví</div>
                    <div className="mt-1 font-mono text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {formatVnd(selected.active_session.account_balance)}
                    </div>
                  </div>
                </div>

                {selected.active_session.segments_count > 0 && (
                  <div className="flex items-center justify-between rounded-xl bg-surface-elevated/80 px-3 py-2 text-xs text-fg-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <ArrowRightLeft className="h-3.5 w-3.5 text-cyan-500" />
                      Đã chuyển máy
                    </span>
                    <span className="font-mono font-semibold text-fg">
                      {selected.active_session.segments_count + 1} chặng giá
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-4 flex flex-col items-center justify-center rounded-2xl border border-dashed border-border-strong py-8 text-center text-sm text-fg-muted">
                <Monitor className="mb-2 h-7 w-7 text-fg-subtle" />
                {selected.status === "MAINTENANCE"
                  ? "Máy đang tạm khóa bảo trì"
                  : "Trạm máy sẵn sàng đón khách"}
              </div>
            )}

            {/* Quick inspector actions */}
            <div className="mt-5 space-y-2.5">
              {selected.status === "AVAILABLE" && canOperate && (
                <Button variant="primary" size="lg" className="w-full" onClick={() => onOpen(selected)}>
                  <Play className="h-4 w-4 fill-current" />
                  Mở máy ngay
                </Button>
              )}
              {selected.status === "IN_USE" && canOperate && (
                <>
                  <Button
                    variant="primary"
                    size="lg"
                    className="w-full"
                    onClick={() => onCheckout(selected)}
                  >
                    <CreditCard className="h-4 w-4" />
                    Thanh toán phiên
                  </Button>
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="secondary" size="md" onClick={() => onTransfer(selected)}>
                      <ArrowRightLeft className="h-4 w-4 text-cyan-500" />
                      Chuyển máy
                    </Button>
                    <Button variant="danger" size="md" onClick={() => onCancel(selected)}>
                      <Ban className="h-4 w-4" />
                      Hủy phiên
                    </Button>
                  </div>
                </>
              )}
              {selected.status === "AVAILABLE" && canManageMachines && (
                <Button
                  variant="secondary"
                  size="md"
                  className="w-full"
                  onClick={() => onToggleMaintenance(selected, true)}
                >
                  <Wrench className="h-4 w-4 text-amber-500" />
                  Đưa vào bảo trì
                </Button>
              )}
              {selected.status === "MAINTENANCE" && canManageMachines && (
                <Button
                  variant="secondary"
                  size="lg"
                  className="w-full"
                  onClick={() => onToggleMaintenance(selected, false)}
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  Hoàn tất bảo trì
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
