import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bot,
  MessageCircle,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  User,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { AssistantChatResponse, AssistantHistoryTurn } from "@cyberhub/api-contract";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { api, CyberHubApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

interface CustomerChatMessage {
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
  };
}

const WELCOME_MESSAGE: CustomerChatMessage = {
  id: "welcome",
  role: "assistant",
  text:
    "Xin chào! Tôi là **Trợ lý AI Cổng Hội viên CyberHub**. Tôi nhớ ngữ cảnh hội thoại để bạn hỏi nối tiếp tự nhiên — hãy hỏi về **VietQR**, **điều kiện mở máy**, **tích điểm & hạng thành viên**, **Game Center** hoặc **quyền riêng tư Nghị định 13** (không truy xuất thông tin cá nhân).",
};

const CUSTOMER_PROMPTS = [
  "Cách tự nạp ví VietQR và hạn mức tối đa?",
  "Nếu chuyển thiếu tiền VietQR thì xử lý sao?",
  "Cần số dư tối thiểu bao nhiêu phút để mở máy?",
  "Điều kiện đóng & ẩn danh tài khoản theo NĐ13?",
];

export function CustomerAssistantWidget({ previewMode = false }: { previewMode?: boolean }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<CustomerChatMessage[]>([WELCOME_MESSAGE]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open]);

  const chatMutation = useMutation({
    mutationFn: (payload: { question: string; history: AssistantHistoryTurn[] }) =>
      api.portal.assistantChat(payload),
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
            citations: res.citations ?? [],
            chunk_ids: res.chunk_ids ?? [],
            top_score: res.top_score ?? null,
            retrieval_mode: res.retrieval_mode ?? "lexical_only",
          },
        },
      ]);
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
    }) =>
      api.portal.assistantFeedback({
        helpful: payload.helpful,
        chunk_ids: payload.chunk_ids,
        top_score: payload.top_score,
        provider: payload.provider,
        mode: "knowledge",
      }),
    onSuccess: (_res, vars) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === vars.messageId ? { ...m, feedback: vars.helpful ? "up" : "down" } : m,
        ),
      );
      toast.success(vars.helpful ? "Cảm ơn đánh giá hữu ích của bạn!" : "Đã ghi nhận phản hồi để cải thiện tài liệu.");
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể gửi phản hồi lúc này");
    },
  });

  function sendQuestion(text: string) {
    const clean = text.trim();
    if (!clean || chatMutation.isPending || previewMode) return;
    const history: AssistantHistoryTurn[] = messages
      .filter((m) => m.id !== "welcome")
      .slice(-10)
      .map((m) => ({
        role: m.role,
        text: m.text.slice(0, 800),
      }));
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text: clean }]);
    setInput("");
    chatMutation.mutate({ question: clean, history });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    sendQuestion(input);
  }

  function resetChat() {
    setMessages([WELCOME_MESSAGE]);
    setInput("");
  }

  return (
    <>
      {/* Floating Chat Trigger Bubble */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Đóng Trợ lý AI Hội viên" : "Mở Trợ lý AI Hội viên"}
        className="fixed right-4 bottom-5 z-40 flex h-14 items-center gap-2.5 rounded-full border border-cyan-400/40 bg-gradient-to-r from-cyan-500 via-sky-500 to-indigo-600 px-4 text-sm font-bold text-white shadow-[0_12px_36px_rgba(6,182,212,0.45)] transition hover:scale-[1.03] active:scale-[0.98] cursor-pointer sm:right-6 sm:bottom-6"
      >
        {open ? (
          <X className="h-5 w-5" />
        ) : (
          <>
            <span className="relative flex h-6 w-6 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/40 opacity-60" />
              <MessageCircle className="relative h-5 w-5" />
            </span>
            <span className="hidden sm:inline">Hỏi Trợ lý AI</span>
          </>
        )}
      </button>

      {/* Floating Chat Popover */}
      <AnimatePresence>
        {open && (
          <motion.section
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            aria-label="Trợ lý AI Cổng Hội viên CyberHub"
            className="fixed right-4 bottom-22 z-40 flex h-[min(74vh,560px)] w-[min(calc(100vw-2rem),410px)] flex-col overflow-hidden rounded-3xl border border-cyan-400/25 bg-[#0b1222]/96 text-slate-100 shadow-[0_24px_64px_rgba(2,6,23,0.78)] backdrop-blur-xl sm:right-6 sm:bottom-24"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-gradient-to-r from-cyan-500/15 via-sky-500/10 to-indigo-500/15 px-4 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/35">
                  <Sparkles className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-white">Trợ lý Hội viên AI</div>
                  <div className="flex items-center gap-1.5 text-[11px] text-cyan-300/90">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Zero-PII · Nhớ ngữ cảnh nhiều lượt</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={resetChat}
                  title="Bắt đầu cuộc trò chuyện mới"
                  className="rounded-lg p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  title="Đóng cửa sổ chat"
                  className="rounded-lg p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {previewMode && (
              <div className="border-b border-amber-400/25 bg-amber-500/12 px-4 py-2 text-xs text-amber-200">
                Chế độ xem trước dành cho quản trị — đăng nhập bằng tài khoản Hội viên tại <code>/customer</code> để trò chuyện trực tiếp.
              </div>
            )}

            {/* Messages */}
            <div ref={scrollRef} className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={cn("flex gap-2.5", msg.role === "user" ? "justify-end" : "justify-start")}
                >
                  {msg.role === "assistant" && (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/30">
                      <Bot className="h-3.5 w-3.5" />
                    </div>
                  )}
                  <div
                    className={cn(
                      "max-w-[84%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed",
                      msg.role === "user"
                        ? "bg-gradient-to-br from-cyan-500 to-sky-600 text-white"
                        : "border border-white/10 bg-white/[0.05] text-slate-100",
                    )}
                  >
                    {msg.role === "assistant" ? (
                      <ChatMarkdown text={msg.text} />
                    ) : (
                      <div className="whitespace-pre-wrap">{msg.text}</div>
                    )}

                    {msg.meta && (
                      <div className="mt-2.5 border-t border-white/10 pt-2 text-[11px] text-slate-400">
                        {msg.meta.citations.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {msg.meta.citations.map((c) => (
                              <span
                                key={c.id}
                                className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-[10.5px] text-cyan-200 ring-1 ring-white/10"
                              >
                                [{c.id}] {c.title}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <span className="font-mono text-[10.5px] text-slate-400">
                            {msg.meta.retrieval_mode === "hybrid_rrf" ? "Hybrid RRF" : msg.meta.provider}
                          </span>
                          <div className="flex items-center gap-1">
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
                                })
                              }
                              className={cn(
                                "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition cursor-pointer disabled:cursor-default",
                                msg.feedback === "up"
                                  ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40"
                                  : "text-slate-400 hover:bg-white/10 hover:text-emerald-300",
                              )}
                              title="Hữu ích"
                            >
                              <ThumbsUp className="h-3 w-3" />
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
                                })
                              }
                              className={cn(
                                "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition cursor-pointer disabled:cursor-default",
                                msg.feedback === "down"
                                  ? "bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/40"
                                  : "text-slate-400 hover:bg-white/10 hover:text-rose-300",
                              )}
                              title="Chưa đúng"
                            >
                              <ThumbsDown className="h-3 w-3" />
                              <span>Chưa đúng</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                  {msg.role === "user" && (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-slate-300">
                      <User className="h-3.5 w-3.5" />
                    </div>
                  )}
                </div>
              ))}
              {chatMutation.isPending && (
                <div className="flex items-center gap-2 text-xs text-cyan-300">
                  <span className="h-2 w-2 animate-ping rounded-full bg-cyan-400" />
                  Đang tra cứu tài liệu chính sách hội viên...
                </div>
              )}
            </div>

            {/* Suggested Prompts */}
            <div className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-white/10 bg-white/[0.03] px-3 py-2">
              {CUSTOMER_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={previewMode || chatMutation.isPending}
                  onClick={() => sendQuestion(q)}
                  className="shrink-0 whitespace-nowrap rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[11.5px] text-slate-300 transition hover:border-cyan-400/45 hover:text-white cursor-pointer disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>

            {/* Composer */}
            <form onSubmit={handleSubmit} className="flex shrink-0 items-center gap-2 border-t border-white/10 p-3">
              <input
                value={input}
                disabled={previewMode}
                onChange={(e) => setInput(e.target.value)}
                placeholder={previewMode ? "Chế độ xem trước..." : "Hỏi về VietQR, mở máy, điểm, NĐ13..."}
                className="h-10 min-w-0 flex-1 rounded-xl border border-white/15 bg-white/[0.06] px-3 text-xs text-white placeholder:text-slate-400 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={previewMode || !input.trim() || chatMutation.isPending}
                className="flex h-10 items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-sky-600 px-3.5 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                Gửi
              </button>
            </form>
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
}
