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
    sm: "h-9",
    md: "h-11",
    lg: "h-14",
  }[size];

  if (compact) {
    return (
      <div
        className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-950/90 p-1 ring-1 ring-cyan-500/25 dark:bg-slate-900/80",
          className,
        )}
      >
        <img
          src="/cyberhub_logo_dark.png"
          alt="CyberHub Manager"
          className="h-8 w-auto max-w-none object-cover object-left"
        />
      </div>
    );
  }

  return (
    <div className={cn("inline-flex items-center gap-2.5", className)}>
      <div className="inline-flex items-center rounded-xl bg-slate-950/95 px-3 py-1.5 shadow-sm ring-1 ring-slate-800 dark:bg-transparent dark:p-0 dark:shadow-none dark:ring-0">
        <img
          src="/cyberhub_logo_dark.png"
          alt="CyberHub Manager"
          className={cn(heightClass, "w-auto object-contain select-none")}
        />
      </div>
      {showVersion && (
        <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-300 ring-1 ring-cyan-500/30">
          v2.0
        </span>
      )}
    </div>
  );
}
