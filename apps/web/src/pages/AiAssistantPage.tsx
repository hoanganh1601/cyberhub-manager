import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bot,
  Cpu,
  Lock,
  Monitor,
  Package,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  User,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import type { AssistantChatResponse, AssistantHistoryTurn } from "@cyberhub/api-contract";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { Button, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { isSeparatedAdminSession } from "@/lib/rbac";
import { cn, formatVnd } from "@/lib/utils";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  feedback?: "up" | "down";
  meta?: {
    provider: string;
    model: string;
    citations: AssistantChatResponse["citations"];
    chunk_ids: string[];
    top_score: number | null;
    retrieval_mode: string;
    mode: "analytics" | "knowledge";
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

const SUGGESTED_PROMPTS_ADMIN = [
  "Xác thực 2 lớp 2FA TOTP bắt buộc cho vai trò nào và cấp mấy mã khôi phục?",
  "Nhân sự mất điện thoại và hết mã 2FA thì Admin xử lý reset-2fa khẩn cấp thế nào?",
  "Cấu hình khóa IP VPN Backoffice và ngắt luồng SSE realtime khi thu hồi phiên ra sao?",
  "Trong chế độ phân quyền separated, ADMIN khác DIRECTOR và MANAGER ở điểm nào?",
];

export function AiAssistantPage() {
  const { actor, session, can } = useAuth();
  const queryClient = useQueryClient();
  const isAdminKnowledgeOnly = isSeparatedAdminSession(actor, session);
  const canAnalytics = can("view_revenue") && !isAdminKnowledgeOnly;
  const canViewFeedbackSummary =
    actor?.role === "ADMIN" || actor?.role === "MANAGER" || actor?.role === "DIRECTOR";

  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [mode, setMode] = useState<"analytics" | "knowledge">(canAnalytics ? "analytics" : "knowledge");
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const welcomeMessage: ChatMessage = {
    id: "welcome",
    role: "assistant",
    text: isAdminKnowledgeOnly
      ? "Xin chào! Tôi là **Trợ lý Tri thức Quản trị & Bảo mật CyberHub Manager** (chế độ `knowledge`-only, không truy cập doanh thu/dữ liệu kinh doanh, không PII). Tôi nhớ ngữ cảnh hội thoại nhiều lượt — bạn có thể hỏi về **2FA TOTP**, **`reset-2fa`**, **Zero-Trust IP allowlist**, **mã hóa PII AES-256**, **DLP** hoặc **RBAC separated**."
      : "Xin chào! Tôi là **Trợ lý AI CyberHub Manager** (kết hợp kho tri thức chuẩn v2 Hybrid RRF, nhớ ngữ cảnh nhiều lượt & số liệu vận hành thực tế lọc theo RBAC, không truy xuất PII). Bạn có thể hỏi bằng tiếng Việt tự nhiên hoặc dùng từ viết tắt như `VietQR`, `SĐT`, `HĐ`, `2FA`, `DLP`, `KDS`, `BOM`, `NĐ13`.",
  };

  const [messages, setMessages] = useState<ChatMessage[]>([welcomeMessage]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const contextQuery = useQuery({
    queryKey: ["backoffice", "assistant-context", days],
    queryFn: () => api.backoffice.assistantContext(days),
  });

  const feedbackSummaryQuery = useQuery({
    queryKey: ["backoffice", "assistant-feedback-summary"],
    queryFn: () => api.backoffice.assistantFeedbackSummary(),
    enabled: canViewFeedbackSummary,
  });

  const chatMutation = useMutation({
    mutationFn: (payload: {
      question: string;
      mode: "analytics" | "knowledge";
      days: 7 | 30 | 90;
      history: AssistantHistoryTurn[];
    }) => api.backoffice.assistantChat(payload),
    onSuccess: (res, vars) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          role: "assistant",
          text: res.answer,
          meta: {
            provider: res.provider,
            model: res.model,
            citations: res.citations ?? [],
            chunk_ids: res.chunk_ids ?? [],
            top_score: res.top_score ?? null,
            retrieval_mode: res.retrieval_mode ?? "lexical_only",
            mode: vars.mode,
          },
        },
      ]);
      void queryClient.invalidateQueries({ queryKey: ["backoffice", "assistant-context"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Trợ lý AI hiện không phản hồi");
    },
  });

  const feedbackMutation = useMutation({
    mutationFn: (payload: {
      messageId: string;
      helpful: boolean;
      chunk_ids: string[];
      top_score: number | null;
      provider: string;
      mode: "analytics" | "knowledge";
    }) =>
      api.backoffice.assistantFeedback({
        helpful: payload.helpful,
        chunk_ids: payload.chunk_ids,
        top_score: payload.top_score,
        provider: payload.provider,
        mode: payload.mode,
      }),
    onSuccess: (_res, vars) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === vars.messageId ? { ...m, feedback: vars.helpful ? "up" : "down" } : m,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ["backoffice", "assistant-feedback-summary"] });
      toast.success(
        vars.helpful
          ? "Đã ghi nhận đánh giá hữu ích (không lưu PII)."
          : "Đã ghi nhận phản hồi để ưu tiên tối ưu kho tri thức.",
      );
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể gửi đánh giá lúc này");
    },
  });

  function sendQuestion(text: string) {
    const clean = text.trim();
    if (!clean || chatMutation.isPending) return;
    const activeMode: "analytics" | "knowledge" = isAdminKnowledgeOnly ? "knowledge" : mode;
    const history: AssistantHistoryTurn[] = messages
      .filter((m) => m.id !== "welcome")
      .slice(-10)
      .map((m) => ({
        role: m.role,
        text: m.text.slice(0, 800),
      }));
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text: clean }]);
    setInput("");
    chatMutation.mutate({ question: clean, mode: activeMode, days, history });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    sendQuestion(input);
  }

  function resetConversation() {
    setMessages([welcomeMessage]);
    setInput("");
  }

  const ctx = contextQuery.data as
    | {
        knowledge_only?: boolean;
        gemini_configured?: boolean;
        hybrid_rrf_enabled?: boolean;
        gemini_model?: string;
        machines?: { total: number; in_use: number; maintenance: number; utilization_percent: number } | null;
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
        } | null;
        pos?: { open_orders: number; paid_revenue: number } | null;
        inventory_alerts?: { name: string; available: number; reorder_point: number; unit: string }[];
        maintenance_open?: { code: string; machine_code: string; title: string; severity: string }[];
        shift_status?: string;
      }
    | undefined;

  const knowledgeOnly = isAdminKnowledgeOnly || Boolean(ctx?.knowledge_only);
  const suggestedPrompts = knowledgeOnly
    ? SUGGESTED_PROMPTS_ADMIN
    : mode === "analytics"
      ? SUGGESTED_PROMPTS_ANALYTICS
      : SUGGESTED_PROMPTS_KNOWLEDGE;
  const fbSummary = feedbackSummaryQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-cyan-600 dark:text-cyan-400">
            <Sparkles className="h-4 w-4" />
            <span>
              {actor?.store_name} •{" "}
              {knowledgeOnly
                ? "ADMIN Knowledge-Only RAG (Zero-Telemetry)"
                : "Hybrid RRF RAG & Live Operational Grounding"}
            </span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">
            {knowledgeOnly ? "Trợ lý Tri thức Quản trị & Bảo mật" : "Trợ lý Quản trị AI"}
          </h1>
          <p className="mt-1.5 text-[15px] text-fg-muted">
            {knowledgeOnly
              ? "Tra cứu chính sách 2FA TOTP, Zero-Trust, mã hóa PII/DLP và phân quyền tách biệt RBAC (khóa hoàn toàn số liệu doanh thu)."
              : "Hỏi đáp nhiều lượt về doanh thu, cảnh báo kho, bảo trì thiết bị và quy trình nghiệp vụ dựa trên dữ liệu sống theo RBAC."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!knowledgeOnly && (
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
          )}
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
          <Button type="button" variant="secondary" size="md" onClick={resetConversation}>
            <RotateCcw className="h-4 w-4" />
            Hội thoại mới
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Grounding Rail */}
        <div className="min-w-0 space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-base font-bold text-fg">
                <Cpu className="h-4.5 w-4.5 text-cyan-500" />
                {knowledgeOnly ? "Phạm vi Tri thức ADMIN" : "Ngữ cảnh dữ liệu sống"}
              </span>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 font-mono text-xs font-bold",
                  ctx?.gemini_configured
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300",
                )}
              >
                {ctx?.gemini_configured ? "HYBRID RRF + GEMINI" : "GROUNDED ENGINE"}
              </span>
            </div>

            {contextQuery.isLoading ? (
              <Skeleton className="mt-4 h-44 rounded-xl" />
            ) : knowledgeOnly ? (
              <div className="mt-4 space-y-3 text-sm">
                <div className="flex items-center justify-between rounded-xl border border-indigo-500/25 bg-indigo-500/8 p-3.5">
                  <span className="flex items-center gap-2 text-fg-muted">
                    <Lock className="h-4 w-4 text-indigo-500" /> Chế độ tách quyền
                  </span>
                  <strong className="font-mono text-indigo-600 dark:text-indigo-300">KNOWLEDGE ONLY</strong>
                </div>
                <div className="rounded-xl bg-surface-elevated/60 p-3.5 text-xs leading-relaxed text-fg-muted">
                  Tài khoản <strong className="text-fg">ADMIN</strong> chỉ truy vấn kho tài liệu quản trị &amp; bảo mật đã phê duyệt (<code className="text-fg">admin/*</code>, <code className="text-fg">shared/*</code>). Mọi dữ liệu doanh thu, dàn máy, POS và tồn kho được khóa hoàn toàn.
                </div>
              </div>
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
                An toàn tuyệt đối: Không cấp quyền SQL, không gửi dữ liệu cá nhân (SĐT/mật khẩu) tới AI, nhớ ngữ cảnh 5 lượt gần nhất và mọi câu trả lời đều gắn nguồn [S1]/[S2].
              </span>
            </div>
          </div>

          {canViewFeedbackSummary && fbSummary && fbSummary.total_feedback > 0 && (
            <div className="rounded-2xl border border-border bg-surface p-4 text-sm shadow-sm">
              <div className="flex items-center justify-between">
                <span className="font-bold text-fg">Chất lượng RAG (Zero-PII)</span>
                <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-300">
                  {fbSummary.helpful_rate != null ? `${Math.round(fbSummary.helpful_rate * 100)}% hữu ích` : "—"}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-4 font-mono text-xs text-fg-muted">
                <span>👍 {fbSummary.helpful_count}</span>
                <span>👎 {fbSummary.unhelpful_count}</span>
                <span>Tổng: {fbSummary.total_feedback}</span>
              </div>
            </div>
          )}

          {!knowledgeOnly && (ctx?.inventory_alerts?.length ?? 0) > 0 && (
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
          <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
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
                      {msg.meta.citations.length > 0 && (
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
                      )}
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs">
                          Engine: {msg.meta.provider} ({msg.meta.model})
                          {msg.meta.retrieval_mode === "hybrid_rrf" ? " · Hybrid RRF" : ""}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(msg.feedback) || feedbackMutation.isPending}
                            onClick={() =>
                              feedbackMutation.mutate({
                                messageId: msg.id,
                                helpful: true,
                                chunk_ids: msg.meta!.chunk_ids,
                                top_score: msg.meta!.top_score,
                                provider: msg.meta!.provider,
                                mode: msg.meta!.mode,
                              })
                            }
                            className={cn(
                              "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition cursor-pointer disabled:cursor-default",
                              msg.feedback === "up"
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/35"
                                : "text-fg-muted hover:bg-surface hover:text-emerald-600 dark:hover:text-emerald-300",
                            )}
                          >
                            <ThumbsUp className="h-3.5 w-3.5" />
                            <span>Hữu ích</span>
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(msg.feedback) || feedbackMutation.isPending}
                            onClick={() =>
                              feedbackMutation.mutate({
                                messageId: msg.id,
                                helpful: false,
                                chunk_ids: msg.meta!.chunk_ids,
                                top_score: msg.meta!.top_score,
                                provider: msg.meta!.provider,
                                mode: msg.meta!.mode,
                              })
                            }
                            className={cn(
                              "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition cursor-pointer disabled:cursor-default",
                              msg.feedback === "down"
                                ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-1 ring-rose-500/35"
                                : "text-fg-muted hover:bg-surface hover:text-rose-600 dark:hover:text-rose-300",
                            )}
                          >
                            <ThumbsDown className="h-3.5 w-3.5" />
                            <span>Chưa đúng</span>
                          </button>
                        </div>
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
                {knowledgeOnly ? "Đang tra cứu tài liệu bảo mật & quản trị..." : "Đang tổng hợp dữ liệu vận hành..."}
              </div>
            )}
          </div>

          {/* Suggested Prompts */}
          <div className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-border bg-surface-elevated/35 px-4 py-2.5">
            {suggestedPrompts.map((q) => (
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
              placeholder={
                knowledgeOnly
                  ? "Hỏi về 2FA TOTP, reset-2fa, IP allowlist, PII/DLP, RBAC..."
                  : "Hỏi trợ lý về doanh thu, tồn kho, bảo trì hoặc quy trình..."
              }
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
