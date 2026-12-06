import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bot,
  Cpu,
  Monitor,
  Package,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import type { AssistantChatResponse } from "@cyberhub/api-contract";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { Button, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatVnd } from "@/lib/utils";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  meta?: {
    provider: string;
    model: string;
    citations: AssistantChatResponse["citations"];
  };
}

const SUGGESTED_PROMPTS_ANALYTICS = [
  "Kiểm tra doanh thu hôm nay (giờ máy + POS) của quán tại thời điểm hiện tại?",
  "Tổng hợp nhanh doanh thu, khung giờ vàng và top máy hiệu suất cao nhất?",
  "Kiểm tra các nguyên liệu tồn kho sắp chạm ngưỡng cần đặt hàng?",
  "Có sự cố bảo trì nào đang mở hoặc máy nào cần ưu tiên xử lý không?",
];

const SUGGESTED_PROMPTS_KNOWLEDGE = [
  "Xin chào",
  "Quy trình nạp ví VietQR và hoàn HĐ Maker-Checker như thế nào?",
  "Xem SĐT khách bị giới hạn DLP bao nhiêu lần và vượt ngưỡng bị gì?",
  "Giải thích nhanh các từ viết tắt: KDS, BOM, SoD, 2FA, PII, NĐ13?",
];

export function AiAssistantPage() {
  const { actor, can } = useAuth();
  const queryClient = useQueryClient();
  const canAnalytics = can("view_revenue");
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [mode, setMode] = useState<"analytics" | "knowledge">(canAnalytics ? "analytics" : "knowledge");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Xin chào! Tôi là **Trợ lý AI CyberHub Manager** (kết hợp kho tri thức chuẩn v2 & số liệu vận hành thực tế lọc theo RBAC, không truy xuất PII). Bạn có thể hỏi bằng tiếng Việt tự nhiên hoặc dùng từ viết tắt như `VietQR`, `SĐT`, `HĐ`, `2FA`, `DLP`, `KDS`, `BOM`, `NĐ13`.",
    },
  ]);

  const contextQuery = useQuery({
    queryKey: ["backoffice", "assistant-context", days],
    queryFn: () => api.backoffice.assistantContext(days),
  });

  const chatMutation = useMutation({
    mutationFn: (question: string) => api.backoffice.assistantChat({ question, mode, days }),
    onSuccess: (res) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          role: "assistant",
          text: res.answer,
          meta: {
            provider: res.provider,
            model: res.model,
            citations: res.citations,
          },
        },
      ]);
      void queryClient.invalidateQueries({ queryKey: ["backoffice", "assistant-context"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Trợ lý AI hiện không phản hồi");
    },
  });

  function sendQuestion(text: string) {
    const clean = text.trim();
    if (!clean || chatMutation.isPending) return;
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text: clean }]);
    setInput("");
    chatMutation.mutate(clean);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    sendQuestion(input);
  }

  const ctx = contextQuery.data as
    | {
        gemini_configured?: boolean;
        gemini_model?: string;
        machines?: { total: number; in_use: number; maintenance: number; utilization_percent: number };
        revenue?: {
          total_revenue: number;
          invoice_count: number;
          today_revenue?: number;
          today_invoice_count?: number;
        } | null;
        today_summary?: {
          date: string;
          usage_revenue: number | null;
          invoice_count: number | null;
          pos_paid_revenue: number;
          pos_paid_orders: number;
          combined_revenue: number | null;
        };
        pos?: { open_orders: number; paid_revenue: number };
        inventory_alerts?: { name: string; available: number; reorder_point: number; unit: string }[];
        maintenance_open?: { code: string; machine_code: string; title: string; severity: string }[];
        shift_status?: string;
      }
    | undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-cyan-600 dark:text-cyan-400">
            <Sparkles className="h-4 w-4" />
            <span>{actor?.store_name} • Gemini AI &amp; Live Operational Grounding</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">Trợ lý Quản trị AI</h1>
          <p className="mt-1.5 text-[15px] text-fg-muted">
            Hỏi đáp doanh thu, cảnh báo kho, bảo trì thiết bị và đề xuất vận hành dựa trên dữ liệu sống theo quyền RBAC.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-border bg-surface p-1">
            {([7, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={cn(
                  "rounded-lg px-3.5 py-1.5 font-mono text-xs font-semibold cursor-pointer",
                  days === d ? "bg-cyan-500/15 text-cyan-600 dark:text-cyan-300" : "text-fg-muted",
                )}
              >
                {d}d
              </button>
            ))}
          </div>
          {canAnalytics && (
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as "analytics" | "knowledge")}
              className="h-10 rounded-xl border border-border bg-surface px-3.5 text-sm font-semibold text-fg"
            >
              <option value="analytics">Phân tích doanh thu &amp; KPI</option>
              <option value="knowledge">Vận hành &amp; Quy trình</option>
            </select>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Telemetry Grounding Rail */}
        <div className="min-w-0 space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-base font-bold text-fg">
                <Cpu className="h-4.5 w-4.5 text-cyan-500" />
                Ngữ cảnh dữ liệu sống
              </span>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 font-mono text-xs font-bold",
                  ctx?.gemini_configured
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300",
                )}
              >
                {ctx?.gemini_configured ? "GEMINI API LIVE" : "GROUNDED ENGINE"}
              </span>
            </div>

            {contextQuery.isLoading ? (
              <Skeleton className="mt-4 h-44 rounded-xl" />
            ) : (
              <div className="mt-4 space-y-3 text-sm">
                <div className="flex items-center justify-between rounded-xl bg-surface-elevated/60 p-3.5">
                  <span className="flex items-center gap-2 text-fg-muted">
                    <Monitor className="h-4 w-4 text-cyan-500" /> Công suất máy
                  </span>
                  <strong className="font-mono text-fg tabular-nums">
                    {ctx?.machines?.in_use ?? 0}/{ctx?.machines?.total ?? 0} ({ctx?.machines?.utilization_percent ?? 0}%)
                  </strong>
                </div>

                {ctx?.revenue && (
                  <>
                    <div className="flex items-center justify-between rounded-xl border border-emerald-500/20 bg-emerald-500/8 p-3.5">
                      <span className="text-fg-muted">
                        Doanh thu hôm nay ({ctx.today_summary?.date ?? "Live"})
                      </span>
                      <strong className="font-mono text-emerald-600 dark:text-emerald-300 tabular-nums">
                        {formatVnd(ctx.today_summary?.combined_revenue ?? ctx.revenue.today_revenue ?? 0)}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between rounded-xl bg-surface-elevated/60 p-3.5">
                      <span className="text-fg-muted">Doanh thu ({days} ngày)</span>
                      <strong className="font-mono text-emerald-600 dark:text-emerald-300 tabular-nums">
                        {formatVnd(ctx.revenue.total_revenue)}
                      </strong>
                    </div>
                  </>
                )}

                <div className="flex items-center justify-between rounded-xl bg-surface-elevated/60 p-3.5">
                  <span className="flex items-center gap-2 text-fg-muted">
                    <Package className="h-4 w-4 text-amber-500" /> Cảnh báo kho
                  </span>
                  <strong className="font-mono text-amber-600 dark:text-amber-300 tabular-nums">
                    {ctx?.inventory_alerts?.length ?? 0} mặt hàng
                  </strong>
                </div>

                <div className="flex items-center justify-between rounded-xl bg-surface-elevated/60 p-3.5">
                  <span className="flex items-center gap-2 text-fg-muted">
                    <Wrench className="h-4 w-4 text-rose-500" /> Sự cố bảo trì mở
                  </span>
                  <strong className="font-mono text-rose-600 dark:text-rose-300 tabular-nums">
                    {ctx?.maintenance_open?.length ?? 0} sự cố
                  </strong>
                </div>
              </div>
            )}

            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3.5 text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                An toàn tuyệt đối: Không cấp quyền SQL, không gửi dữ liệu cá nhân (SĐT/mật khẩu) tới AI và mọi câu trả lời đều kèm nguồn [S1]/[S2].
              </span>
            </div>
          </div>

          {(ctx?.inventory_alerts?.length ?? 0) > 0 && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/8 p-4 text-sm">
              <div className="flex items-center gap-1.5 font-bold text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4" />
                Nguyên liệu sắp chạm ngưỡng
              </div>
              <ul className="mt-2.5 space-y-1.5 text-fg-muted">
                {ctx!.inventory_alerts!.map((a) => (
                  <li key={a.name} className="flex justify-between">
                    <span>{a.name}</span>
                    <span className="font-mono font-bold text-fg">
                      {a.available}/{a.reorder_point} {a.unit}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Right Chat Surface */}
        <div className="flex h-[560px] min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm sm:h-[640px] lg:col-span-8">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={cn("flex gap-3", msg.role === "user" ? "justify-end" : "justify-start")}
              >
                {msg.role === "assistant" && (
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 ring-1 ring-cyan-500/30">
                    <Bot className="h-4.5 w-4.5" />
                  </div>
                )}
                <div
                  className={cn(
                    "max-w-[85%] rounded-2xl px-4 py-3.5 text-[15px] leading-relaxed",
                    msg.role === "user"
                      ? "bg-gradient-to-br from-cyan-500 to-sky-600 text-white"
                      : "border border-border bg-surface-elevated/70 text-fg",
                  )}
                >
                  {msg.role === "assistant" ? (
                    <ChatMarkdown text={msg.text} />
                  ) : (
                    <div className="whitespace-pre-wrap">{msg.text}</div>
                  )}
                  {msg.meta && (
                    <div className="mt-3.5 border-t border-border pt-2.5 text-xs text-fg-subtle">
                      <div className="flex flex-wrap gap-2">
                        {msg.meta.citations.map((c) => (
                          <span
                            key={c.id}
                            className="rounded-md bg-surface px-2.5 py-0.5 font-mono text-xs text-fg-muted ring-1 ring-border"
                          >
                            [{c.id}] {c.title}
                          </span>
                        ))}
                      </div>
                      <div className="mt-1.5 font-mono text-xs">
                        Engine: {msg.meta.provider} ({msg.meta.model})
                      </div>
                    </div>
                  )}
                </div>
                {msg.role === "user" && (
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-elevated text-fg-muted ring-1 ring-border">
                    <User className="h-4.5 w-4.5" />
                  </div>
                )}
              </div>
            ))}
            {chatMutation.isPending && (
              <div className="flex items-center gap-2 text-sm text-fg-muted">
                <span className="h-2 w-2 animate-ping rounded-full bg-cyan-400" />
                Đang tổng hợp dữ liệu vận hành...
              </div>
            )}
          </div>

          {/* Suggested Prompts */}
          <div className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-border bg-surface-elevated/35 px-4 py-2.5">
            {(mode === "analytics" ? SUGGESTED_PROMPTS_ANALYTICS : SUGGESTED_PROMPTS_KNOWLEDGE).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => sendQuestion(q)}
                className="shrink-0 whitespace-nowrap rounded-full border border-border bg-surface px-3 py-1 text-xs text-fg-muted transition hover:border-cyan-500/40 hover:text-fg cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>

          {/* Composer */}
          <form onSubmit={handleSubmit} className="flex shrink-0 items-center gap-2 border-t border-border p-3.5">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Hỏi trợ lý về doanh thu, tồn kho, bảo trì..."
              className="h-11 min-w-0 flex-1 rounded-xl border border-border-strong bg-surface-elevated px-3.5 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
            />
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="shrink-0"
              disabled={!input.trim() || chatMutation.isPending}
            >
              <Send className="h-4 w-4" />
              Gửi
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
