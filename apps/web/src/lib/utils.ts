import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const vndFormatter = new Intl.NumberFormat("vi-VN");

export function formatVnd(amount: number): string {
  return `${vndFormatter.format(Math.round(amount))} ₫`;
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, "0")).join(":");
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
}

export const ROOM_META: Record<
  string,
  { label: string; short: string; tone: string; border: string }
> = {
  STANDARD: {
    label: "Khu Tiêu Chuẩn",
    short: "STD",
    tone: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
    border: "border-slate-500/20",
  },
  VIP: {
    label: "Phòng VIP",
    short: "VIP",
    tone: "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
    border: "border-cyan-500/25",
  },
  COUPLE: {
    label: "Phòng Couple",
    short: "COUPLE",
    tone: "bg-pink-500/12 text-pink-700 dark:text-pink-300",
    border: "border-pink-500/25",
  },
  SUPER_VIP: {
    label: "Phòng Super VIP",
    short: "S-VIP",
    tone: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    border: "border-amber-500/30",
  },
};

export const ROLE_LABELS: Record<string, string> = {
  STAFF: "Nhân viên quầy",
  KITCHEN: "Nhân viên bếp (KDS)",
  INVENTORY: "Thủ kho",
  MANAGER: "Quản lý cơ sở",
  DIRECTOR: "Giám đốc chuỗi",
  ADMIN: "Quản trị hệ thống",
};

export const MACHINE_STATUS_META: Record<
  string,
  { label: string; dot: string; badge: string; cardAccent: string }
> = {
  AVAILABLE: {
    label: "Sẵn sàng",
    dot: "bg-emerald-500",
    badge: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/25",
    cardAccent: "hover:border-emerald-500/40",
  },
  IN_USE: {
    label: "Đang chơi",
    dot: "bg-cyan-400 animate-pulse",
    badge: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 ring-1 ring-cyan-500/30",
    cardAccent: "border-cyan-500/35 shadow-[0_0_24px_-12px_rgba(34,211,238,0.45)]",
  },
  MAINTENANCE: {
    label: "Bảo trì",
    dot: "bg-amber-500",
    badge: "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/30",
    cardAccent: "border-amber-500/30 opacity-85",
  },
};
