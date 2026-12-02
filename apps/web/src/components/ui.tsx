import {
  useEffect,
  useRef,
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-all duration-150 cursor-pointer",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-1 focus-visible:ring-offset-bg",
        "disabled:pointer-events-none disabled:opacity-45 active:scale-[0.985]",
        size === "sm" && "h-9 px-3.5 text-[13px]",
        size === "md" && "h-10 px-4 text-sm",
        size === "lg" && "h-11 px-5 text-[15px]",
        variant === "primary" &&
          "bg-gradient-to-b from-cyan-500 to-sky-600 text-white shadow-[0_1px_2px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.2)] hover:brightness-110",
        variant === "secondary" &&
          "border border-border bg-surface text-fg hover:border-border-strong hover:bg-surface-elevated",
        variant === "ghost" && "text-fg-muted hover:bg-surface-elevated hover:text-fg",
        variant === "danger" &&
          "border border-rose-500/30 bg-rose-500/12 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20",
        className,
      )}
    />
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("ch-skeleton rounded-lg", className)} />;
}

export function normalizeVndDigits(raw: string, allowNegative = false): string {
  const trimmed = raw.trim();
  const isNeg = allowNegative && trimmed.startsWith("-");
  const digits = trimmed.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  if (!digits) return isNeg ? "-" : "";
  return isNeg ? `-${digits}` : digits;
}

export function formatVndDigits(raw: string | number, allowNegative = false): string {
  const normalized = normalizeVndDigits(String(raw ?? ""), allowNegative);
  if (!normalized || normalized === "-") return normalized;
  const isNeg = normalized.startsWith("-");
  const digits = isNeg ? normalized.slice(1) : normalized;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return isNeg ? `-${grouped}` : grouped;
}

interface VndInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> {
  value: string | number;
  onValueChange: (rawDigits: string) => void;
  allowNegative?: boolean;
}

/**
 * Vietnamese currency input that auto-formats thousands with dots as you type
 * (100 -> 100, 1000 -> 1.000, 100000 -> 100.000) while keeping raw digit state
 * and preserving caret position during mid-string edits.
 */
export function VndInput({
  value,
  onValueChange,
  allowNegative = false,
  className,
  onKeyDown,
  ...props
}: VndInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const formatted = formatVndDigits(value, allowNegative);

  function restoreCaret(digitsBeforeCaret: number, hasLeadingMinus: boolean, nextFormatted: string) {
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el || document.activeElement !== el) return;
      if (digitsBeforeCaret === 0) {
        const pos = hasLeadingMinus && nextFormatted.startsWith("-") ? 1 : 0;
        el.setSelectionRange(pos, pos);
        return;
      }
      let seenDigits = 0;
      let pos = nextFormatted.length;
      for (let i = 0; i < nextFormatted.length; i++) {
        if (/\d/.test(nextFormatted[i])) {
          seenDigits += 1;
          if (seenDigits >= digitsBeforeCaret) {
            pos = i + 1;
            break;
          }
        }
      }
      el.setSelectionRange(pos, pos);
    });
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === "Backspace") {
      const el = e.currentTarget;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      if (start === end && start > 1 && el.value[start - 1] === ".") {
        e.preventDefault();
        // Delete the digit immediately before the dot separator
        const before = el.value.slice(0, start - 2);
        const after = el.value.slice(start);
        const combined = before + after;
        const digitsBefore = before.replace(/\D/g, "").length;
        const raw = normalizeVndDigits(combined, allowNegative);
        const nextFormatted = formatVndDigits(raw, allowNegative);
        onValueChange(raw);
        restoreCaret(digitsBefore, raw.startsWith("-"), nextFormatted);
      }
    }
  }

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const el = e.target;
    const caret = el.selectionStart ?? el.value.length;
    const beforeCaret = el.value.slice(0, caret);
    const digitsBefore = beforeCaret.replace(/\D/g, "").length;
    const raw = normalizeVndDigits(el.value, allowNegative);
    const nextFormatted = formatVndDigits(raw, allowNegative);
    onValueChange(raw);
    restoreCaret(digitsBefore, raw.startsWith("-"), nextFormatted);
  }

  return (
    <input
      ref={inputRef}
      {...props}
      type="text"
      inputMode={allowNegative ? "text" : "numeric"}
      autoComplete="off"
      value={formatted}
      onKeyDown={handleKeyDown}
      onChange={handleChange}
      className={cn("tabular-nums", className)}
    />
  );
}

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  maxWidthClass?: string;
  dismissible?: boolean;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidthClass = "max-w-lg",
  dismissible = true,
}: ModalProps) {
  useEffect(() => {
    if (!open || !dismissible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, dismissible]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={dismissible ? onClose : undefined}
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className={cn(
              "relative z-10 max-h-[90vh] w-full overflow-y-auto rounded-2xl border border-border-strong bg-surface p-6 shadow-2xl",
              maxWidthClass,
            )}
          >
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-fg">{title}</h2>
                {subtitle && <p className="mt-1 text-sm text-fg-muted">{subtitle}</p>}
              </div>
              {dismissible && (
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg p-1.5 text-fg-muted transition hover:bg-surface-elevated hover:text-fg cursor-pointer"
                  aria-label="Đóng"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
