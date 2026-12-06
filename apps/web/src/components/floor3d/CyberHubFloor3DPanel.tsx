import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cpu,
  CreditCard,
  Crosshair,
  Monitor,
  PanelRightOpen,
  Play,
  QrCode,
  ShieldCheck,
  Wallet,
  Wrench,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type {
  Floor3DMachine,
  PaymentIntentDTO,
  SeatReservationDTO,
} from "@cyberhub/api-contract";
import { Button, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { cn, formatVnd, ROOM_META } from "@/lib/utils";
import { CyberHubArena3D, type Floor3DSelection } from "./CyberHubArena3D";

const ZONE_IMAGE: Record<string, string> = {
  STANDARD: "/zones/standard.jpg",
  VIP: "/zones/vip.jpg",
  COUPLE: "/zones/couple.jpg",
  SUPER_VIP: "/zones/super-vip.jpg",
  ESPORT_STAGE: "/zones/esport-stage.jpg",
  STREAMER_STUDIO: "/zones/streamer-studio.jpg",
  KITCHEN: "/zones/kitchen.jpg",
  INVENTORY: "/zones/inventory.jpg",
  RECEPTION: "/zones/vip.jpg",
};

interface ShowcaseRoomCard {
  key: string;
  preset: string;
  label: string;
  image: string;
  tagline: string;
  filter: (m: Floor3DMachine) => boolean;
}

const SHOWCASE_CARDS: ShowcaseRoomCard[] = [
  {
    key: "STANDARD",
    preset: "STANDARD",
    label: "Tiêu Chuẩn & FPS Pro",
    image: "/zones/standard.jpg",
    tagline: "RTX 4060 180Hz & RTX 4060 Ti 16GB · 240Hz Rapid-Trigger",
    filter: (m) => m.room_type === "STANDARD",
  },
  {
    key: "VIP",
    preset: "VIP",
    label: "VIP Suites · OLED & 360Hz",
    image: "/zones/vip.jpg",
    tagline: "3 phòng kính · RTX 4070S / RTX 5070 OLED / RTX 5070 Ti 360Hz",
    filter: (m) => m.room_type === "VIP",
  },
  {
    key: "COUPLE",
    preset: "COUPLE",
    label: "Couple Cabin & 4K Cinema",
    image: "/zones/couple.jpg",
    tagline: "3 Cabin đôi cách âm · RTX 5070 Ti · 32\" 4K OLED & Sofa đôi",
    filter: (m) => m.room_type === "COUPLE",
  },
  {
    key: "SUPER_VIP_SUITE",
    preset: "SUPER_VIP",
    label: "Super VIP Executive Suite",
    image: "/zones/super-vip.jpg",
    tagline: "Ryzen 7 9800X3D · RTX 4080 Super · ZOWIE 400Hz & Sofa Lounge",
    filter: (m) => m.room_type === "SUPER_VIP" && m.sub_zone !== "ESPORT_STAGE" && m.sub_zone !== "STREAMER_STUDIO",
  },
  {
    key: "ESPORT_STAGE",
    preset: "ESPORT_STAGE",
    label: "Sân khấu Esport 5v5",
    image: "/zones/esport-stage.jpg",
    tagline: "Đấu trường 2 phe · RTX 5080 16GB · BenQ ZOWIE 540Hz Pro",
    filter: (m) => m.sub_zone === "ESPORT_STAGE",
  },
  {
    key: "STREAMER_STUDIO",
    preset: "STREAMER_STUDIO",
    label: "Streamer Pro · RTX 5090",
    image: "/zones/streamer-studio.jpg",
    tagline: "Ryzen 9 9950X3D · RTX 5090 32GB · Dual 4K OLED & Shure SM7B",
    filter: (m) => m.sub_zone === "STREAMER_STUDIO",
  },
];

function formatCountdown(expiresIso: string, nowMs: number): string {
  const diff = Math.max(0, Math.floor((new Date(expiresIso).getTime() - nowMs) / 1000));
  const m = Math.floor(diff / 60);
  const s = diff % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

interface CyberHubFloor3DPanelProps {
  storeId?: number;
  previewMode?: boolean;
  compact?: boolean;
  onOpenVietQr?: (intent: PaymentIntentDTO) => void;
  onStaffOpenMachine?: (machineId: number) => void;
  onStaffTransferMachine?: (machineId: number) => void;
  onStaffCheckoutMachine?: (machineId: number) => void;
  onStaffToggleMaintenance?: (machineId: number, enabled: boolean) => void;
  onStaffReserveMachine?: (machine: Floor3DMachine) => void;
}

export function CyberHubFloor3DPanel({
  storeId,
  previewMode = false,
  compact = false,
  onOpenVietQr,
  onStaffOpenMachine,
  onStaffTransferMachine,
  onStaffCheckoutMachine,
  onStaffToggleMaintenance,
  onStaffReserveMachine,
}: CyberHubFloor3DPanelProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [selection, setSelection] = useState<Floor3DSelection | null>(null);
  const [focusReq, setFocusReq] = useState<{ room: string; nonce: number } | null>(null);
  const [focusMachineReq, setFocusMachineReq] = useState<{ machineId: number; nonce: number } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [holdMinutes, setHoldMinutes] = useState<number>(30);
  const [depositMethod, setDepositMethod] = useState<"WALLET" | "VIETQR">("WALLET");
  const [reserveNote, setReserveNote] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const snapshotQuery = useQuery({
    queryKey: ["floor-3d", storeId ?? "current"],
    queryFn: () => api.floor3d.snapshot(storeId),
    refetchInterval: 20_000,
    enabled: !previewMode,
  });

  const snapshot = snapshotQuery.data;

  // Auto-select a sensible initial item once loaded
  useEffect(() => {
    if (!snapshot || selection !== null) return;
    if (snapshot.machines.length > 0) {
      const preferred =
        snapshot.machines.find((m) => m.status === "RESERVED") ??
        snapshot.machines.find((m) => m.status === "AVAILABLE" && m.room_type === "VIP") ??
        snapshot.machines[0];
      if (preferred) {
        setSelection({ kind: "machine", machineId: preferred.machine_id });
        return;
      }
    }
    if (snapshot.visible_rooms.includes("INVENTORY")) {
      setSelection({ kind: "room", room: "INVENTORY" });
    } else if (snapshot.visible_rooms.includes("KITCHEN")) {
      setSelection({ kind: "room", room: "KITCHEN" });
    }
  }, [selection, snapshot]);

  const customerReserveMutation = useMutation({
    mutationFn: (machine: Floor3DMachine) =>
      api.portal.createReservation({
        store_id: snapshot?.store_id ?? storeId ?? 1,
        machine_id: machine.machine_id,
        deposit_method: depositMethod,
        hold_minutes: holdMinutes,
        note: reserveNote.trim() || undefined,
      }),
    onSuccess: (res) => {
      setReserveNote("");
      void queryClient.invalidateQueries({ queryKey: ["floor-3d"] });
      void queryClient.invalidateQueries({ queryKey: ["portal"] });
      if (res.payment_intent && onOpenVietQr) {
        toast.info(
          `Đã giữ tạm ${res.reservation.machine_code} — hoàn tất cọc VietQR trong 15 phút để xác nhận giữ chỗ`,
        );
        onOpenVietQr(res.payment_intent as unknown as PaymentIntentDTO);
      } else {
        toast.success(
          `Đã xác nhận giữ máy ${res.reservation.machine_code} (${res.reservation.code}) trong ${res.reservation.hold_minutes} phút!`,
        );
      }
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể đặt giữ chỗ lúc này");
    },
  });

  const customerCancelMutation = useMutation({
    mutationFn: (reservationId: number) => api.portal.cancelReservation(reservationId),
    onSuccess: (res) => {
      toast.success(`Đã hủy giữ chỗ máy ${res.machine_code}`);
      void queryClient.invalidateQueries({ queryKey: ["floor-3d"] });
      void queryClient.invalidateQueries({ queryKey: ["portal"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể hủy giữ chỗ");
    },
  });

  const staffCheckInMutation = useMutation({
    mutationFn: (reservationId: number) => api.reservations.checkIn(reservationId),
    onSuccess: (res) => {
      toast.success(`Đã check-in & mở máy ${res.reservation.machine_code} thành công!`);
      void queryClient.invalidateQueries({ queryKey: ["floor-3d"] });
      void queryClient.invalidateQueries({ queryKey: ["machines"] });
      void queryClient.invalidateQueries({ queryKey: ["reservations"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể check-in đặt chỗ");
    },
  });

  const staffCancelMutation = useMutation({
    mutationFn: (reservationId: number) => api.reservations.cancel(reservationId),
    onSuccess: (res) => {
      toast.success(`Đã giải phóng ghế đặt trước ${res.machine_code}`);
      void queryClient.invalidateQueries({ queryKey: ["floor-3d"] });
      void queryClient.invalidateQueries({ queryKey: ["machines"] });
      void queryClient.invalidateQueries({ queryKey: ["reservations"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể hủy đặt chỗ");
    },
  });

  const selectedMachine = useMemo(() => {
    if (!snapshot || selection?.kind !== "machine") return null;
    return snapshot.machines.find((m) => m.machine_id === selection.machineId) ?? null;
  }, [selection, snapshot]);

  if (previewMode) {
    return (
      <div className="rounded-3xl border border-cyan-500/25 bg-[#0b1324] p-6 text-sm text-slate-300">
        Mô hình phòng máy 3D &amp; Đặt giữ chỗ trực tuyến khả dụng khi đăng nhập trực tiếp bằng tài khoản Hội viên hoặc Nhân sự tại không gian làm việc.
      </div>
    );
  }

  if (snapshotQuery.isLoading || !snapshot) {
    return <Skeleton className="h-[520px] rounded-3xl" />;
  }

  const isCustomer = snapshot.viewer_role === "CUSTOMER";
  const canOperateStaff = ["STAFF", "MANAGER", "DIRECTOR"].includes(snapshot.viewer_role);
  const activeMyReservations: SeatReservationDTO[] = (snapshot.my_reservations ?? []).filter(
    (r) => r.status === "CONFIRMED" || r.status === "PENDING_DEPOSIT",
  );
  const showZoneGallery = snapshot.visible_rooms.includes("STANDARD");

  const handleSelect = (sel: Floor3DSelection) => {
    setSelection(sel);
    setInspectorOpen(true);
  };

  const focusRoom = (preset: string, matcher?: (m: Floor3DMachine) => boolean) => {
    setFocusReq({ room: preset, nonce: Date.now() });
    setInspectorOpen(true);
    if (preset === "KITCHEN" || preset === "INVENTORY" || preset === "RECEPTION") {
      setSelection({ kind: "room", room: preset });
    } else {
      const pred = matcher ?? ((x: Floor3DMachine) => x.room_type === preset || x.sub_zone === preset);
      const m =
        snapshot.machines.find((x) => pred(x) && x.status === "AVAILABLE") ??
        snapshot.machines.find((x) => pred(x));
      if (m) setSelection({ kind: "machine", machineId: m.machine_id });
    }
  };

  return (
    <div className="space-y-5">
      {/* Active Customer Reservations Banner (if customer holds a seat) */}
      {isCustomer && activeMyReservations.length > 0 && (
        <div className="rounded-2xl border border-purple-500/35 bg-purple-500/10 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-purple-200">
              <CalendarClock className="h-4.5 w-4.5 text-purple-400" />
              <span>Phiếu đặt giữ chỗ đang hoạt động của bạn ({activeMyReservations.length})</span>
            </div>
            <span className="text-xs text-purple-300/80">
              Tự động giải phóng nếu quá thời hạn chưa check-in tại quầy
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            {activeMyReservations.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0b1324]/85 px-4 py-3 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-white">{r.machine_code}</span>
                    <span className="rounded-md bg-purple-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-purple-200">
                      {r.code}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                        r.status === "CONFIRMED"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-amber-500/20 text-amber-300",
                      )}
                    >
                      {r.status === "CONFIRMED" ? "Đã xác nhận cọc" : "Chờ cọc VietQR"}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-3 text-slate-300">
                    <span>Cọc: {formatVnd(r.deposit_amount)}</span>
                    <span className="inline-flex items-center gap-1 font-mono text-purple-300">
                      <Clock className="h-3 w-3" /> Còn {formatCountdown(r.expires_at, nowMs)}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={customerCancelMutation.isPending}
                  onClick={() => customerCancelMutation.mutate(r.id)}
                  className="rounded-lg border border-rose-500/35 bg-rose-500/12 px-3 py-1.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/25 cursor-pointer"
                >
                  Hủy giữ chỗ
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Full-Width Cinema WebGL 3D Arena + Collapsible Floating Glass Inspector */}
      <CyberHubArena3D
        snapshot={snapshot}
        selection={selection}
        onSelect={handleSelect}
        focusRoomRequest={focusReq}
        focusMachineRequest={focusMachineReq}
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => setIsFullscreen((v) => !v)}
        compact={compact}
        overlayRightSlot={
          inspectorOpen ? (
            <div className="pointer-events-auto absolute right-3 top-3 z-20 hidden w-[340px] max-h-[calc(100%-64px)] overflow-y-auto rounded-2xl border border-white/15 bg-surface/92 shadow-2xl backdrop-blur-xl xl:block">
              <button
                type="button"
                title="Thu gọn bảng thông tin để xem toàn bộ 3D"
                onClick={() => setInspectorOpen(false)}
                className="absolute right-2.5 top-2.5 z-20 inline-flex items-center gap-1 rounded-lg border border-white/20 bg-slate-950/75 px-2 py-1 text-[11px] font-semibold text-slate-200 backdrop-blur-md transition hover:bg-slate-900 hover:text-white cursor-pointer"
              >
                Ẩn bảng <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {/* Photorealistic Studio Architectural Render Header */}
              <div className="relative h-36 w-full overflow-hidden bg-slate-950">
                <img
                  src={
                    selectedMachine
                      ? selectedMachine.zone_image || ZONE_IMAGE[selectedMachine.room_type] || ZONE_IMAGE.STANDARD
                      : selection?.kind === "room"
                        ? ZONE_IMAGE[selection.room] ?? ZONE_IMAGE.VIP
                        : ZONE_IMAGE.VIP
                  }
                  alt="Không gian kiến trúc CyberHub"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/45 to-transparent" />
                <div className="absolute inset-x-3.5 bottom-2.5 flex items-end justify-between gap-2">
                  <div>
                    <div className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-cyan-300">
                      {selectedMachine
                        ? selectedMachine.tier_label ||
                          (ROOM_META[selectedMachine.room_type]?.label ?? selectedMachine.room_type)
                        : selection?.kind === "room" && selection.room === "KITCHEN"
                          ? "Không gian vận hành Bếp"
                          : selection?.kind === "room" && selection.room === "INVENTORY"
                            ? "Không gian Kho nguyên liệu"
                            : "Quầy Lễ Tân & Thu Ngân"}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <h3 className="font-mono text-xl font-extrabold text-white">
                        {selectedMachine
                          ? selectedMachine.machine_code
                          : selection?.kind === "room" && selection.room === "KITCHEN"
                            ? "Phòng Bếp KDS"
                            : selection?.kind === "room" && selection.room === "INVENTORY"
                              ? "Phòng Kho"
                              : "Lễ Tân Quầy"}
                      </h3>
                      {selectedMachine && (
                        <button
                          type="button"
                          title="Phóng cận cảnh máy này trong 3D"
                          onClick={() =>
                            setFocusMachineReq({ machineId: selectedMachine.machine_id, nonce: Date.now() })
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-cyan-500/25 px-2 py-0.5 text-[10.5px] font-semibold text-cyan-200 ring-1 ring-cyan-400/40 transition hover:bg-cyan-500/40 cursor-pointer"
                        >
                          <Crosshair className="h-3 w-3" /> Cận cảnh
                        </button>
                      )}
                    </div>
                  </div>
                  {selectedMachine && (
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[11px] font-bold backdrop-blur-md",
                        selectedMachine.status === "AVAILABLE" &&
                          "bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50",
                        selectedMachine.status === "IN_USE" &&
                          "bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50",
                        selectedMachine.status === "RESERVED" &&
                          "bg-purple-500/25 text-purple-200 ring-1 ring-purple-400/50",
                        selectedMachine.status === "MAINTENANCE" &&
                          "bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50",
                      )}
                    >
                      {selectedMachine.status === "AVAILABLE"
                        ? "Sẵn sàng"
                        : selectedMachine.status === "IN_USE"
                          ? "Đang chơi"
                          : selectedMachine.status === "RESERVED"
                            ? "Đã giữ chỗ"
                            : "Bảo trì"}
                    </span>
                  )}
                </div>
              </div>

              {/* Inspector Body (Desktop Floating Glass Drawer) */}
              <div className="space-y-3.5 p-4 text-sm">
                {selectedMachine ? (
                  <>
                    <div className="flex items-center justify-between rounded-xl border border-border bg-surface-elevated/60 px-3 py-2">
                      <span className="text-xs text-fg-muted">{selectedMachine.name}</span>
                      <strong className="font-mono text-sm font-bold text-cyan-500">
                        {formatVnd(selectedMachine.hourly_rate)}/giờ
                      </strong>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-xl border border-border bg-surface-elevated/45 p-2.5">
                        <div className="flex items-center gap-1 text-[10.5px] text-fg-subtle">
                          <Cpu className="h-3.5 w-3.5 text-cyan-500" /> Vi xử lý &amp; GPU
                        </div>
                        <div className="mt-1 font-semibold text-fg">{selectedMachine.specs.gpu}</div>
                        <div className="text-[10.5px] text-fg-muted">{selectedMachine.specs.cpu}</div>
                      </div>
                      <div className="rounded-xl border border-border bg-surface-elevated/45 p-2.5">
                        <div className="flex items-center gap-1 text-[10.5px] text-fg-subtle">
                          <Monitor className="h-3.5 w-3.5 text-cyan-500" /> Màn hình &amp; RAM
                        </div>
                        <div className="mt-1 font-semibold text-fg">{selectedMachine.specs.monitor}</div>
                        <div className="text-[10.5px] text-fg-muted">{selectedMachine.specs.ram}</div>
                      </div>
                    </div>
                    <div className="rounded-xl border border-border/80 bg-surface-elevated/35 px-3 py-2 text-[11px] text-fg-muted">
                      <span className="font-semibold text-fg">Gear &amp; Không gian:</span>{" "}
                      {selectedMachine.specs.peripherals}
                    </div>

                    {selectedMachine.reservation && (
                      <div className="space-y-1.5 rounded-2xl border border-purple-500/35 bg-purple-500/10 p-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-purple-500 dark:text-purple-300">
                            Phiếu giữ chỗ {selectedMachine.reservation.code}
                          </span>
                          <span className="font-mono font-bold text-purple-600 dark:text-purple-200">
                            Còn {formatCountdown(selectedMachine.reservation.expires_at, nowMs)}
                          </span>
                        </div>
                        {selectedMachine.reservation.customer_name && (
                          <div className="text-fg">
                            Hội viên: <strong>{selectedMachine.reservation.customer_name}</strong>
                          </div>
                        )}
                        <div className="flex items-center justify-between text-fg-muted">
                          <span>Mức cọc: {formatVnd(selectedMachine.reservation.deposit_amount)}</span>
                          <span className="font-mono">
                            {selectedMachine.reservation.status === "CONFIRMED"
                              ? "ĐÃ XÁC NHẬN"
                              : "CHỜ CỌC VIETQR"}
                          </span>
                        </div>
                        {selectedMachine.reservation.note && (
                          <div className="italic text-fg-muted">“{selectedMachine.reservation.note}”</div>
                        )}
                      </div>
                    )}

                    {isCustomer && selectedMachine.status === "AVAILABLE" && (
                      <div className="space-y-2.5 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.06] p-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-fg">Đặt giữ chỗ máy này</span>
                          <span className="font-mono font-bold text-cyan-500">
                            Cọc {formatVnd(selectedMachine.recommended_deposit)}
                          </span>
                        </div>

                        <div className="grid grid-cols-4 gap-1.5">
                          {[30, 60, 90, 120].map((mins) => (
                            <button
                              key={mins}
                              type="button"
                              onClick={() => setHoldMinutes(mins)}
                              className={cn(
                                "rounded-lg border py-1 font-mono text-xs font-semibold transition cursor-pointer",
                                holdMinutes === mins
                                  ? "border-cyan-400 bg-cyan-500/20 text-cyan-300"
                                  : "border-border bg-surface text-fg-muted hover:text-fg",
                              )}
                            >
                              {mins}p
                            </button>
                          ))}
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDepositMethod("WALLET")}
                            className={cn(
                              "flex items-center justify-center gap-1.5 rounded-xl border py-1.5 text-xs font-semibold transition cursor-pointer",
                              depositMethod === "WALLET"
                                ? "border-emerald-400 bg-emerald-500/15 text-emerald-500 dark:text-emerald-300"
                                : "border-border bg-surface text-fg-muted",
                            )}
                          >
                            <Wallet className="h-3.5 w-3.5" /> Ví hội viên
                          </button>
                          <button
                            type="button"
                            onClick={() => setDepositMethod("VIETQR")}
                            className={cn(
                              "flex items-center justify-center gap-1.5 rounded-xl border py-1.5 text-xs font-semibold transition cursor-pointer",
                              depositMethod === "VIETQR"
                                ? "border-cyan-400 bg-cyan-500/15 text-cyan-500 dark:text-cyan-300"
                                : "border-border bg-surface text-fg-muted",
                            )}
                          >
                            <QrCode className="h-3.5 w-3.5" /> Cọc VietQR
                          </button>
                        </div>

                        <input
                          value={reserveNote}
                          onChange={(e) => setReserveNote(e.target.value)}
                          placeholder="Ghi chú (VD: Đánh giải / Đi 2 người)..."
                          className="h-8 w-full rounded-xl border border-border bg-surface px-2.5 text-xs text-fg placeholder:text-fg-subtle focus:border-cyan-400 focus:outline-none"
                        />

                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          className="w-full"
                          disabled={customerReserveMutation.isPending}
                          onClick={() => customerReserveMutation.mutate(selectedMachine)}
                        >
                          <CalendarClock className="h-4 w-4" />
                          {depositMethod === "VIETQR"
                            ? `Tạo VietQR cọc ${formatVnd(selectedMachine.recommended_deposit)}`
                            : `Giữ máy ${selectedMachine.machine_code} ngay`}
                        </Button>
                        <p className="flex items-start gap-1.5 text-[10.5px] text-fg-subtle">
                          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                          Tiền cọc giữ nguyên trong ví để trừ giờ chơi khi check-in; tự giải phóng nếu quá hạn.
                        </p>
                      </div>
                    )}

                    {isCustomer && selectedMachine.reservation?.is_mine && (
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        className="w-full"
                        disabled={customerCancelMutation.isPending}
                        onClick={() => customerCancelMutation.mutate(selectedMachine.reservation!.id)}
                      >
                        <XCircle className="h-4 w-4" /> Hủy giữ chỗ máy {selectedMachine.machine_code}
                      </Button>
                    )}

                    {canOperateStaff && (
                      <div className="space-y-2 pt-0.5">
                        {selectedMachine.status === "RESERVED" && selectedMachine.reservation && (
                          <div className="grid grid-cols-2 gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="primary"
                              disabled={
                                staffCheckInMutation.isPending ||
                                selectedMachine.reservation.status !== "CONFIRMED"
                              }
                              onClick={() => staffCheckInMutation.mutate(selectedMachine.reservation!.id)}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" /> Check-in mở máy
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="danger"
                              disabled={staffCancelMutation.isPending}
                              onClick={() => staffCancelMutation.mutate(selectedMachine.reservation!.id)}
                            >
                              <XCircle className="h-3.5 w-3.5" /> Hủy giữ chỗ
                            </Button>
                          </div>
                        )}

                        {selectedMachine.status === "AVAILABLE" && (
                          <div className="grid grid-cols-2 gap-2">
                            {onStaffOpenMachine && (
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                onClick={() => onStaffOpenMachine(selectedMachine.machine_id)}
                              >
                                <Play className="h-3.5 w-3.5" /> Mở máy
                              </Button>
                            )}
                            {onStaffReserveMachine && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() => onStaffReserveMachine(selectedMachine)}
                              >
                                <CalendarClock className="h-3.5 w-3.5" /> Giữ chỗ hộ
                              </Button>
                            )}
                          </div>
                        )}

                        {selectedMachine.status === "IN_USE" && (
                          <div className="grid grid-cols-2 gap-2">
                            {onStaffTransferMachine && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() => onStaffTransferMachine(selectedMachine.machine_id)}
                              >
                                <ArrowRightLeft className="h-3.5 w-3.5" /> Chuyển máy
                              </Button>
                            )}
                            {onStaffCheckoutMachine && (
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                onClick={() => onStaffCheckoutMachine(selectedMachine.machine_id)}
                              >
                                <CreditCard className="h-3.5 w-3.5" /> Thanh toán
                              </Button>
                            )}
                          </div>
                        )}

                        {onStaffToggleMaintenance && selectedMachine.status !== "IN_USE" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="w-full"
                            onClick={() =>
                              onStaffToggleMaintenance(
                                selectedMachine.machine_id,
                                selectedMachine.status !== "MAINTENANCE",
                              )
                            }
                          >
                            <Wrench className="h-3.5 w-3.5" />
                            {selectedMachine.status === "MAINTENANCE"
                              ? "Mở lại máy sẵn sàng"
                              : "Chuyển sang bảo trì"}
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                ) : selection?.kind === "room" && selection.room === "KITCHEN" ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-xl border border-border bg-surface-elevated/60 p-2">
                        <div className="font-mono text-lg font-extrabold text-amber-500">
                          {snapshot.back_of_house.kitchen?.new_orders ?? 0}
                        </div>
                        <div className="text-[10.5px] text-fg-muted">Đơn mới</div>
                      </div>
                      <div className="rounded-xl border border-border bg-surface-elevated/60 p-2">
                        <div className="font-mono text-lg font-extrabold text-cyan-500">
                          {snapshot.back_of_house.kitchen?.preparing_orders ?? 0}
                        </div>
                        <div className="text-[10.5px] text-fg-muted">Đang làm</div>
                      </div>
                      <div className="rounded-xl border border-border bg-surface-elevated/60 p-2">
                        <div className="font-mono text-lg font-extrabold text-emerald-500">
                          {snapshot.back_of_house.kitchen?.served_orders ?? 0}
                        </div>
                        <div className="text-[10.5px] text-fg-muted">Đã giao</div>
                      </div>
                    </div>
                    {(snapshot.back_of_house.kitchen?.active_machine_codes?.length ?? 0) > 0 && (
                      <div>
                        <div className="text-xs font-semibold text-fg-muted">
                          Ghế đang chờ giao đồ ăn / nước uống:
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {(snapshot.back_of_house.kitchen?.active_machine_codes ?? []).map((code) => {
                            const target = snapshot.machines.find((m) => m.machine_code === code);
                            return (
                              <button
                                key={code}
                                type="button"
                                onClick={() => {
                                  if (!target) return;
                                  setSelection({ kind: "machine", machineId: target.machine_id });
                                  setFocusMachineReq({ machineId: target.machine_id, nonce: Date.now() });
                                }}
                                className="rounded-lg border border-orange-500/35 bg-orange-500/12 px-2 py-0.5 font-mono text-xs font-bold text-orange-500 dark:text-orange-300 cursor-pointer"
                              >
                                {code}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <Button type="button" size="sm" variant="primary" className="w-full" onClick={() => navigate("/pos")}>
                      Mở màn hình Bếp KDS <ArrowRight className="h-4 w-4" />
                    </Button>
                  </div>
                ) : selection?.kind === "room" && selection.room === "INVENTORY" ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between rounded-xl border border-border bg-surface-elevated/60 px-3 py-2 text-xs">
                      <span className="text-fg-muted">Tổng danh mục nguyên liệu</span>
                      <strong className="font-mono text-sm text-fg">
                        {snapshot.back_of_house.inventory?.total_ingredients ?? 0} SKU
                      </strong>
                    </div>
                    {(snapshot.back_of_house.inventory?.low_stock_count ?? 0) > 0 ? (
                      <div className="space-y-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs">
                        <div className="flex items-center gap-1.5 font-bold text-amber-600 dark:text-amber-300">
                          <AlertTriangle className="h-4 w-4" />
                          {snapshot.back_of_house.inventory!.low_stock_count} mặt hàng chạm ngưỡng đặt lại
                        </div>
                        {(snapshot.back_of_house.inventory?.low_stock_items ?? []).slice(0, 5).map((item) => (
                          <div key={String(item.name)} className="flex justify-between text-fg-muted">
                            <span>{String(item.name)}</span>
                            <span className="font-mono font-bold text-fg">
                              {String(item.available)}/{String(item.reorder_point)} {String(item.unit)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-2.5 text-xs text-emerald-600 dark:text-emerald-300">
                        Toàn bộ nguyên liệu trong kho đều trên mức an toàn.
                      </div>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      className="w-full"
                      onClick={() => navigate("/backoffice")}
                    >
                      Mở phân hệ Kho &amp; Mua hàng <ArrowRight className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3 text-xs text-fg-muted">
                    <p>
                      Quầy Lễ Tân &amp; Thu Ngân điều phối check-in phiếu đặt máy trước, nạp ví VietQR và quản lý ca làm việc.
                    </p>
                    <div className="grid grid-cols-2 gap-2 font-mono">
                      <div className="rounded-xl border border-border bg-surface-elevated/60 p-2.5">
                        <div className="text-lg font-extrabold text-emerald-500">{snapshot.counts.available ?? 0}</div>
                        <div className="text-[11px]">Máy sẵn sàng</div>
                      </div>
                      <div className="rounded-xl border border-border bg-surface-elevated/60 p-2.5">
                        <div className="text-lg font-extrabold text-purple-500">{snapshot.counts.reserved ?? 0}</div>
                        <div className="text-[11px]">Đang giữ chỗ</div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setInspectorOpen(true)}
              className="pointer-events-auto absolute right-3 top-3 z-20 hidden items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-[#081020]/90 px-3 py-2 text-xs font-semibold text-cyan-200 shadow-xl backdrop-blur-md transition hover:bg-cyan-500/20 xl:inline-flex cursor-pointer"
            >
              <PanelRightOpen className="h-4 w-4" />
              {selectedMachine ? `Chi tiết ${selectedMachine.machine_code}` : "Mở bảng chi tiết"}
            </button>
          )
        }
      />

      {/* Responsive Inspector Card below 3D Stage on smaller viewports (< xl) */}
      <div className="xl:hidden">
        <div className="overflow-hidden rounded-3xl border border-border-strong bg-surface shadow-xl">
          {/* Photorealistic Studio Architectural Render Header */}
          <div className="relative h-44 w-full overflow-hidden bg-slate-950">
              <img
                src={
                  selectedMachine
                    ? selectedMachine.zone_image || ZONE_IMAGE[selectedMachine.room_type] || ZONE_IMAGE.STANDARD
                    : selection?.kind === "room"
                      ? ZONE_IMAGE[selection.room] ?? ZONE_IMAGE.VIP
                      : ZONE_IMAGE.VIP
                }
                alt="Không gian kiến trúc CyberHub"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/45 to-transparent" />
              <div className="absolute inset-x-4 bottom-3 flex items-end justify-between gap-2">
                <div>
                  <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                    {selectedMachine
                      ? selectedMachine.tier_label || (ROOM_META[selectedMachine.room_type]?.label ?? selectedMachine.room_type)
                      : selection?.kind === "room" && selection.room === "KITCHEN"
                        ? "Không gian vận hành Bếp"
                        : selection?.kind === "room" && selection.room === "INVENTORY"
                          ? "Không gian Kho nguyên liệu"
                          : "Quầy Lễ Tân & Thu Ngân"}
                  </div>
                  <h3 className="mt-0.5 font-mono text-2xl font-extrabold text-white">
                    {selectedMachine
                      ? selectedMachine.machine_code
                      : selection?.kind === "room" && selection.room === "KITCHEN"
                        ? "Phòng Bếp KDS"
                        : selection?.kind === "room" && selection.room === "INVENTORY"
                          ? "Phòng Kho"
                          : "Lễ Tân Quầy"}
                  </h3>
                </div>
                {selectedMachine && (
                  <span
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-bold backdrop-blur-md",
                      selectedMachine.status === "AVAILABLE" && "bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50",
                      selectedMachine.status === "IN_USE" && "bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50",
                      selectedMachine.status === "RESERVED" && "bg-purple-500/25 text-purple-200 ring-1 ring-purple-400/50",
                      selectedMachine.status === "MAINTENANCE" && "bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50",
                    )}
                  >
                    {selectedMachine.status === "AVAILABLE"
                      ? "Sẵn sàng"
                      : selectedMachine.status === "IN_USE"
                        ? "Đang chơi"
                        : selectedMachine.status === "RESERVED"
                          ? "Đã giữ chỗ"
                          : "Bảo trì"}
                  </span>
                )}
              </div>
            </div>

            {/* Inspector Body */}
            <div className="space-y-4 p-5 text-sm">
              {selectedMachine ? (
                <>
                  {/* Specs & Pricing */}
                  <div className="flex items-center justify-between rounded-xl border border-border bg-surface-elevated/60 px-3.5 py-2.5">
                    <span className="text-xs text-fg-muted">{selectedMachine.name}</span>
                    <strong className="font-mono text-base font-bold text-cyan-500">
                      {formatVnd(selectedMachine.hourly_rate)}/giờ
                    </strong>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl border border-border bg-surface-elevated/45 p-2.5">
                      <div className="flex items-center gap-1 text-[11px] text-fg-subtle">
                        <Cpu className="h-3.5 w-3.5 text-cyan-500" /> Vi xử lý &amp; GPU
                      </div>
                      <div className="mt-1 font-semibold text-fg">{selectedMachine.specs.gpu}</div>
                      <div className="text-[11px] text-fg-muted">{selectedMachine.specs.cpu}</div>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-elevated/45 p-2.5">
                      <div className="flex items-center gap-1 text-[11px] text-fg-subtle">
                        <Monitor className="h-3.5 w-3.5 text-cyan-500" /> Màn hình &amp; RAM
                      </div>
                      <div className="mt-1 font-semibold text-fg">{selectedMachine.specs.monitor}</div>
                      <div className="text-[11px] text-fg-muted">{selectedMachine.specs.ram}</div>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border/80 bg-surface-elevated/35 px-3 py-2 text-[11.5px] text-fg-muted">
                    <span className="font-semibold text-fg">Gear &amp; Không gian:</span>{" "}
                    {selectedMachine.specs.peripherals}
                  </div>

                  {/* Active Reservation Details */}
                  {selectedMachine.reservation && (
                    <div className="rounded-2xl border border-purple-500/35 bg-purple-500/10 p-3.5 text-xs space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-purple-500 dark:text-purple-300">
                          Phiếu giữ chỗ {selectedMachine.reservation.code}
                        </span>
                        <span className="font-mono font-bold text-purple-600 dark:text-purple-200">
                          Còn {formatCountdown(selectedMachine.reservation.expires_at, nowMs)}
                        </span>
                      </div>
                      {selectedMachine.reservation.customer_name && (
                        <div className="text-fg">
                          Hội viên: <strong>{selectedMachine.reservation.customer_name}</strong>
                        </div>
                      )}
                      <div className="flex items-center justify-between text-fg-muted">
                        <span>Mức cọc: {formatVnd(selectedMachine.reservation.deposit_amount)}</span>
                        <span className="font-mono">
                          {selectedMachine.reservation.status === "CONFIRMED"
                            ? "ĐÃ XÁC NHẬN"
                            : "CHỜ CỌC VIETQR"}
                        </span>
                      </div>
                      {selectedMachine.reservation.note && (
                        <div className="italic text-fg-muted">“{selectedMachine.reservation.note}”</div>
                      )}
                    </div>
                  )}

                  {/* Customer Reservation Action Form */}
                  {isCustomer && selectedMachine.status === "AVAILABLE" && (
                    <div className="space-y-3 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.06] p-3.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-fg">Đặt giữ chỗ máy này</span>
                        <span className="font-mono font-bold text-cyan-500">
                          Cọc {formatVnd(selectedMachine.recommended_deposit)}
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5">
                        {[30, 60, 90, 120].map((mins) => (
                          <button
                            key={mins}
                            type="button"
                            onClick={() => setHoldMinutes(mins)}
                            className={cn(
                              "rounded-lg border py-1.5 font-mono text-xs font-semibold transition cursor-pointer",
                              holdMinutes === mins
                                ? "border-cyan-400 bg-cyan-500/20 text-cyan-300"
                                : "border-border bg-surface text-fg-muted hover:text-fg",
                            )}
                          >
                            {mins}p
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setDepositMethod("WALLET")}
                          className={cn(
                            "flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold transition cursor-pointer",
                            depositMethod === "WALLET"
                              ? "border-emerald-400 bg-emerald-500/15 text-emerald-500 dark:text-emerald-300"
                              : "border-border bg-surface text-fg-muted",
                          )}
                        >
                          <Wallet className="h-3.5 w-3.5" /> Ví hội viên
                        </button>
                        <button
                          type="button"
                          onClick={() => setDepositMethod("VIETQR")}
                          className={cn(
                            "flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold transition cursor-pointer",
                            depositMethod === "VIETQR"
                              ? "border-cyan-400 bg-cyan-500/15 text-cyan-500 dark:text-cyan-300"
                              : "border-border bg-surface text-fg-muted",
                          )}
                        >
                          <QrCode className="h-3.5 w-3.5" /> Cọc VietQR
                        </button>
                      </div>

                      <input
                        value={reserveNote}
                        onChange={(e) => setReserveNote(e.target.value)}
                        placeholder="Ghi chú (VD: Đánh giải / Đi 2 người)..."
                        className="h-9 w-full rounded-xl border border-border bg-surface px-3 text-xs text-fg placeholder:text-fg-subtle focus:border-cyan-400 focus:outline-none"
                      />

                      <Button
                        type="button"
                        variant="primary"
                        className="w-full"
                        disabled={customerReserveMutation.isPending}
                        onClick={() => customerReserveMutation.mutate(selectedMachine)}
                      >
                        <CalendarClock className="h-4 w-4" />
                        {depositMethod === "VIETQR"
                          ? `Tạo VietQR cọc ${formatVnd(selectedMachine.recommended_deposit)}`
                          : `Giữ máy ${selectedMachine.machine_code} ngay`}
                      </Button>
                      <p className="flex items-start gap-1.5 text-[11px] text-fg-subtle">
                        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        Tiền cọc giữ nguyên trong ví để trừ vào giờ chơi khi check-in; tự giải phóng nếu quá hạn.
                      </p>
                    </div>
                  )}

                  {/* Customer Cancel Own Hold */}
                  {isCustomer && selectedMachine.reservation?.is_mine && (
                    <Button
                      type="button"
                      variant="danger"
                      className="w-full"
                      disabled={customerCancelMutation.isPending}
                      onClick={() => customerCancelMutation.mutate(selectedMachine.reservation!.id)}
                    >
                      <XCircle className="h-4 w-4" /> Hủy giữ chỗ máy {selectedMachine.machine_code}
                    </Button>
                  )}

                  {/* Staff / Manager Operations */}
                  {canOperateStaff && (
                    <div className="space-y-2 pt-1">
                      {selectedMachine.status === "RESERVED" && selectedMachine.reservation && (
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            type="button"
                            variant="primary"
                            disabled={
                              staffCheckInMutation.isPending ||
                              selectedMachine.reservation.status !== "CONFIRMED"
                            }
                            onClick={() => staffCheckInMutation.mutate(selectedMachine.reservation!.id)}
                          >
                            <CheckCircle2 className="h-4 w-4" /> Check-in mở máy
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            disabled={staffCancelMutation.isPending}
                            onClick={() => staffCancelMutation.mutate(selectedMachine.reservation!.id)}
                          >
                            <XCircle className="h-4 w-4" /> Hủy giữ chỗ
                          </Button>
                        </div>
                      )}

                      {selectedMachine.status === "AVAILABLE" && (
                        <div className="grid grid-cols-2 gap-2">
                          {onStaffOpenMachine && (
                            <Button
                              type="button"
                              variant="primary"
                              onClick={() => onStaffOpenMachine(selectedMachine.machine_id)}
                            >
                              <Play className="h-4 w-4" /> Mở máy
                            </Button>
                          )}
                          {onStaffReserveMachine && (
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => onStaffReserveMachine(selectedMachine)}
                            >
                              <CalendarClock className="h-4 w-4" /> Giữ chỗ hộ khách
                            </Button>
                          )}
                        </div>
                      )}

                      {selectedMachine.status === "IN_USE" && (
                        <div className="grid grid-cols-2 gap-2">
                          {onStaffTransferMachine && (
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => onStaffTransferMachine(selectedMachine.machine_id)}
                            >
                              <ArrowRightLeft className="h-4 w-4" /> Chuyển máy
                            </Button>
                          )}
                          {onStaffCheckoutMachine && (
                            <Button
                              type="button"
                              variant="primary"
                              onClick={() => onStaffCheckoutMachine(selectedMachine.machine_id)}
                            >
                              <CreditCard className="h-4 w-4" /> Thanh toán
                            </Button>
                          )}
                        </div>
                      )}

                      {onStaffToggleMaintenance && selectedMachine.status !== "IN_USE" && (
                        <Button
                          type="button"
                          variant="ghost"
                          className="w-full"
                          onClick={() =>
                            onStaffToggleMaintenance(
                              selectedMachine.machine_id,
                              selectedMachine.status !== "MAINTENANCE",
                            )
                          }
                        >
                          <Wrench className="h-4 w-4" />
                          {selectedMachine.status === "MAINTENANCE"
                            ? "Mở lại máy sẵn sàng"
                            : "Chuyển sang bảo trì"}
                        </Button>
                      )}
                    </div>
                  )}
                </>
              ) : selection?.kind === "room" && selection.room === "KITCHEN" ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl border border-border bg-surface-elevated/60 p-2.5">
                      <div className="font-mono text-lg font-extrabold text-amber-500">
                        {snapshot.back_of_house.kitchen?.new_orders ?? 0}
                      </div>
                      <div className="text-[11px] text-fg-muted">Đơn mới</div>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-elevated/60 p-2.5">
                      <div className="font-mono text-lg font-extrabold text-cyan-500">
                        {snapshot.back_of_house.kitchen?.preparing_orders ?? 0}
                      </div>
                      <div className="text-[11px] text-fg-muted">Đang làm</div>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-elevated/60 p-2.5">
                      <div className="font-mono text-lg font-extrabold text-emerald-500">
                        {snapshot.back_of_house.kitchen?.served_orders ?? 0}
                      </div>
                      <div className="text-[11px] text-fg-muted">Đã giao</div>
                    </div>
                  </div>
                  {(snapshot.back_of_house.kitchen?.active_machine_codes?.length ?? 0) > 0 && (
                    <div>
                      <div className="text-xs font-semibold text-fg-muted">
                        Ghế đang chờ giao đồ ăn / nước uống:
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {(snapshot.back_of_house.kitchen?.active_machine_codes ?? []).map((code) => {
                          const target = snapshot.machines.find((m) => m.machine_code === code);
                          return (
                            <button
                              key={code}
                              type="button"
                              onClick={() =>
                                target && setSelection({ kind: "machine", machineId: target.machine_id })
                              }
                              className="rounded-lg border border-orange-500/35 bg-orange-500/12 px-2.5 py-1 font-mono text-xs font-bold text-orange-500 dark:text-orange-300 cursor-pointer"
                            >
                              {code}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <Button type="button" variant="primary" className="w-full" onClick={() => navigate("/pos")}>
                    Mở màn hình Bếp KDS <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
              ) : selection?.kind === "room" && selection.room === "INVENTORY" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-xl border border-border bg-surface-elevated/60 px-3.5 py-2.5 text-xs">
                    <span className="text-fg-muted">Tổng danh mục nguyên liệu</span>
                    <strong className="font-mono text-base text-fg">
                      {snapshot.back_of_house.inventory?.total_ingredients ?? 0} SKU
                    </strong>
                  </div>
                  {(snapshot.back_of_house.inventory?.low_stock_count ?? 0) > 0 ? (
                    <div className="space-y-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs">
                      <div className="flex items-center gap-1.5 font-bold text-amber-600 dark:text-amber-300">
                        <AlertTriangle className="h-4 w-4" />
                        {snapshot.back_of_house.inventory!.low_stock_count} nguyên liệu chạm ngưỡng đặt lại
                      </div>
                      {(snapshot.back_of_house.inventory?.low_stock_items ?? []).slice(0, 5).map((item) => (
                        <div key={String(item.name)} className="flex justify-between text-fg-muted">
                          <span>{String(item.name)}</span>
                          <span className="font-mono font-bold text-fg">
                            {String(item.available)}/{String(item.reorder_point)} {String(item.unit)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3 text-xs text-emerald-600 dark:text-emerald-300">
                      Toàn bộ nguyên liệu trong kho đều trên mức an toàn.
                    </div>
                  )}
                  <Button
                    type="button"
                    variant="primary"
                    className="w-full"
                    onClick={() => navigate("/backoffice")}
                  >
                    Mở phân hệ Kho &amp; Mua hàng <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <div className="space-y-3 text-xs text-fg-muted">
                  <p>
                    Khu vực Quầy Lễ Tân &amp; Thu Ngân điều phối check-in phiếu đặt máy trước, nạp ví VietQR và quản lý ca làm việc.
                  </p>
                  <div className="grid grid-cols-2 gap-2 font-mono">
                    <div className="rounded-xl border border-border bg-surface-elevated/60 p-3">
                      <div className="text-lg font-extrabold text-emerald-500">{snapshot.counts.available ?? 0}</div>
                      <div className="text-[11px]">Máy sẵn sàng</div>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-elevated/60 p-3">
                      <div className="text-lg font-extrabold text-purple-500">{snapshot.counts.reserved ?? 0}</div>
                      <div className="text-[11px]">Đang giữ chỗ</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
      </div>

      {/* Architectural 6-Room Flagship Studio Showcase Cards (real studio interior photography!) */}
      {showZoneGallery && !compact && (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {SHOWCASE_CARDS.map((card) => {
            const list = snapshot.machines.filter(card.filter);
            if (list.length === 0) return null;
            const avail = list.filter((m) => m.status === "AVAILABLE").length;
            const res = list.filter((m) => m.status === "RESERVED").length;
            const rates = list.map((m) => m.hourly_rate);
            const minRate = Math.min(...rates);
            const maxRate = Math.max(...rates);
            const rateText =
              minRate === maxRate
                ? `${formatVnd(minRate)}/h`
                : `${Math.round(minRate / 1000)}k–${Math.round(maxRate / 1000)}k/h`;
            return (
              <button
                key={card.key}
                type="button"
                onClick={() => focusRoom(card.preset, card.filter)}
                className="group relative overflow-hidden rounded-2xl border border-border bg-surface text-left transition hover:border-cyan-500/45 hover:shadow-lg cursor-pointer"
              >
                <div className="relative h-28 w-full overflow-hidden bg-slate-950">
                  <img
                    src={card.image}
                    alt={card.label}
                    className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/35 to-transparent" />
                  <div className="absolute inset-x-3 bottom-2 flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs font-extrabold text-white">{card.label}</span>
                    <span className="shrink-0 rounded-md bg-black/65 px-2 py-0.5 font-mono text-[11px] font-bold text-cyan-300 backdrop-blur-sm">
                      {rateText}
                    </span>
                  </div>
                </div>
                <div className="p-3">
                  <div className="line-clamp-1 text-[11.5px] text-fg-muted">{card.tagline}</div>
                  <div className="mt-2 flex items-center justify-between font-mono text-xs">
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      {avail}/{list.length} sẵn sàng
                    </span>
                    {res > 0 ? (
                      <span className="text-purple-500 dark:text-purple-300">{res} giữ chỗ</span>
                    ) : (
                      <span className="text-cyan-600 dark:text-cyan-400 group-hover:translate-x-0.5 transition">
                        Xem 3D →
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
