import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  Lock,
  Pencil,
  Plus,
  Settings2,
  Sparkles,
  Ticket,
  Trash2,
  Tv,
  Unlock,
} from "lucide-react";
import { toast } from "sonner";
import { Button, Modal } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDateTime, formatVnd } from "@/lib/utils";

type RewardType = "FOOD_DISCOUNT" | "FREE_DRINK" | "PLAYTIME_CREDIT" | "MEMBER_POINTS";

interface PrizeDraft {
  label: string;
  coins: string;
  weight: string;
}

const REWARD_TYPE_LABELS: Record<RewardType, string> = {
  FOOD_DISCOUNT: "Giảm giá đồ ăn (VND)",
  FREE_DRINK: "Tặng đồ uống (VND)",
  PLAYTIME_CREDIT: "Cộng giờ chơi KM (VND)",
  MEMBER_POINTS: "Tặng điểm thành viên",
};

export function RewardsMarketingAdminPanel() {
  const { can } = useAuth();
  const qc = useQueryClient();

  const vouchersQuery = useQuery({
    queryKey: ["backoffice", "vouchers"],
    queryFn: () => api.backoffice.vouchers(),
  });
  const gameQuery = useQuery({
    queryKey: ["backoffice", "game"],
    queryFn: () => api.backoffice.game(),
  });
  const adsQuery = useQuery({
    queryKey: ["backoffice", "ads"],
    queryFn: () => api.backoffice.ads(),
  });

  // Issue manual voucher modal
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueCatalogId, setIssueCatalogId] = useState("");
  const [issueCustomerId, setIssueCustomerId] = useState("");

  // Create / edit reward catalog modal
  const [rewardModal, setRewardModal] = useState<{ open: boolean; item: Record<string, unknown> | null }>({
    open: false,
    item: null,
  });
  const [rwCode, setRwCode] = useState("");
  const [rwName, setRwName] = useState("");
  const [rwType, setRwType] = useState<RewardType>("FOOD_DISCOUNT");
  const [rwValue, setRwValue] = useState("20000");
  const [rwMinOrder, setRwMinOrder] = useState("50000");
  const [rwValidDays, setRwValidDays] = useState("30");
  const [rwCoinCost, setRwCoinCost] = useState("150");
  const [rwActive, setRwActive] = useState(true);
  const [rwAllStores, setRwAllStores] = useState(false);

  // Revoke voucher modal
  const [revokeTarget, setRevokeTarget] = useState<{ voucherId: number; code: string } | null>(null);
  const [revokeReason, setRevokeReason] = useState("");

  // Lucky wheel config modal
  const [gameModalOpen, setGameModalOpen] = useState(false);
  const [gmActive, setGmActive] = useState(true);
  const [gmLimit, setGmLimit] = useState("3");
  const [gmInterval, setGmInterval] = useState("5");
  const [gmPrizes, setGmPrizes] = useState<PrizeDraft[]>([]);

  // Lock customer coin wallet modal
  const [lockWalletOpen, setLockWalletOpen] = useState(false);
  const [lockAccountId, setLockAccountId] = useState("");
  const [lockReason, setLockReason] = useState("");

  // Rewarded ads settings modal
  const [adSettingsOpen, setAdSettingsOpen] = useState(false);
  const [adEnabled, setAdEnabled] = useState(true);
  const [adMode, setAdMode] = useState<"HOUSE" | "NETWORK">("HOUSE");
  const [adCap, setAdCap] = useState("3");
  const [adRewardType, setAdRewardType] = useState<"EXTRA_SPIN" | "COINS">("EXTRA_SPIN");
  const [adRewardAmount, setAdRewardAmount] = useState("1");

  // Ad creative modal
  const [creativeModal, setCreativeModal] = useState<{ open: boolean; item: Record<string, unknown> | null }>({
    open: false,
    item: null,
  });
  const [crCode, setCrCode] = useState("");
  const [crTitle, setCrTitle] = useState("");
  const [crBody, setCrBody] = useState("");
  const [crCta, setCrCta] = useState("Nhận ngay");
  const [crDuration, setCrDuration] = useState("15");
  const [crActive, setCrActive] = useState(true);

  const customersQuery = useQuery({
    queryKey: ["customers", ""],
    queryFn: () => api.customers.list(""),
    enabled: (issueOpen || lockWalletOpen) && can("view_customers"),
  });

  const canManageRewards = can("manage_rewards");
  const isChainRewardsAdmin = Boolean(vouchersQuery.data?.is_admin);
  const canConfigGame = Boolean(gameQuery.data?.can_configure);
  const canConfigAds = Boolean(adsQuery.data?.can_configure);

  const voucherCatalog = ((vouchersQuery.data?.catalog ?? []) as Record<string, unknown>[]);
  const voucherEvents = ((vouchersQuery.data?.events ?? []) as Record<string, unknown>[]);
  const gameConfig = (gameQuery.data?.game ?? {}) as Record<string, unknown>;
  const gameStats = (gameQuery.data?.stats ?? {}) as Record<string, number>;
  const lockedWallets = ((gameQuery.data?.locked ?? []) as Record<string, unknown>[]);
  const adsSettings = (adsQuery.data?.settings ?? {}) as Record<string, unknown>;
  const adsCreatives = ((adsQuery.data?.creatives ?? []) as Record<string, unknown>[]);

  function openRewardModal(item: Record<string, unknown> | null) {
    if (item) {
      setRwCode(String(item.code ?? ""));
      setRwName(String(item.name ?? ""));
      setRwType((String(item.reward_type ?? "FOOD_DISCOUNT") as RewardType) || "FOOD_DISCOUNT");
      setRwValue(String(item.value ?? 20000));
      setRwMinOrder(String(item.min_order_amount ?? 0));
      setRwValidDays(String(item.valid_days ?? 30));
      setRwCoinCost(item.coin_cost != null ? String(item.coin_cost) : "");
      setRwActive(Boolean(item.is_active ?? true));
      setRwAllStores(item.store_id == null);
    } else {
      setRwCode("");
      setRwName("");
      setRwType("FOOD_DISCOUNT");
      setRwValue("20000");
      setRwMinOrder("50000");
      setRwValidDays("30");
      setRwCoinCost("150");
      setRwActive(true);
      setRwAllStores(isChainRewardsAdmin);
    }
    setRewardModal({ open: true, item });
  }

  function openGameConfigModal() {
    setGmActive(Boolean(gameConfig.is_active ?? true));
    setGmLimit(String(gameConfig.daily_limit ?? 3));
    setGmInterval(String(gameConfig.min_interval_seconds ?? 5));
    const rawPrizes = (gameConfig.prizes ?? []) as Record<string, unknown>[];
    setGmPrizes(
      rawPrizes.length >= 2
        ? rawPrizes.map((p) => ({
            label: String(p.label ?? ""),
            coins: String(p.coins ?? 0),
            weight: String(p.weight ?? 10),
          }))
        : [
            { label: "5 xu", coins: "5", weight: "40" },
            { label: "20 xu", coins: "20", weight: "25" },
          ],
    );
    setGameModalOpen(true);
  }

  function openAdSettingsModal() {
    setAdEnabled(Boolean(adsSettings.enabled ?? true));
    setAdMode(adsSettings.mode === "NETWORK" ? "NETWORK" : "HOUSE");
    setAdCap(String(adsSettings.daily_cap ?? 3));
    setAdRewardType(adsSettings.reward_type === "COINS" ? "COINS" : "EXTRA_SPIN");
    setAdRewardAmount(String(adsSettings.reward_amount ?? 1));
    setAdSettingsOpen(true);
  }

  function openCreativeModal(item: Record<string, unknown> | null) {
    if (item) {
      setCrCode(String(item.code ?? ""));
      setCrTitle(String(item.title ?? ""));
      setCrBody(String(item.body ?? ""));
      setCrCta(String(item.cta ?? ""));
      setCrDuration(String(item.duration_seconds ?? 15));
      setCrActive(Boolean(item.is_active ?? true));
    } else {
      setCrCode("");
      setCrTitle("");
      setCrBody("");
      setCrCta("Xem ưu đãi");
      setCrDuration("15");
      setCrActive(true);
    }
    setCreativeModal({ open: true, item });
  }

  const saveRewardMut = useMutation({
    mutationFn: () => {
      const isFood = rwType === "FOOD_DISCOUNT" || rwType === "FREE_DRINK";
      const payload = {
        code: rwCode.trim().toUpperCase(),
        name: rwName.trim(),
        reward_type: rwType,
        value: Number(rwValue),
        min_order_amount: isFood ? Number(rwMinOrder || 0) : 0,
        valid_days: Number(rwValidDays),
        coin_cost: rwCoinCost.trim() ? Number(rwCoinCost) : null,
        is_active: rwActive,
        all_stores: isChainRewardsAdmin ? rwAllStores : false,
      };
      return rewardModal.item
        ? api.backoffice.updateReward(Number(rewardModal.item.id), payload)
        : api.backoffice.createReward(payload);
    },
    onSuccess: () => {
      toast.success(rewardModal.item ? "Đã cập nhật mẫu phần thưởng" : "Đã tạo mẫu phần thưởng mới");
      void qc.invalidateQueries({ queryKey: ["backoffice", "vouchers"] });
      setRewardModal({ open: false, item: null });
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu phần thưởng"),
  });

  const issueVoucherMut = useMutation({
    mutationFn: () => api.backoffice.issueVoucher(Number(issueCatalogId), Number(issueCustomerId)),
    onSuccess: (res) => {
      toast.success(`Đã phát voucher ${String((res as { code?: string }).code ?? "")}`);
      void qc.invalidateQueries({ queryKey: ["backoffice", "vouchers"] });
      setIssueOpen(false);
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể phát voucher"),
  });

  const revokeVoucherMut = useMutation({
    mutationFn: () => api.backoffice.revokeVoucher(revokeTarget!.voucherId, revokeReason.trim()),
    onSuccess: () => {
      toast.success(`Đã thu hồi voucher ${revokeTarget?.code ?? ""}`);
      void qc.invalidateQueries({ queryKey: ["backoffice", "vouchers"] });
      setRevokeTarget(null);
      setRevokeReason("");
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể thu hồi voucher"),
  });

  const saveGameMut = useMutation({
    mutationFn: () =>
      api.backoffice.saveGameConfig({
        is_active: gmActive,
        daily_limit: Number(gmLimit),
        min_interval_seconds: Number(gmInterval),
        prizes: gmPrizes.map((p) => ({
          label: p.label.trim(),
          coins: Number(p.coins),
          weight: Number(p.weight),
        })),
      }),
    onSuccess: () => {
      toast.success("Đã cập nhật cấu hình Vòng quay may mắn toàn chuỗi");
      void qc.invalidateQueries({ queryKey: ["backoffice", "game"] });
      setGameModalOpen(false);
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu cấu hình game"),
  });

  const walletLockMut = useMutation({
    mutationFn: (vars: { accountId: number; locked: boolean; reason: string }) =>
      api.backoffice.setGameWalletLock(vars.accountId, vars.locked, vars.reason),
    onSuccess: (_, vars) => {
      toast.success(vars.locked ? "Đã khóa ví xu game của khách" : "Đã mở khóa ví xu game");
      void qc.invalidateQueries({ queryKey: ["backoffice", "game"] });
      setLockWalletOpen(false);
      setLockAccountId("");
      setLockReason("");
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể cập nhật ví game"),
  });

  const saveAdSettingsMut = useMutation({
    mutationFn: () =>
      api.backoffice.saveAdSettings({
        enabled: adEnabled,
        mode: adMode,
        daily_cap: Number(adCap),
        reward_type: adRewardType,
        reward_amount: Number(adRewardAmount),
      }),
    onSuccess: () => {
      toast.success("Đã lưu cấu hình Quảng cáo nhận thưởng");
      void qc.invalidateQueries({ queryKey: ["backoffice", "ads"] });
      setAdSettingsOpen(false);
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu cấu hình quảng cáo"),
  });

  const saveCreativeMut = useMutation({
    mutationFn: () => {
      const payload = {
        code: crCode.trim().toUpperCase(),
        title: crTitle.trim(),
        body: crBody.trim(),
        cta: crCta.trim(),
        duration_seconds: Number(crDuration),
        is_active: crActive,
      };
      return creativeModal.item
        ? api.backoffice.updateAdCreative(Number(creativeModal.item.id), payload)
        : api.backoffice.createAdCreative(payload);
    },
    onSuccess: () => {
      toast.success(creativeModal.item ? "Đã cập nhật mẫu quảng cáo" : "Đã thêm mẫu quảng cáo mới");
      void qc.invalidateQueries({ queryKey: ["backoffice", "ads"] });
      setCreativeModal({ open: false, item: null });
    },
    onError: (err) => toast.error(err instanceof CyberHubApiError ? err.message : "Không thể lưu mẫu quảng cáo"),
  });

  return (
    <div className="space-y-6">
      {/* Executive KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <div className="rounded-2xl border border-border bg-surface px-5 py-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Mẫu Voucher</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-fg tabular-nums">{voucherCatalog.length}</div>
          <div className="mt-1 text-xs text-fg-muted">
            {voucherCatalog.filter((c) => Boolean(c.is_active ?? true)).length} mẫu đang mở đổi
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-surface px-5 py-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Lượt quay hôm nay</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-cyan-500 tabular-nums">
            {gameStats.sessions ?? 0}
          </div>
          <div className="mt-1 text-xs text-fg-muted">
            Giới hạn {String(gameConfig.daily_limit ?? 3)} lượt/ngày • EV {String(gameConfig.expected_coins ?? 0)} xu
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-surface px-5 py-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Xu game đã phát</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-amber-500 tabular-nums">
            {gameStats.coins_awarded ?? 0}
          </div>
          <div className="mt-1 text-xs text-fg-muted">
            {lockedWallets.length} ví xu đang khóa chống gian lận
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-surface px-5 py-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Mẫu quảng cáo</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-fuchsia-400 tabular-nums">
            {adsCreatives.length}
          </div>
          <div className="mt-1 text-xs text-fg-muted">
            Chế độ {String(adsSettings.mode ?? "HOUSE")} • {adsSettings.enabled ? "Đang bật" : "Tạm dừng"}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left column: Voucher catalog & event log */}
        <div className="space-y-5 rounded-2xl border border-border bg-surface p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 pb-4">
            <h3 className="flex items-center gap-2 text-lg font-bold text-fg">
              <Ticket className="h-5 w-5 text-fuchsia-400" />
              Danh mục Voucher phần thưởng ({voucherCatalog.length})
            </h3>
            {canManageRewards && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => openRewardModal(null)}>
                  <Plus className="h-4 w-4" />
                  Tạo phần thưởng
                </Button>
                <Button size="sm" variant="primary" onClick={() => setIssueOpen(true)}>
                  <Sparkles className="h-4 w-4" />
                  Phát voucher
                </Button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {voucherCatalog.map((c) => {
              const isActive = Boolean(c.is_active ?? true);
              const canEditItem = canManageRewards && (c.store_id != null || isChainRewardsAdmin);
              const isPoints = c.reward_type === "MEMBER_POINTS";
              return (
                <div
                  key={String(c.id)}
                  className={cn(
                    "flex flex-col justify-between rounded-xl border border-border bg-surface-elevated/55 p-4 text-sm",
                    !isActive && "opacity-65",
                  )}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">
                        {String(c.code)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-full bg-amber-500/12 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-600 dark:text-amber-300">
                          {c.coin_cost ? `${String(c.coin_cost)} xu` : "Phát tay"}
                        </span>
                        {!isActive && (
                          <span className="rounded-full bg-slate-500/20 px-2 py-0.5 text-xs text-fg-muted">
                            Tạm dừng
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-1.5 text-base font-bold text-fg">{String(c.name)}</div>
                    <div className="mt-1.5 text-sm text-fg-muted">
                      Giá trị:{" "}
                      <strong className="font-mono text-fg">
                        {isPoints ? `${String(c.value)} điểm` : formatVnd(Number(c.value ?? 0))}
                      </strong>{" "}
                      • HSD {String(c.valid_days)} ngày
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                    <span className="text-xs text-fg-subtle">
                      {c.store_id == null ? "Toàn chuỗi" : "Riêng cơ sở"} • {String(c.reward_type)}
                    </span>
                    {canEditItem && (
                      <Button size="sm" variant="ghost" onClick={() => openRewardModal(c)}>
                        <Pencil className="h-3.5 w-3.5" />
                        Sửa
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {voucherEvents.length > 0 && (
            <div className="border-t border-border/80 pt-4">
              <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-fg-subtle">
                Nhật ký phát hành &amp; sử dụng gần đây
              </h4>
              <div className="max-h-64 space-y-2 overflow-y-auto">
                {voucherEvents.slice(0, 15).map((ev, idx) => {
                  const voucherId = Number(ev.voucher_id ?? 0);
                  const canRevoke = canManageRewards && ev.action === "ISSUE" && voucherId > 0;
                  return (
                    <div
                      key={idx}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-elevated/45 px-3.5 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <strong className="font-mono text-fg">{String(ev.voucher_code ?? "—")}</strong> ·{" "}
                        <span className="font-medium text-cyan-600 dark:text-cyan-300">{String(ev.action)}</span>
                        {ev.reason ? <span className="ml-1.5 text-xs text-fg-subtle">({String(ev.reason)})</span> : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <span className="font-mono text-xs text-fg-subtle">
                          {formatDateTime(String(ev.created_at ?? ""))}
                        </span>
                        {canRevoke && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setRevokeTarget({ voucherId, code: String(ev.voucher_code ?? `#${voucherId}`) })
                            }
                          >
                            <Ban className="h-3.5 w-3.5 text-rose-400" />
                            Thu hồi
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right column: Lucky Wheel + Locked Wallets + Rewarded Ads */}
        <div className="space-y-5 lg:col-span-5">
          {/* Game Stats & Config */}
          <div className="rounded-2xl border border-border bg-surface p-6">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-lg font-bold text-fg">
                <Sparkles className="h-5 w-5 text-cyan-500" />
                Vòng quay may mắn
              </h3>
              {canConfigGame && (
                <Button size="sm" variant="secondary" onClick={openGameConfigModal}>
                  <Settings2 className="h-4 w-4" />
                  Cấu hình
                </Button>
              )}
            </div>
            <p className="mt-2 text-sm leading-relaxed text-fg-muted">
              Trạng thái: <strong className="text-fg">{gameConfig.is_active ? "Đang mở" : "Tạm dừng"}</strong> • Giới hạn{" "}
              <strong className="font-mono text-fg">{String(gameConfig.daily_limit ?? 3)}</strong> lượt/ngày • EV{" "}
              <strong className="font-mono text-fg">{String(gameConfig.expected_coins ?? 0)} xu/lượt</strong>
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3.5 text-sm">
              <div className="rounded-xl bg-surface-elevated/60 p-4">
                <div className="text-fg-muted">Lượt quay hôm nay</div>
                <div className="mt-1.5 font-mono text-2xl font-bold text-fg tabular-nums">{gameStats.sessions ?? 0}</div>
              </div>
              <div className="rounded-xl bg-surface-elevated/60 p-4">
                <div className="text-fg-muted">Xu đã phát</div>
                <div className="mt-1.5 font-mono text-2xl font-bold text-amber-500 tabular-nums">
                  {gameStats.coins_awarded ?? 0}
                </div>
              </div>
            </div>

            {/* Anti-fraud Coin Wallet Locks */}
            <div className="mt-5 border-t border-border pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-fg">Ví xu đang bị khóa ({lockedWallets.length})</span>
                {canManageRewards && (
                  <Button size="sm" variant="ghost" onClick={() => setLockWalletOpen(true)}>
                    <Lock className="h-3.5 w-3.5" />
                    Khóa ví khách
                  </Button>
                )}
              </div>
              {lockedWallets.length > 0 && (
                <div className="mt-3 space-y-2.5">
                  {lockedWallets.map((w) => (
                    <div
                      key={String(w.account_id)}
                      className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-rose-500/[0.06] px-3.5 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-fg">
                          {String(w.full_name ?? `TK #${w.account_id}`)} (@{String(w.username ?? "—")})
                        </div>
                        <div className="mt-0.5 truncate text-xs text-rose-500 dark:text-rose-300">
                          {String(w.locked_reason ?? "Bị khóa chống gian lận")}
                        </div>
                      </div>
                      {canManageRewards && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={walletLockMut.isPending}
                          onClick={() =>
                            walletLockMut.mutate({ accountId: Number(w.account_id), locked: false, reason: "" })
                          }
                        >
                          <Unlock className="h-3.5 w-3.5" />
                          Mở khóa
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Rewarded Ads Settings & Creatives */}
          <div className="rounded-2xl border border-border bg-surface p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-lg font-bold text-fg">
                <Tv className="h-5 w-5 text-fuchsia-400" />
                Quảng cáo nhận thưởng ({String(adsSettings.mode ?? "HOUSE")})
              </h3>
              {canConfigAds && (
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={openAdSettingsModal}>
                    <Settings2 className="h-4 w-4" />
                    Cấu hình
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => openCreativeModal(null)}>
                    <Plus className="h-4 w-4" />
                    Mẫu QC
                  </Button>
                </div>
              )}
            </div>
            <p className="mt-2 text-sm leading-relaxed text-fg-muted">
              Trạng thái: <strong className="text-fg">{adsSettings.enabled ? "Đang bật" : "Tạm dừng"}</strong> • Giới hạn{" "}
              <strong className="font-mono text-fg">{String(adsSettings.daily_cap ?? 3)}</strong> lượt/ngày • Thưởng{" "}
              <strong className="font-mono text-fg">
                +{String(adsSettings.reward_amount ?? 1)} {String(adsSettings.reward_type ?? "EXTRA_SPIN")}
              </strong>
            </p>
            <div className="mt-4 space-y-3">
              {adsCreatives.map((cr) => (
                <div
                  key={String(cr.id)}
                  className={cn(
                    "rounded-xl border border-border bg-surface-elevated/50 p-4 text-sm",
                    cr.is_active === false && "opacity-60",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-fuchsia-500/12 px-2 py-0.5 font-mono text-xs font-bold text-fuchsia-500">
                        {String(cr.code)}
                      </span>
                      <strong className="text-[15px] text-fg">{String(cr.title)}</strong>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-300">
                        {String(cr.duration_seconds)}s
                      </span>
                      {canConfigAds && (
                        <Button size="sm" variant="ghost" onClick={() => openCreativeModal(cr)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="mt-1.5 text-sm leading-relaxed text-fg-muted">{String(cr.body)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Create / Edit Reward Catalog Modal */}
      <Modal
        open={rewardModal.open}
        onClose={() => setRewardModal({ open: false, item: null })}
        title={rewardModal.item ? `Sửa phần thưởng ${String(rewardModal.item.code)}` : "Tạo mẫu Voucher phần thưởng"}
      >
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveRewardMut.mutate();
          }}
          className="space-y-3.5"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Mã mẫu (2–20 ký tự)</label>
              <input
                required
                minLength={2}
                maxLength={20}
                value={rwCode}
                onChange={(e) => setRwCode(e.target.value.toUpperCase())}
                placeholder="GIAM20K"
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Loại phần thưởng</label>
              <select
                value={rwType}
                onChange={(e) => setRwType(e.target.value as RewardType)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2.5 text-xs text-fg"
              >
                {(Object.keys(REWARD_TYPE_LABELS) as RewardType[]).map((k) => (
                  <option key={k} value={k}>
                    {REWARD_TYPE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs text-fg-muted">Tên hiển thị</label>
            <input
              required
              value={rwName}
              onChange={(e) => setRwName(e.target.value)}
              placeholder="Giảm 20.000đ đơn đồ ăn"
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            />
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">
                {rwType === "MEMBER_POINTS" ? "Số điểm" : "Giá trị (VND)"}
              </label>
              <input
                type="number"
                required
                min={1}
                value={rwValue}
                onChange={(e) => setRwValue(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2.5 font-mono text-sm text-fg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">HSD (ngày)</label>
              <input
                type="number"
                required
                min={1}
                max={365}
                value={rwValidDays}
                onChange={(e) => setRwValidDays(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2.5 font-mono text-sm text-fg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Giá đổi xu (tùy chọn)</label>
              <input
                type="number"
                min={1}
                value={rwCoinCost}
                onChange={(e) => setRwCoinCost(e.target.value)}
                placeholder="Trống = phát tay"
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2.5 font-mono text-sm text-fg"
              />
            </div>
          </div>
          {(rwType === "FOOD_DISCOUNT" || rwType === "FREE_DRINK") && (
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Đơn tối thiểu (VND)</label>
              <input
                type="number"
                min={0}
                value={rwMinOrder}
                onChange={(e) => setRwMinOrder(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4 text-xs text-fg">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rwActive}
                onChange={(e) => setRwActive(e.target.checked)}
                className="h-4 w-4 accent-cyan-500"
              />
              Đang mở áp dụng
            </label>
            {isChainRewardsAdmin && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rwAllStores}
                  onChange={(e) => setRwAllStores(e.target.checked)}
                  className="h-4 w-4 accent-cyan-500"
                />
                Áp dụng toàn chuỗi CyberHub
              </label>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setRewardModal({ open: false, item: null })}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={saveRewardMut.isPending}>
              Lưu phần thưởng
            </Button>
          </div>
        </form>
      </Modal>

      {/* Issue Manual Voucher Modal */}
      <Modal open={issueOpen} onClose={() => setIssueOpen(false)} title="Phát voucher thủ công cho hội viên">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            issueVoucherMut.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="mb-1 block text-xs text-fg-muted">Phần thưởng</label>
            <select
              required
              value={issueCatalogId}
              onChange={(e) => setIssueCatalogId(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            >
              <option value="">— Chọn loại voucher —</option>
              {voucherCatalog.map((c) => (
                <option key={String(c.id)} value={String(c.id)}>
                  {String(c.code)} — {String(c.name)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-fg-muted">Khách hàng nhận</label>
            <select
              required
              value={issueCustomerId}
              onChange={(e) => setIssueCustomerId(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            >
              <option value="">— Chọn hội viên —</option>
              {(customersQuery.data ?? []).map((c) => (
                <option key={c.customer_id} value={c.customer_id}>
                  {c.full_name} (@{c.username})
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setIssueOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={issueVoucherMut.isPending}>
              Phát voucher ngay
            </Button>
          </div>
        </form>
      </Modal>

      {/* Revoke Voucher Modal */}
      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title={`Thu hồi voucher ${revokeTarget?.code ?? ""}`}
        subtitle="Chỉ áp dụng cho voucher chưa sử dụng. Nhật ký audit sẽ lưu lý do thu hồi."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            revokeVoucherMut.mutate();
          }}
          className="space-y-3.5"
        >
          <input
            required
            minLength={3}
            value={revokeReason}
            onChange={(e) => setRevokeReason(e.target.value)}
            placeholder="Nhập lý do thu hồi (tối thiểu 3 ký tự)..."
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setRevokeTarget(null)}>
              Hủy
            </Button>
            <Button type="submit" variant="danger" disabled={revokeVoucherMut.isPending}>
              Xác nhận thu hồi
            </Button>
          </div>
        </form>
      </Modal>

      {/* Lucky Wheel Config Modal */}
      <Modal
        open={gameModalOpen}
        onClose={() => setGameModalOpen(false)}
        title="Cấu hình Vòng quay may mắn toàn chuỗi"
        maxWidthClass="max-w-2xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveGameMut.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-3 gap-3">
            <label className="flex items-center gap-2 rounded-xl border border-border bg-surface-elevated/50 px-3 text-xs font-medium text-fg cursor-pointer">
              <input
                type="checkbox"
                checked={gmActive}
                onChange={(e) => setGmActive(e.target.checked)}
                className="h-4 w-4 accent-cyan-500"
              />
              Mở vòng quay
            </label>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Lượt tối đa / ngày</label>
              <input
                type="number"
                required
                min={1}
                max={20}
                value={gmLimit}
                onChange={(e) => setGmLimit(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Giãn cách (giây)</label>
              <input
                type="number"
                required
                min={1}
                max={60}
                value={gmInterval}
                onChange={(e) => setGmInterval(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-fg">Các ô giải thưởng (2–12 ô)</span>
              {gmPrizes.length < 12 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setGmPrizes((prev) => [...prev, { label: "10 xu", coins: "10", weight: "10" }])}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Thêm ô
                </Button>
              )}
            </div>
            {gmPrizes.map((p, idx) => (
              <div key={idx} className="grid grid-cols-12 items-center gap-2">
                <input
                  required
                  value={p.label}
                  onChange={(e) =>
                    setGmPrizes((prev) => prev.map((it, i) => (i === idx ? { ...it, label: e.target.value } : it)))
                  }
                  placeholder="Nhãn hiển thị"
                  className="col-span-5 h-9 rounded-lg border border-border-strong bg-surface-elevated px-2.5 text-xs text-fg"
                />
                <input
                  type="number"
                  required
                  min={0}
                  max={1000}
                  value={p.coins}
                  onChange={(e) =>
                    setGmPrizes((prev) => prev.map((it, i) => (i === idx ? { ...it, coins: e.target.value } : it)))
                  }
                  placeholder="Xu"
                  className="col-span-3 h-9 rounded-lg border border-border-strong bg-surface-elevated px-2.5 font-mono text-xs text-fg"
                />
                <input
                  type="number"
                  required
                  min={1}
                  max={1000}
                  value={p.weight}
                  onChange={(e) =>
                    setGmPrizes((prev) => prev.map((it, i) => (i === idx ? { ...it, weight: e.target.value } : it)))
                  }
                  placeholder="Trọng số"
                  className="col-span-3 h-9 rounded-lg border border-border-strong bg-surface-elevated px-2.5 font-mono text-xs text-fg"
                />
                <button
                  type="button"
                  disabled={gmPrizes.length <= 2}
                  onClick={() => setGmPrizes((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 flex h-9 items-center justify-center rounded-lg text-fg-muted hover:bg-rose-500/10 hover:text-rose-400 disabled:opacity-30 cursor-pointer"
                  title="Xóa ô"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setGameModalOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={saveGameMut.isPending}>
              Lưu cấu hình vòng quay
            </Button>
          </div>
        </form>
      </Modal>

      {/* Lock Coin Wallet Modal */}
      <Modal open={lockWalletOpen} onClose={() => setLockWalletOpen(false)} title="Khóa ví xu game hội viên">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            walletLockMut.mutate({ accountId: Number(lockAccountId), locked: true, reason: lockReason.trim() });
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="mb-1 block text-xs text-fg-muted">Chọn hội viên</label>
            <select
              required
              value={lockAccountId}
              onChange={(e) => setLockAccountId(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            >
              <option value="">— Chọn hội viên —</option>
              {(customersQuery.data ?? []).map((c) => (
                <option key={c.account_id} value={c.account_id}>
                  {c.full_name} (@{c.username})
                </option>
              ))}
            </select>
          </div>
          <input
            required
            minLength={3}
            value={lockReason}
            onChange={(e) => setLockReason(e.target.value)}
            placeholder="Lý do khóa ví xu (≥ 3 ký tự)..."
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setLockWalletOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="danger" disabled={walletLockMut.isPending}>
              Khóa ví xu
            </Button>
          </div>
        </form>
      </Modal>

      {/* Rewarded Ads Settings Modal */}
      <Modal open={adSettingsOpen} onClose={() => setAdSettingsOpen(false)} title="Cấu hình Quảng cáo nhận thưởng">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveAdSettingsMut.mutate();
          }}
          className="space-y-3.5"
        >
          <label className="flex items-center gap-2 text-sm text-fg cursor-pointer">
            <input
              type="checkbox"
              checked={adEnabled}
              onChange={(e) => setAdEnabled(e.target.checked)}
              className="h-4 w-4 accent-cyan-500"
            />
            Bật chương trình xem quảng cáo nhận thưởng
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Chế độ phát</label>
              <select
                value={adMode}
                onChange={(e) => setAdMode(e.target.value as "HOUSE" | "NETWORK")}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
              >
                <option value="HOUSE">HOUSE (Quảng cáo nội bộ)</option>
                <option value="NETWORK">NETWORK (SSV HMAC đối tác)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Giới hạn lượt / ngày (1–10)</label>
              <input
                type="number"
                required
                min={1}
                max={10}
                value={adCap}
                onChange={(e) => setAdCap(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Loại thưởng</label>
              <select
                value={adRewardType}
                onChange={(e) => setAdRewardType(e.target.value as "EXTRA_SPIN" | "COINS")}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
              >
                <option value="EXTRA_SPIN">Thêm lượt quay (EXTRA_SPIN)</option>
                <option value="COINS">Xu game (COINS)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Số lượng thưởng</label>
              <input
                type="number"
                required
                min={1}
                max={100}
                value={adRewardAmount}
                onChange={(e) => setAdRewardAmount(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setAdSettingsOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={saveAdSettingsMut.isPending}>
              Lưu cấu hình QC
            </Button>
          </div>
        </form>
      </Modal>

      {/* Ad Creative Create / Edit Modal */}
      <Modal
        open={creativeModal.open}
        onClose={() => setCreativeModal({ open: false, item: null })}
        title={creativeModal.item ? `Sửa mẫu quảng cáo ${String(creativeModal.item.code)}` : "Thêm mẫu quảng cáo nội bộ"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveCreativeMut.mutate();
          }}
          className="space-y-3.5"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Mã mẫu QC</label>
              <input
                required
                minLength={2}
                maxLength={20}
                value={crCode}
                onChange={(e) => setCrCode(e.target.value.toUpperCase())}
                placeholder="AD-COMBO-DEM"
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Thời lượng xem (5–60s)</label>
              <input
                type="number"
                required
                min={5}
                max={60}
                value={crDuration}
                onChange={(e) => setCrDuration(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg"
              />
            </div>
          </div>
          <input
            required
            value={crTitle}
            onChange={(e) => setCrTitle(e.target.value)}
            placeholder="Tiêu đề quảng cáo"
            className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
          />
          <textarea
            required
            rows={3}
            value={crBody}
            onChange={(e) => setCrBody(e.target.value)}
            placeholder="Nội dung ưu đãi hiển thị cho hội viên..."
            className="w-full rounded-xl border border-border-strong bg-surface-elevated p-3 text-sm text-fg"
          />
          <div className="grid grid-cols-2 items-center gap-3">
            <input
              value={crCta}
              onChange={(e) => setCrCta(e.target.value)}
              placeholder="Nút kêu gọi (VD: Nhận ngay)"
              className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
            />
            <label className="flex items-center gap-2 text-xs text-fg cursor-pointer">
              <input
                type="checkbox"
                checked={crActive}
                onChange={(e) => setCrActive(e.target.checked)}
                className="h-4 w-4 accent-cyan-500"
              />
              Đang bật phát sóng
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreativeModal({ open: false, item: null })}>
              Hủy
            </Button>
            <Button type="submit" variant="primary" disabled={saveCreativeMut.isPending}>
              Lưu mẫu QC
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
