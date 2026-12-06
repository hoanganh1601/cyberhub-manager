import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AUTH_SESSION_KEY, useAuth } from "./auth";
import { playCustomerChime, playKitchenBell } from "./sound";

export type SseStatus = "idle" | "connecting" | "live" | "reconnecting";

export interface LiveEventRecord {
  id: string;
  event: string;
  channel: string;
  ts: string;
  payload: Record<string, unknown>;
}

interface SseContextValue {
  status: SseStatus;
  lastEvent: LiveEventRecord | null;
  recentEvents: LiveEventRecord[];
}

const SseContext = createContext<SseContextValue>({
  status: "idle",
  lastEvent: null,
  recentEvents: [],
});

const TRACKED_EVENTS = [
  "session.opened",
  "session.transferred",
  "session.checked_out",
  "session.cancelled",
  "machine.updated",
  "customer.updated",
  "wallet.topped_up",
  "wallet.updated",
  "invoice.voided",
  "refund.requested",
  "refund.decided",
  "pos.order_created",
  "pos.order_updated",
  "pos.order_paid",
  "pos.menu_updated",
  "pos.reversal_requested",
  "pos.reversal_decided",
  "voucher.redeemed",
  "payment.intent_updated",
  "reservation.created",
  "reservation.updated",
  "reservation.checked_in",
  "reservation.cancelled",
  "reservation.expired",
] as const;

const POS_STATUS_LABELS: Record<string, string> = {
  NEW: "Đơn mới",
  PREPARING: "Bếp đang pha chế / nấu",
  SERVED: "Đã giao tới máy",
  PAID: "Đã thu tiền",
  CANCELLED: "Đã hủy đơn",
  REFUNDED: "Đã hoàn tiền",
};

export function SseProvider({ children }: { children: ReactNode }) {
  const { actor, customer, can } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<SseStatus>("idle");
  const [recentEvents, setRecentEvents] = useState<LiveEventRecord[]>([]);
  const canRef = useRef(can);
  canRef.current = can;

  const isStaff = Boolean(actor);
  const activePrincipalKey = actor
    ? `emp:${actor.employee_id}:store:${actor.store_id}`
    : customer
      ? `cust:${customer.account_id}`
      : null;

  useEffect(() => {
    if (!activePrincipalKey) {
      setStatus("idle");
      return;
    }

    setStatus("connecting");
    const source = new EventSource("/api/v1/events/stream", { withCredentials: true });

    const onConnected = () => setStatus("live");
    const onRevoked = () => {
      setStatus("idle");
      source.close();
      toast.error("Phiên đăng nhập đã bị thu hồi hoặc hết hiệu lực. Vui lòng đăng nhập lại.");
      void queryClient.invalidateQueries({ queryKey: AUTH_SESSION_KEY });
    };
    source.addEventListener("stream.connected", onConnected);
    source.addEventListener("stream.revoked", onRevoked);
    source.onopen = () => setStatus("live");
    source.onerror = () => {
      setStatus(source.readyState === EventSource.CLOSED ? "idle" : "reconnecting");
    };

    const handleDomainEvent = (raw: MessageEvent) => {
      try {
        const parsed = JSON.parse(raw.data) as LiveEventRecord;
        const hasPerm = (perm: string) => !isStaff || canRef.current(perm);
        const canFloor = hasPerm("operate") || hasPerm("view_revenue");
        const canCustomers = hasPerm("view_customers") || hasPerm("operate_wallet");
        const canBilling = hasPerm("operate") || hasPerm("export_invoice") || hasPerm("view_revenue");
        const canPosKds = hasPerm("pos_view_orders");
        const canPosPay = hasPerm("pos_collect_payment") || hasPerm("view_revenue");
        const canPosReversal = hasPerm("pos_request_reversal") || hasPerm("pos_approve_reversal");
        const canMaint = hasPerm("maintenance_view");
        const isMaintIncident =
          "incident_id" in (parsed.payload ?? {}) || "incident_code" in (parsed.payload ?? {});

        setRecentEvents((prev) => [parsed, ...prev].slice(0, 25));

        if (parsed.event.startsWith("session.")) {
          if (canFloor) void queryClient.invalidateQueries({ queryKey: ["machines"] });
          if (canBilling) void queryClient.invalidateQueries({ queryKey: ["invoices"] });
          if (hasPerm("view_revenue")) void queryClient.invalidateQueries({ queryKey: ["revenue"] });
          if (!isStaff) void queryClient.invalidateQueries({ queryKey: ["portal"] });
        }
        if (parsed.event.startsWith("machine.")) {
          if (canFloor) void queryClient.invalidateQueries({ queryKey: ["machines"] });
          if (isMaintIncident && canMaint) {
            void queryClient.invalidateQueries({ queryKey: ["backoffice", "maintenance"] });
          }
          if (!isStaff) void queryClient.invalidateQueries({ queryKey: ["portal"] });
        }
        if (parsed.event.startsWith("wallet.") || parsed.event.startsWith("customer.")) {
          if (isStaff && canCustomers) void queryClient.invalidateQueries({ queryKey: ["customers"] });
          if (!isStaff) void queryClient.invalidateQueries({ queryKey: ["portal"] });
        }
        if (parsed.event.startsWith("invoice.") || parsed.event.startsWith("refund.")) {
          if (canBilling) {
            void queryClient.invalidateQueries({ queryKey: ["invoices"] });
            void queryClient.invalidateQueries({ queryKey: ["refunds"] });
          }
          if (isStaff && canCustomers) void queryClient.invalidateQueries({ queryKey: ["customers"] });
          if (hasPerm("view_revenue")) void queryClient.invalidateQueries({ queryKey: ["revenue"] });
        }
        if (parsed.event.startsWith("pos.") || parsed.event === "voucher.redeemed") {
          if (isStaff && canPosKds) void queryClient.invalidateQueries({ queryKey: ["pos"] });
          if (isStaff && canFloor) void queryClient.invalidateQueries({ queryKey: ["machines"] });
          if (isStaff && hasPerm("view_revenue")) void queryClient.invalidateQueries({ queryKey: ["revenue"] });
          if (!isStaff) void queryClient.invalidateQueries({ queryKey: ["portal"] });
        }
        if (parsed.event === "payment.intent_updated") {
          void queryClient.invalidateQueries({ queryKey: ["payment-intent"] });
          if (isStaff && canCustomers) void queryClient.invalidateQueries({ queryKey: ["customers"] });
          if (isStaff && canPosPay) void queryClient.invalidateQueries({ queryKey: ["pos"] });
          if (isStaff && hasPerm("view_revenue")) void queryClient.invalidateQueries({ queryKey: ["revenue"] });
          if (!isStaff) void queryClient.invalidateQueries({ queryKey: ["portal"] });
        }

        if (parsed.event.startsWith("reservation.")) {
          void queryClient.invalidateQueries({ queryKey: ["floor-3d"] });
          void queryClient.invalidateQueries({ queryKey: ["reservations"] });
          if (canFloor) void queryClient.invalidateQueries({ queryKey: ["machines"] });
          if (!isStaff) void queryClient.invalidateQueries({ queryKey: ["portal"] });
        }
        if (parsed.event.startsWith("session.") || parsed.event.startsWith("machine.") || parsed.event.startsWith("pos.")) {
          void queryClient.invalidateQueries({ queryKey: ["floor-3d"] });
        }

        // Keep AI Assistant live-telemetry sidebar synchronized in real time with every DB event
        if (
          isStaff &&
          (parsed.event.startsWith("session.") ||
            parsed.event.startsWith("machine.") ||
            parsed.event.startsWith("invoice.") ||
            parsed.event.startsWith("refund.") ||
            parsed.event.startsWith("pos.") ||
            parsed.event.startsWith("reservation.") ||
            parsed.event === "voucher.redeemed" ||
            parsed.event === "payment.intent_updated")
        ) {
          void queryClient.invalidateQueries({ queryKey: ["backoffice", "assistant-context"] });
        }

        if (parsed.event === "session.opened") {
          if (!isStaff || hasPerm("operate")) {
            toast.info(`Đã mở máy ${String(parsed.payload.machine_code ?? "")}`, {
              description: String(parsed.payload.customer_name ?? "Phiên mới bắt đầu"),
            });
          }
        } else if (parsed.event === "session.transferred") {
          if (!isStaff || hasPerm("operate")) {
            toast.info(
              `Chuyển máy ${String(parsed.payload.from_machine_code ?? "")} → ${String(parsed.payload.to_machine_code ?? "")}`,
              { description: String(parsed.payload.customer_name ?? "") },
            );
          }
        } else if (parsed.event === "session.checked_out") {
          if (!isStaff || hasPerm("operate")) {
            toast.success(`Đã thanh toán hóa đơn ${String(parsed.payload.invoice_code ?? "")}`);
          }
        } else if (parsed.event === "wallet.topped_up" || parsed.event === "wallet.updated") {
          if (!isStaff) {
            playCustomerChime();
            toast.success("Ví hội viên vừa được cập nhật số dư");
          } else if (canCustomers) {
            toast.success("Ví hội viên vừa được cập nhật số dư");
          }
        } else if (parsed.event === "payment.intent_updated") {
          const st = String(parsed.payload.status ?? "");
          const code = String(parsed.payload.code ?? "");
          if (st === "PAID" && (!isStaff || canCustomers || canPosPay)) {
            playCustomerChime();
            toast.success(`Thanh toán VietQR ${code} thành công!`);
          } else if (st === "UNDERPAID" && (!isStaff || canCustomers || canPosPay)) {
            toast.warning(`VietQR ${code}: chuyển khoản thiếu số tiền yêu cầu — cần đối soát!`);
          }
        } else if (parsed.event === "refund.requested") {
          if (canBilling) {
            toast.warning(`Có yêu cầu hoàn tiền mới (${String(parsed.payload.invoice_code ?? "")})`);
          }
        } else if (parsed.event === "refund.decided") {
          if (canBilling) {
            const st = String(parsed.payload.status ?? "");
            toast.info(
              st === "APPROVED"
                ? `Đã duyệt hoàn tiền ${String(parsed.payload.refund_code ?? "")}`
                : `Đã từ chối hoàn tiền ${String(parsed.payload.refund_code ?? "")}`,
            );
          }
        } else if (parsed.event === "pos.order_created") {
          const machine = String(parsed.payload.machine_code ?? "");
          const summary = String(parsed.payload.summary ?? parsed.payload.customer_name ?? "");
          if (isStaff) {
            if (canPosKds) {
              playKitchenBell();
              toast.warning(`Đơn bếp mới từ ${machine} (${String(parsed.payload.order_code ?? "")})`, {
                description: summary,
                duration: 6000,
              });
            }
          } else {
            playCustomerChime();
            toast.success(`Đã gửi đơn ${String(parsed.payload.order_code ?? "")} tới bếp!`);
          }
        } else if (parsed.event === "pos.order_updated") {
          const st = String(parsed.payload.status ?? "");
          const label = POS_STATUS_LABELS[st] ?? st;
          const code = String(parsed.payload.order_code ?? "");
          const machine = String(parsed.payload.machine_code ?? "");
          if (!isStaff) {
            playCustomerChime();
            if (st === "CANCELLED") {
              toast.error(`Đơn ${code} đã bị hủy`, {
                description: String(parsed.payload.cancel_reason ?? "Vui lòng liên hệ quầy"),
              });
            } else if (st === "SERVED") {
              toast.success(`Đơn ${code}: ${label}!`, {
                description: "Chúc bạn ngon miệng và leo rank mượt mà!",
              });
            } else {
              toast.info(`Đơn ${code}: ${label}`);
            }
          } else if (canPosKds) {
            toast.info(`POS ${code} (${machine}): ${label}`);
          }
        } else if (parsed.event === "pos.order_paid") {
          const code = String(parsed.payload.order_code ?? "");
          if (!isStaff) {
            playCustomerChime();
            toast.success(`Đã xác nhận thanh toán đơn ${code}`);
          } else if (canPosPay) {
            toast.success(`Đã thu tiền đơn POS ${code}`);
          }
        } else if (parsed.event === "pos.reversal_requested") {
          if (canPosReversal) {
            toast.warning("Có yêu cầu hủy/hoàn đơn POS chờ duyệt");
          }
        } else if (parsed.event === "pos.reversal_decided") {
          if (canPosReversal) {
            const st = String(parsed.payload.status ?? "");
            toast.info(
              st === "APPROVED" ? "Đã duyệt hủy/hoàn đơn POS" : "Đã từ chối yêu cầu hoàn đơn POS",
            );
          }
        } else if (parsed.event === "voucher.redeemed") {
          const code = String(parsed.payload.voucher_code ?? "");
          if (!isStaff) {
            playCustomerChime();
            toast.success(`Voucher ${code} đã được áp dụng thành công!`);
          }
        } else if (parsed.event === "reservation.created") {
          const mc = String(parsed.payload.machine_code ?? "");
          if (isStaff && hasPerm("operate")) {
            toast.info(`Có đặt giữ chỗ mới tại máy ${mc}`);
          }
        } else if (parsed.event === "reservation.updated") {
          const mc = String(parsed.payload.machine_code ?? "");
          const st = String(parsed.payload.status ?? "");
          if (st === "CONFIRMED") {
            if (!isStaff) playCustomerChime();
            toast.success(`Đã xác nhận cọc giữ chỗ máy ${mc}`);
          }
        } else if (parsed.event === "reservation.checked_in") {
          const mc = String(parsed.payload.machine_code ?? "");
          if (!isStaff) {
            playCustomerChime();
            toast.success(`Đã check-in mở máy ${mc} thành công!`);
          }
        } else if (parsed.event === "reservation.expired") {
          const mc = String(parsed.payload.machine_code ?? "");
          toast.info(`Phiếu giữ chỗ máy ${mc} đã tự động giải phóng do quá hạn`);
        }
      } catch {
        // Ignore non-JSON keep-alive frames
      }
    };

    for (const evtName of TRACKED_EVENTS) {
      source.addEventListener(evtName, handleDomainEvent);
    }

    return () => {
      source.removeEventListener("stream.connected", onConnected);
      source.removeEventListener("stream.revoked", onRevoked);
      for (const evtName of TRACKED_EVENTS) {
        source.removeEventListener(evtName, handleDomainEvent);
      }
      source.close();
    };
  }, [activePrincipalKey, isStaff, queryClient]);

  return (
    <SseContext.Provider
      value={{
        status,
        lastEvent: recentEvents[0] ?? null,
        recentEvents,
      }}
    >
      {children}
    </SseContext.Provider>
  );
}

export function useSse() {
  return useContext(SseContext);
}
