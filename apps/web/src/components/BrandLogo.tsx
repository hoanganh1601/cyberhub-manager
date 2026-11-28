import { cn } from "@/lib/utils";

interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
  compact?: boolean;
  showVersion?: boolean;
  className?: string;
}

export function BrandLogo({
  size = "md",
  compact = false,
  showVersion = false,
  className,
}: BrandLogoProps) {
  const heightClass = {
    sm: "h-12",
    md: "h-16",
    lg: "h-24 sm:h-28",
  }[size];

  if (compact) {
    return (
      <div
        className={cn(
          "flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-950/90 p-1 ring-1 ring-cyan-500/25 dark:bg-slate-900/80",
          className,
        )}
      >
        <img
          src="/cyberhub_logo_dark.png"
          alt="CyberHub Manager"
          className="h-9 w-auto max-w-none object-cover object-left"
        />
      </div>
    );
  }

  return (
    <div className={cn("inline-flex items-center gap-3", className)}>
      <div className="inline-flex items-center rounded-2xl bg-slate-950/95 px-3.5 py-2 shadow-sm ring-1 ring-slate-800 dark:bg-transparent dark:p-0 dark:shadow-none dark:ring-0">
        <img
          src="/cyberhub_logo_dark.png"
          alt="CyberHub Manager"
          className={cn(
            heightClass,
            "w-auto object-contain select-none drop-shadow-[0_0_24px_rgba(34,211,238,0.22)]",
          )}
        />
      </div>
      {showVersion && (
        <span className="rounded-lg bg-cyan-500/15 px-2.5 py-1 font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-300 ring-1 ring-cyan-500/30">
          v2.0
        </span>
      )}
    </div>
  );
}
