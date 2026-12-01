import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Coins, Crown, Flame, Medal, Trophy } from "lucide-react";
import type { PortalGameLeaderboard } from "@cyberhub/api-contract";
import { Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

const MOCK_PREVIEW_LEADERBOARD: PortalGameLeaderboard = {
  period: "week",
  as_of: new Date().toISOString(),
  items: [
    {
      rank: 1,
      display_name: "Trần Văn B.",
      username: "tranvanbinh",
      coins_earned: 170,
      sessions: 3,
      best_prize: 100,
      current_balance: 170,
      is_me: false,
    },
    {
      rank: 2,
      display_name: "Lê Thị C.",
      username: "lethicuc",
      coins_earned: 90,
      sessions: 3,
      best_prize: 50,
      current_balance: 90,
      is_me: false,
    },
    {
      rank: 3,
      display_name: "Phạm Văn D.",
      username: "phamvanduc",
      coins_earned: 60,
      sessions: 2,
      best_prize: 50,
      current_balance: 60,
      is_me: false,
    },
    {
      rank: 4,
      display_name: "Hoàng Văn E.",
      username: "hoangvanem",
      coins_earned: 35,
      sessions: 2,
      best_prize: 20,
      current_balance: 135,
      is_me: true,
    },
  ],
  me: {
    rank: 4,
    display_name: "Hoàng Văn E.",
    username: "hoangvanem",
    coins_earned: 35,
    sessions: 2,
    best_prize: 20,
    current_balance: 135,
    is_me: true,
  },
};

function RankBadge({ rank }: { rank: number | null }) {
  if (rank === 1) {
    return (
      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/45">
        <Crown className="h-4 w-4" />
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-300/20 text-slate-200 ring-1 ring-slate-300/40">
        <Medal className="h-4 w-4" />
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-500/20 text-orange-300 ring-1 ring-orange-400/40">
        <Medal className="h-4 w-4" />
      </span>
    );
  }
  return (
    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/[0.06] font-mono text-xs font-bold text-slate-300">
      {rank ? `#${rank}` : "—"}
    </span>
  );
}

export function GameLeaderboardCard({ previewMode = false }: { previewMode?: boolean }) {
  const [period, setPeriod] = useState<"week" | "all">("week");

  const leaderboardQuery = useQuery({
    queryKey: ["portal", "game-leaderboard", period],
    queryFn: () => api.portal.gameLeaderboard(period, 10),
    enabled: !previewMode,
  });

  const data: PortalGameLeaderboard | undefined = previewMode
    ? { ...MOCK_PREVIEW_LEADERBOARD, period }
    : leaderboardQuery.data;

  return (
    <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-6 backdrop-blur-xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-display text-xl font-bold text-white">
            <Trophy className="h-5 w-5 text-amber-300" />
            Bảng xếp hạng Game Center
          </h3>
          <p className="mt-1 text-sm text-slate-300">
            Top hội viên săn xu nhiều nhất từ Vòng quay &amp; Mini-Game CyberHub.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-white/12 bg-slate-950/70 p-1">
          {(
            [
              ["week", "Tuần này (7 ngày)"],
              ["all", "Toàn thời gian"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPeriod(key)}
              className={cn(
                "rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer",
                period === key
                  ? "bg-gradient-to-r from-cyan-500/30 to-fuchsia-500/30 text-white ring-1 ring-cyan-400/40"
                  : "text-slate-400 hover:text-white",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {!previewMode && leaderboardQuery.isLoading ? (
        <div className="space-y-2.5">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-14 rounded-2xl" />
          ))}
        </div>
      ) : !data || data.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-center text-sm text-slate-300">
          Chưa có lượt nhận thưởng nào trong kỳ này — hãy chơi mini-game và quay thưởng để mở bảng xếp hạng!
        </div>
      ) : (
        <div className="space-y-2.5">
          {data.items.map((row) => (
            <div
              key={`${row.username}-${row.rank}`}
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 transition",
                row.is_me
                  ? "border-cyan-400/50 bg-cyan-500/12 shadow-[0_0_24px_-14px_rgba(34,211,238,0.8)]"
                  : row.rank === 1
                    ? "border-amber-400/35 bg-gradient-to-r from-amber-500/[0.1] via-slate-900/60 to-transparent"
                    : "border-white/8 bg-white/[0.03]",
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                <RankBadge rank={row.rank} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[15px] font-bold text-white">
                      {row.display_name}
                    </span>
                    {row.is_me && (
                      <span className="rounded-full bg-cyan-400/20 px-2 py-0.5 font-mono text-[11px] font-bold text-cyan-200">
                        Bạn
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-400">
                    <span>@{row.username}</span>
                    <span>•</span>
                    <span>{row.sessions} lượt rút thưởng</span>
                    {row.best_prize >= 50 && (
                      <span className="inline-flex items-center gap-1 rounded bg-fuchsia-500/20 px-1.5 py-0.2 text-[11px] font-semibold text-fuchsia-200">
                        <Flame className="h-3 w-3" />
                        Đỉnh {row.best_prize} xu
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="text-right">
                <div className="inline-flex items-center gap-1.5 font-mono text-base font-extrabold text-amber-300 tabular-nums">
                  <Coins className="h-4 w-4" />+{row.coins_earned.toLocaleString("vi-VN")} xu
                </div>
                <div className="font-mono text-xs text-slate-400 tabular-nums">
                  Ví hiện có: {row.current_balance.toLocaleString("vi-VN")} xu
                </div>
              </div>
            </div>
          ))}

          {/* Current customer rank summary if outside top list */}
          {data.me && data.me.rank === null && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-400/35 bg-cyan-500/[0.08] px-4 py-3">
              <div className="flex items-center gap-3">
                <RankBadge rank={null} />
                <div>
                  <div className="text-sm font-bold text-white">
                    Thứ hạng của bạn ({data.me.display_name})
                  </div>
                  <div className="text-xs text-slate-300">
                    {data.me.sessions > 0
                      ? `${data.me.sessions} lượt trong kỳ • Chơi thêm để lọt Top 10!`
                      : "Chơi mini-game & rút thưởng hôm nay để ghi tên lên bảng xếp hạng!"}
                  </div>
                </div>
              </div>
              <div className="font-mono text-sm font-bold text-amber-300 tabular-nums">
                +{data.me.coins_earned.toLocaleString("vi-VN")} xu • Ví {data.me.current_balance.toLocaleString("vi-VN")} xu
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
