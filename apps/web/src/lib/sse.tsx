import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "./auth";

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
] as const;

export function SseProvider({ children }: { children: ReactNode }) {
  const { actor, customer } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<SseStatus>("idle");
  const [recentEvents, setRecentEvents] = useState<LiveEventRecord[]>([]);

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
    source.addEventListener("stream.connected", onConnected);
    source.onopen = () => setStatus("live");
    source.onerror = () => {
      setStatus(source.readyState === EventSource.CLOSED ? "idle" : "reconnecting");
    };

    const handleDomainEvent = (raw: MessageEvent) => {
      try {
        const parsed = JSON.parse(raw.data) as LiveEventRecord;
        setRecentEvents((prev) => [parsed, ...prev].slice(0, 20));

        if (parsed.event.startsWith("session.") || parsed.event.startsWith("machine.")) {
          void queryClient.invalidateQueries({ queryKey: ["machines"] });
          void queryClient.invalidateQueries({ queryKey: ["invoices"] });
          void queryClient.invalidateQueries({ queryKey: ["revenue"] });
        }
        if (parsed.event.startsWith("wallet.") || parsed.event.startsWith("customer.")) {
          void queryClient.invalidateQueries({ queryKey: ["customers"] });
          void queryClient.invalidateQueries({ queryKey: ["portal"] });
        }
        if (parsed.event.startsWith("invoice.") || parsed.event.startsWith("refund.")) {
          void queryClient.invalidateQueries({ queryKey: ["invoices"] });
          void queryClient.invalidateQueries({ queryKey: ["refunds"] });
          void queryClient.invalidateQueries({ queryKey: ["customers"] });
          void queryClient.invalidateQueries({ queryKey: ["revenue"] });
        }

        if (parsed.event === "session.opened") {
          toast.info(`Đã mở máy ${String(parsed.payload.machine_code ?? "")}`, {
            description: String(parsed.payload.customer_name ?? "Phiên mới bắt đầu"),
          });
        } else if (parsed.event === "session.transferred") {
          toast.info(
            `Chuyển máy ${String(parsed.payload.from_machine_code ?? "")} → ${String(parsed.payload.to_machine_code ?? "")}`,
            { description: String(parsed.payload.customer_name ?? "") },
          );
        } else if (parsed.event === "session.checked_out") {
          toast.success(`Đã thanh toán hóa đơn ${String(parsed.payload.invoice_code ?? "")}`);
        } else if (parsed.event === "wallet.topped_up") {
          toast.success("Ví khách hàng vừa được nạp tiền");
        } else if (parsed.event === "refund.requested") {
          toast.warning(`Có yêu cầu hoàn tiền mới (${String(parsed.payload.invoice_code ?? "")})`);
        } else if (parsed.event === "refund.decided") {
          const st = String(parsed.payload.status ?? "");
          toast.info(
            st === "APPROVED"
              ? `Đã duyệt hoàn tiền ${String(parsed.payload.refund_code ?? "")}`
              : `Đã từ chối hoàn tiền ${String(parsed.payload.refund_code ?? "")}`,
          );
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
      for (const evtName of TRACKED_EVENTS) {
        source.removeEventListener(evtName, handleDomainEvent);
      }
      source.close();
    };
  }, [activePrincipalKey, queryClient]);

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
