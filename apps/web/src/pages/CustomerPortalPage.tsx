import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import type { EChartsOption } from "echarts";
import {
  Activity,
  ArrowLeft,
  Bell,
  Calculator,
  Check,
  CheckCheck,
  Clock,
  Coins,
  Copy,
  Download,
  ExternalLink,
  Gamepad2,
  Gift,
  History,
  ImagePlus,
  LayoutDashboard,
  Lock,
  LogOut,
  Monitor,
  Printer,
  Radio,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  Tv,
  User,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import type { AdStartResult, PortalDashboard, PortalGame, PortalMenu, PortalVouchers } from "@cyberhub/api-contract";
import { BrandLogo } from "@/components/BrandLogo";
import { EChart } from "@/components/EChart";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { CustomerFoodOrderPanel } from "@/components/customer/CustomerFoodOrderPanel";
import { LuckyWheelCard, MetallicTierCard, NumberTicker, RewardedAdModal } from "@/components/customer/CustomerLoyaltyWidgets";
import { GameLeaderboardCard } from "@/components/customer/GameLeaderboardCard";
import { PLAYABLE_MINI_GAMES, type MiniGameCode } from "@/components/customer/miniGameCatalog";
import type { LaunchedPartnerGame } from "@/components/customer/PartnerGameIframeModal";

const CustomerMiniGameModal = lazy(() =>
  import("@/components/customer/CustomerMiniGameModal").then((m) => ({ default: m.CustomerMiniGameModal })),
);
const PartnerGameIframeModal = lazy(() =>
  import("@/components/customer/PartnerGameIframeModal").then((m) => ({ default: m.PartnerGameIframeModal })),
);
import { Button, Skeleton, VndInput } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { AUTH_SESSION_KEY, useAuth } from "@/lib/auth";
import { isSoundMuted, setSoundMuted } from "@/lib/sound";
import { useSse } from "@/lib/sse";
import { cn, formatDateTime, formatDuration, formatVnd, ROOM_META } from "@/lib/utils";

type CustomerTab = "overview" | "menu" | "game" | "vouchers" | "profile";

const MOCK_PREVIEW_DASHBOARD: PortalDashboard = {
  profile: { customer_id: 5, account_id: 5, username: "hoangvanem", full_name: "Hoàng Văn Em", auth_version: 0 },
  wallet: { balance: 245_000, bonus_balance: 45_000, cash_balance: 200_000 },
  account_status: "ACTIVE",
  as_of: new Date().toISOString(),
  timezone: "Asia/Ho_Chi_Minh",
  date_from: "2026-11-01",
  date_to: "2026-11-28",
  days: 30,
  totals: { spent: 680_000, bonus_spent: 80_000, principal_spent: 600_000, topped_up: 850_000, paid_invoices: 9, average_invoice: 75_555 },
  chart: Array.from({ length: 14 }, (_, i) => ({
    day: `2026-11-${String(15 + i).padStart(2, "0")}`,
    spent: [35000, 0, 60000, 45000, 0, 90000, 120000, 30000, 50000, 0, 75000, 65000, 40000, 70000][i],
    topped_up: [100000, 0, 0, 100000, 0, 200000, 0, 0, 150000, 0, 0, 200000, 0, 100000][i],
  })),
  active_sessions: [
    {
      id: 2,
      code: "PH0002",
      machine_code: "PC05",
      machine_name: "Máy 05 (Standard)",
      store_id: 1,
      store_name: "CyberHub Cầu Giấy",
      hourly_rate: 10_000,
      started_at: new Date(Date.now() - 42 * 60 * 1000).toISOString(),
      elapsed_seconds: 2520,
      estimated_cost: 7000,
      projected_balance: 238_000,
      remaining_minutes: 1428,
    },
  ],
  stores: [{ id: 1, name: "CyberHub Cầu Giấy", address: "144 Xuân Thủy, Cầu Giấy" }],
  store_id: 1,
  promotions: [],
  member: {
    points: 185,
    eligible_spend: 1_850_000,
    tier: "SILVER",
    next_tier: "GOLD",
    next_spend: 3_000_000,
    remaining_spend: 1_150_000,
    progress_percent: 42,
    enabled: true,
    unit_amount: 10_000,
    rule_version: 1,
    tiers: [
      { tier: "BRONZE", minimum_spend: 0 },
      { tier: "SILVER", minimum_spend: 1_000_000 },
      { tier: "GOLD", minimum_spend: 3_000_000 },
      { tier: "PLATINUM", minimum_spend: 5_000_000 },
    ],
  },
  avatar_version: null,
};

const MOCK_PREVIEW_GAME: PortalGame = {
  catalog: [
    { code: "wheel", name: "Vòng quay may mắn", active: true, featured: true, sponsored: false, reward_mode: "SERVER_DRAW" },
    { code: "suika", name: "Suika Merge", active: true, featured: true, sponsored: false, reward_mode: "SERVER_DRAW" },
    { code: "aim", name: "Aim Lab Pro", active: true, featured: true, sponsored: false, reward_mode: "SERVER_DRAW" },
    { code: "wordle", name: "Cyber Wordle", active: true, featured: true, sponsored: false, reward_mode: "SERVER_DRAW" },
    { code: "flappy", name: "Flappy Cyber", active: true, featured: true, sponsored: false, reward_mode: "SERVER_DRAW" },
    { code: "mines", name: "Neon Mines", active: true, featured: true, sponsored: false, reward_mode: "SERVER_DRAW" },
    { code: "2048", name: "Cyber 2048", active: true, featured: false, sponsored: false, reward_mode: "SERVER_DRAW" },
    { code: "snake", name: "Snake Arena", active: true, featured: false, sponsored: false, reward_mode: "SERVER_DRAW" },
    { code: "memory", name: "Puzzle ký ức", active: true, featured: false, sponsored: false, reward_mode: "SERVER_DRAW" },
    { code: "bubble", name: "Bubble Blast", active: true, featured: true, sponsored: true, reward_mode: "SERVER_DRAW" },
    { code: "candy", name: "Candy Match", active: true, featured: true, sponsored: true, reward_mode: "SERVER_DRAW" },
  ],
  game: {
    name: "Vòng quay CyberHub",
    is_active: true,
    daily_limit: 3,
    min_interval_seconds: 3,
    prizes: [
      { index: 0, label: "5 xu", coins: 5 },
      { index: 1, label: "Chúc may mắn", coins: 0 },
      { index: 2, label: "10 xu", coins: 10 },
      { index: 3, label: "20 xu", coins: 20 },
      { index: 4, label: "50 xu", coins: 50 },
      { index: 5, label: "100 xu", coins: 100 },
    ],
  },
  wallet: { balance: 260, is_locked: false, locked_reason: null },
  spins_left: 3,
  bonus_spins: 0,
  history: [],
  ledger: [],
  shop: [
    { id: 1, name: "Giảm 20.000đ đồ ăn", reward_type: "FOOD_DISCOUNT", value: 20000, coin_cost: 200, valid_days: 30, store_name: null },
    { id: 2, name: "Tặng 1 nước (tối đa 20.000đ)", reward_type: "FREE_DRINK", value: 20000, coin_cost: 150, valid_days: 14, store_name: null },
    { id: 3, name: "Cộng 10.000đ giờ chơi", reward_type: "PLAYTIME_CREDIT", value: 10000, coin_cost: 120, valid_days: 30, store_name: null },
  ],
  as_of: new Date().toISOString(),
};

const MOCK_PREVIEW_VOUCHERS: PortalVouchers = {
  active: 2,
  as_of: new Date().toISOString(),
  items: [
    {
      id: 1,
      code: "CHDEMO0001",
      name: "Cộng 10.000đ giờ chơi",
      reward_type: "PLAYTIME_CREDIT",
      value: 10_000,
      min_order_amount: 0,
      store_name: null,
      state: "ACTIVE",
      source: "GAME",
      issued_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 20 * 86_400_000).toISOString(),
      used_at: null,
      customer_id: 5,
      customer_name: "Hoàng Văn Em",
    },
    {
      id: 2,
      code: "CHDEMO0002",
      name: "Tặng 1 nước (tối đa 20.000đ)",
      reward_type: "FREE_DRINK",
      value: 20_000,
      min_order_amount: 0,
      store_name: null,
      state: "ACTIVE",
      source: "MANUAL",
      issued_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 14 * 86_400_000).toISOString(),
      used_at: null,
      customer_id: 5,
      customer_name: "Hoàng Văn Em",
    },
  ],
};

const MOCK_PREVIEW_MENU: PortalMenu = {
  store_id: 1,
  store_name: "CyberHub Cầu Giấy",
  stores: [{ id: 1, name: "CyberHub Cầu Giấy" }],
  can_order: false,
  session: { machine_code: "PC05", store_id: 1 },
  orders: [],
  pages: [
    {
      page: "FOOD",
      categories: [
        {
          category: { id: 1, store_id: 1, page: "FOOD", name: "Cơm & Mì nóng", sort_order: 0, is_active: true },
          items: [
            { id: 1, store_id: 1, category_id: 1, name: "Cơm chiên bò", description: "Bò mềm áp chảo + cơm chiên giòn", price: 26_000, sort_order: 10, is_visible: true, is_available: true, image_version: null },
            { id: 2, store_id: 1, category_id: 1, name: "Mì xào bò trứng", description: "Mì dai xào rau cải & trứng ốp la", price: 25_000, sort_order: 20, is_visible: true, is_available: true, image_version: null },
            { id: 3, store_id: 1, category_id: 1, name: "Khoai tây chiên phô mai", description: "Giòn rụm ăn cực cuốn", price: 25_000, sort_order: 30, is_visible: true, is_available: true, image_version: null },
          ],
        },
      ],
    },
    {
      page: "DRINK",
      categories: [
        {
          category: { id: 2, store_id: 1, page: "DRINK", name: "Nước giải khát", sort_order: 10, is_active: true },
          items: [
            { id: 4, store_id: 1, category_id: 2, name: "Sting dâu lạnh", description: "Tăng lực bật tốc độ phản xạ", price: 15_000, sort_order: 10, is_visible: true, is_available: true, image_version: null },
            { id: 5, store_id: 1, category_id: 2, name: "Trà đào cam sả", description: "Mát lạnh sảng khoái", price: 20_000, sort_order: 20, is_visible: true, is_available: true, image_version: null },
          ],
        },
      ],
    },
  ],
};

function makeRequestKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function CustomerPortalPage({ previewMode = false }: { previewMode?: boolean }) {
  const { customer, actor, logout } = useAuth();
  const { status: sseStatus } = useSse();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [tab, setTab] = useState<CustomerTab>("overview");
  const [selectedStoreId, setSelectedStoreId] = useState<number | undefined>(undefined);
  const [historyKind, setHistoryKind] = useState<"transactions" | "invoices" | "sessions">("transactions");
  const [voucherFilter, setVoucherFilter] = useState<"ACTIVE" | "ALL">("ACTIVE");
  const [notifOpen, setNotifOpen] = useState(false);
  const [muted, setMuted] = useState(() => isSoundMuted());
  const [quoteAmount, setQuoteAmount] = useState("100000");
  const [adSession, setAdSession] = useState<AdStartResult | null>(null);
  const [activeMiniGame, setActiveMiniGame] = useState<MiniGameCode | null>(null);
  const [activePartnerGame, setActivePartnerGame] = useState<LaunchedPartnerGame | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [tickSec, setTickSec] = useState(0);

  // Profile & password forms
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [profilePassword, setProfilePassword] = useState("");
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");

  useEffect(() => {
    const id = window.setInterval(() => setTickSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  const isLive = Boolean(customer) && !previewMode;

  const dashboardQuery = useQuery({
    queryKey: ["portal", "dashboard", selectedStoreId],
    queryFn: () => api.portal.dashboard(30, selectedStoreId),
    enabled: isLive,
  });

  const dash = isLive ? dashboardQuery.data : MOCK_PREVIEW_DASHBOARD;
  const activeStoreId = selectedStoreId ?? dash?.store_id ?? dash?.stores[0]?.id;

  const availabilityQuery = useQuery({
    queryKey: ["portal", "availability", activeStoreId],
    queryFn: () => api.portal.availability(activeStoreId!),
    enabled: isLive && Boolean(activeStoreId) && tab === "overview",
  });

  const usageQuery = useQuery({
    queryKey: ["portal", "usage-analysis"],
    queryFn: () => api.portal.usageAnalysis(30),
    enabled: isLive && tab === "overview",
  });

  const historyQuery = useQuery({
    queryKey: ["portal", "history", historyKind],
    queryFn: () => api.portal.history({ kind: historyKind, page: 1, page_size: 10 }),
    enabled: isLive && tab === "overview",
  });

  const notificationsQuery = useQuery({
    queryKey: ["portal", "notifications"],
    queryFn: () => api.portal.notifications(),
    enabled: isLive,
    refetchInterval: 45_000,
  });

  const menuQuery = useQuery({
    queryKey: ["portal", "menu", activeStoreId],
    queryFn: () => api.portal.menu(activeStoreId),
    enabled: isLive && tab === "menu",
  });

  const gameQuery = useQuery({
    queryKey: ["portal", "game"],
    queryFn: () => api.portal.game(),
    enabled: isLive && tab === "game",
  });

  const adsQuery = useQuery({
    queryKey: ["portal", "ads"],
    queryFn: () => api.portal.ads(),
    enabled: isLive && tab === "game",
  });

  const partnerGamesQuery = useQuery({
    queryKey: ["portal", "commercial-games", activeStoreId ?? 1],
    queryFn: () => api.portal.commercialGames(activeStoreId ?? 1),
    enabled: isLive && tab === "game",
  });

  const launchPartnerGameMutation = useMutation({
    mutationFn: async (placement: Record<string, unknown>) => {
      const code = String(placement.code);
      const storeId = activeStoreId ?? 1;
      const launch = await api.portal.launchCommercialGame(code, storeId);
      void api.portal
        .recordCommercialEvent({
          placement_code: code,
          store_id: storeId,
          event_type: "START",
          event_key: `start:${code}:${Date.now()}`,
        })
        .catch(() => {});
      return {
        placement_code: code,
        campaign_name: String(placement.campaign_name ?? code),
        partner_name: String(placement.partner_name ?? "Đối tác CyberHub"),
        reward_type: String(placement.reward_type ?? "NONE"),
        reward_amount: Number(placement.reward_amount ?? 0),
        session_id: Number(launch.session_id ?? 0),
        launch_token: String(launch.launch_token ?? ""),
        embed_url: String(launch.embed_url ?? ""),
        allowed_origin: String(launch.allowed_origin ?? ""),
        sandbox: String(launch.sandbox ?? "allow-scripts"),
        expires_at: String(launch.expires_at ?? ""),
      } satisfies LaunchedPartnerGame;
    },
    onSuccess: (launched) => setActivePartnerGame(launched),
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể khởi chạy game đối tác lúc này");
    },
  });

  const vouchersQuery = useQuery({
    queryKey: ["portal", "vouchers"],
    queryFn: () => api.portal.vouchers(),
    enabled: isLive && (tab === "vouchers" || tab === "game"),
  });

  const profileQuery = useQuery({
    queryKey: ["portal", "profile"],
    queryFn: () => api.portal.profile(),
    enabled: isLive && tab === "profile",
  });

  useEffect(() => {
    if (profileQuery.data) {
      setFullName(profileQuery.data.full_name);
      setPhone(profileQuery.data.phone);
    }
  }, [profileQuery.data]);

  const quoteMutation = useMutation({
    mutationFn: () => api.portal.promotionQuote(activeStoreId!, Number(quoteAmount)),
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Số tiền không hợp lệ");
    },
  });

  const markReadMutation = useMutation({
    mutationFn: (keys: string[]) => api.portal.markNotificationsRead(keys),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["portal", "notifications"] });
    },
  });

  const startAdMutation = useMutation({
    mutationFn: () => api.portal.startAd(),
    onSuccess: (res) => setAdSession(res),
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể mở quảng cáo lúc này");
    },
  });

  const redeemShopMutation = useMutation({
    mutationFn: (catalogId: number) => api.portal.redeemCoinReward(catalogId, makeRequestKey()),
    onSuccess: (res) => {
      toast.success(`Đổi thành công voucher ${res.voucher.code}!`, {
        description: res.voucher.name,
      });
      void qc.invalidateQueries({ queryKey: ["portal", "game"] });
      void qc.invalidateQueries({ queryKey: ["portal", "vouchers"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không đủ xu để đổi phần thưởng");
    },
  });

  const updateProfileMutation = useMutation({
    mutationFn: () =>
      api.portal.updateProfile({
        full_name: fullName.trim(),
        phone: phone.trim(),
        current_password: profilePassword,
      }),
    onSuccess: () => {
      toast.success("Đã cập nhật thông tin tài khoản");
      setProfilePassword("");
      void qc.invalidateQueries({ queryKey: ["portal"] });
      void qc.invalidateQueries({ queryKey: AUTH_SESSION_KEY });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể cập nhật hồ sơ");
    },
  });

  const changePasswordMutation = useMutation({
    mutationFn: () =>
      api.portal.changePassword({
        current_password: curPw,
        new_password: newPw,
        confirmation: confirmPw,
      }),
    onSuccess: () => {
      toast.success("Đổi mật khẩu thành công — mọi phiên cũ đã bị thu hồi");
      setCurPw("");
      setNewPw("");
      setConfirmPw("");
      void qc.invalidateQueries({ queryKey: AUTH_SESSION_KEY });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể đổi mật khẩu");
    },
  });

  const uploadAvatarMutation = useMutation({
    mutationFn: (file: File) => api.portal.uploadAvatar(file),
    onSuccess: () => {
      toast.success("Đã cập nhật ảnh đại diện");
      void qc.invalidateQueries({ queryKey: ["portal", "dashboard"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Ảnh không hợp lệ");
    },
  });

  const deleteAvatarMutation = useMutation({
    mutationFn: () => api.portal.deleteAvatar(),
    onSuccess: () => {
      toast.success("Đã xóa ảnh đại diện");
      void qc.invalidateQueries({ queryKey: ["portal", "dashboard"] });
    },
  });

  // Spending vs Top-up ECharts Option
  const spendingChartOption = useMemo<EChartsOption>(() => {
    const pts = dash?.chart ?? [];
    return {
      tooltip: {
        trigger: "axis",
        backgroundColor: "#0f172a",
        borderColor: "rgba(34,211,238,0.35)",
        textStyle: { color: "#f8fafc", fontSize: 12 },
      },
      legend: {
        top: 0,
        textStyle: { color: "#94a3b8", fontSize: 11 },
      },
      grid: { left: 10, right: 12, top: 34, bottom: 20, containLabel: true },
      xAxis: {
        type: "category",
        data: pts.map((p) => p.day.slice(5)),
        axisLabel: { color: "#94a3b8", fontFamily: "JetBrains Mono Variable, monospace", fontSize: 10 },
        axisLine: { lineStyle: { color: "rgba(148,163,184,0.2)" } },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: "rgba(148,163,184,0.12)" } },
        axisLabel: {
          color: "#94a3b8",
          fontFamily: "JetBrains Mono Variable, monospace",
          fontSize: 10,
          formatter: (v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)),
        },
      },
      series: [
        {
          name: "Chi tiêu",
          type: "bar",
          barMaxWidth: 16,
          itemStyle: { color: "#e879f9", borderRadius: [4, 4, 0, 0] },
          data: pts.map((p) => p.spent),
        },
        {
          name: "Nạp ví",
          type: "line",
          smooth: true,
          symbolSize: 6,
          lineStyle: { color: "#22d3ee", width: 2.5 },
          itemStyle: { color: "#22d3ee" },
          areaStyle: { color: "rgba(34,211,238,0.12)" },
          data: pts.map((p) => p.topped_up),
        },
      ],
    };
  }, [dash?.chart]);

  const unreadCount = notificationsQuery.data?.unread ?? 0;
  const menuData = isLive ? menuQuery.data : MOCK_PREVIEW_MENU;
  const gameData = isLive ? gameQuery.data : MOCK_PREVIEW_GAME;
  const vouchersData = isLive ? vouchersQuery.data : MOCK_PREVIEW_VOUCHERS;

  const filteredVouchers = (vouchersData?.items ?? []).filter(
    (v) => voucherFilter === "ALL" || v.state === "ACTIVE",
  );

  function copyVoucher(code: string) {
    void navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    toast.success(`Đã sao chép mã ${code}`);
    window.setTimeout(() => setCopiedCode(null), 2000);
  }

  const NAV_TABS: { id: CustomerTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "overview", label: "Tổng quan", icon: LayoutDashboard },
    { id: "menu", label: "Đặt đồ ăn", icon: UtensilsCrossed },
    { id: "game", label: "Game & Xu", icon: Gamepad2 },
    { id: "vouchers", label: "Voucher", icon: Ticket },
    { id: "profile", label: "Hồ sơ", icon: User },
  ];

  const containerWidthClass = previewMode
    ? "w-full px-5 lg:px-7"
    : "mx-auto max-w-7xl px-4 lg:px-8";

  return (
    <div
      className={cn(
        "ch-gaming-mesh text-slate-100",
        previewMode
          ? "overflow-hidden rounded-3xl border border-white/10 pb-8 shadow-2xl"
          : "min-h-screen pb-20 lg:pb-10",
      )}
    >
      {/* Top Glass Header (2-tier balanced layout: brand/actions + full-width desktop nav strip) */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-slate-950/80 backdrop-blur-xl">
        {/* Tier 1: Brand, Status & Right Controls */}
        <div className={cn(containerWidthClass, "flex items-center justify-between gap-4 py-3.5")}>
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="shrink-0">
              <BrandLogo size="sm" />
            </div>
            <div className="hidden min-w-0 sm:block">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-fuchsia-400/35 bg-fuchsia-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-fuchsia-300">
                  GAMER PORTAL
                </span>
                {isLive && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold",
                      sseStatus === "live"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-amber-500/15 text-amber-300",
                    )}
                  >
                    <Radio className="h-3.5 w-3.5" />
                    {sseStatus === "live" ? "SSE Live" : "Đang kết nối"}
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-sm text-slate-300">
                {previewMode
                  ? "Xem trước giao diện Dual-Personality (đăng nhập @hoangvanem để thao tác thật)"
                  : `Xin chào chiến binh ${dash?.profile.full_name ?? customer?.full_name ?? ""}`}
              </p>
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                setSoundMuted(next);
              }}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/12 bg-white/[0.06] text-slate-300 transition hover:bg-white/12 hover:text-white cursor-pointer"
              title={muted ? "Bật âm thanh thông báo" : "Tắt âm thanh thông báo"}
            >
              {muted ? <VolumeX className="h-4.5 w-4.5 text-rose-400" /> : <Volume2 className="h-4.5 w-4.5 text-cyan-300" />}
            </button>

            {isLive && (
              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-white/12 bg-white/[0.06] text-slate-200 transition hover:bg-white/12 cursor-pointer"
                title="Thông báo trực tiếp"
              >
                <Bell className="h-4.5 w-4.5" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-fuchsia-500 px-1 font-mono text-[11px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>
            )}

            {previewMode && actor ? (
              <Button
                variant="secondary"
                size="md"
                className="shrink-0 whitespace-nowrap border-white/15 bg-white/[0.08] text-white hover:border-white/25 hover:bg-white/15"
                onClick={() => navigate("/")}
              >
                <ArrowLeft className="h-4 w-4" />
                Staff Portal
              </Button>
            ) : (
              <Button
                variant="danger"
                size="md"
                className="shrink-0 whitespace-nowrap"
                onClick={() => void logout().then(() => navigate("/login"))}
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Đăng xuất</span>
              </Button>
            )}
          </div>
        </div>

        {/* Tier 2: Full-Width Desktop Tab Switcher (never wraps onto 2 lines) */}
        <div className="hidden border-t border-white/8 bg-slate-950/45 lg:block">
          <nav className={cn(containerWidthClass, "flex items-center gap-2 py-2.5")}>
            {NAV_TABS.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-[15px] font-semibold transition cursor-pointer",
                    tab === t.id
                      ? "bg-gradient-to-r from-cyan-500/25 to-fuchsia-500/25 text-white shadow-[inset_0_0_0_1px_rgba(34,211,238,0.4)]"
                      : "text-slate-300 hover:bg-white/[0.07] hover:text-white",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {t.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className={cn(containerWidthClass, "py-6")}>
        {isLive && dashboardQuery.isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-48 rounded-3xl" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Skeleton className="h-64 rounded-3xl" />
              <Skeleton className="h-64 rounded-3xl" />
            </div>
          </div>
        ) : (
          <>
            {/* ============================================================ */}
            {/* TAB 1: OVERVIEW                                              */}
            {/* ============================================================ */}
            {tab === "overview" && dash && (
              <div className="space-y-6">
                {/* Active Session Live Banner */}
                {dash.active_sessions.map((sess) => {
                  const liveSec = sess.elapsed_seconds + tickSec;
                  return (
                    <motion.div
                      key={sess.id}
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-cyan-400/40 bg-gradient-to-r from-cyan-500/18 via-sky-600/12 to-fuchsia-500/15 p-4 shadow-[0_0_32px_-12px_rgba(34,211,238,0.65)]"
                    >
                      <div className="flex items-center gap-3.5">
                        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-cyan-400/20 text-cyan-300 ring-1 ring-cyan-400/40">
                          <Monitor className="h-5 w-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                            <span className="text-sm font-bold text-white">
                              Đang chơi tại {sess.machine_code} — {sess.store_name}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-4 font-mono text-xs text-slate-300 tabular-nums">
                            <span className="inline-flex items-center gap-1 text-cyan-300">
                              <Clock className="h-3.5 w-3.5" />
                              {formatDuration(liveSec)}
                            </span>
                            <span>Tạm tính: {formatVnd(sess.estimated_cost)}</span>
                            <span
                              className={cn(
                                sess.remaining_minutes <= 15 ? "text-rose-300 font-bold" : "text-emerald-300",
                              )}
                            >
                              Còn khoảng {sess.remaining_minutes} phút
                            </span>
                          </div>
                        </div>
                      </div>
                      <Button variant="primary" size="sm" onClick={() => setTab("menu")}>
                        <UtensilsCrossed className="h-4 w-4" />
                        Gọi đồ ăn tận máy
                      </Button>
                    </motion.div>
                  );
                })}

                {/* Hero Grid: Wallet Ticker + Metallic Tier Card */}
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="relative overflow-hidden rounded-3xl border border-white/12 bg-gradient-to-br from-slate-900/95 via-indigo-950/50 to-slate-900/95 p-6 shadow-2xl lg:col-span-7"
                  >
                    <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-cyan-500/15 blur-3xl" />
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-3 py-1 text-xs font-semibold text-cyan-300">
                      <Sparkles className="h-3.5 w-3.5" />
                      Ví Gaming Realtime
                    </div>
                    <div className="mt-4 text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
                      <NumberTicker value={dash.wallet.balance} />
                    </div>
                    <div className="mt-4 flex flex-wrap gap-5 text-sm text-slate-300">
                      <span className="inline-flex items-center gap-1.5">
                        <Wallet className="h-4 w-4 text-cyan-400" />
                        Tiền gốc:{" "}
                        <strong className="font-mono text-white tabular-nums">
                          {formatVnd(dash.wallet.cash_balance)}
                        </strong>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Zap className="h-4 w-4 text-amber-400" />
                        Khuyến mãi:{" "}
                        <strong className="font-mono text-amber-300 tabular-nums">
                          {formatVnd(dash.wallet.bonus_balance)}
                        </strong>
                      </span>
                    </div>

                    {/* Quick 30-day totals */}
                    <div className="mt-6 grid grid-cols-3 gap-3 border-t border-white/10 pt-4 text-xs">
                      <div>
                        <div className="text-slate-400">Chi tiêu 30 ngày</div>
                        <div className="mt-1 font-mono text-sm font-bold text-white tabular-nums">
                          {formatVnd(dash.totals.spent ?? 0)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Tổng nạp 30 ngày</div>
                        <div className="mt-1 font-mono text-sm font-bold text-cyan-300 tabular-nums">
                          {formatVnd(dash.totals.topped_up ?? 0)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Số phiên đã chơi</div>
                        <div className="mt-1 font-mono text-sm font-bold text-fuchsia-300 tabular-nums">
                          {dash.totals.paid_invoices ?? 0} phiên
                        </div>
                      </div>
                    </div>
                  </motion.div>

                  <div className="lg:col-span-5">
                    <MetallicTierCard
                      tier={dash.member.tier}
                      points={dash.member.points}
                      eligibleSpend={dash.member.eligible_spend}
                      nextTier={dash.member.next_tier}
                      remainingSpend={dash.member.remaining_spend}
                      progressPercent={dash.member.progress_percent}
                    />
                  </div>
                </div>

                {/* Room Availability & Top-up Bonus Simulator */}
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  {/* Live Room Availability */}
                  <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-6 backdrop-blur-xl lg:col-span-7">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="font-display text-lg font-bold text-white">
                          Tình trạng phòng trống trực tiếp
                        </h3>
                        <p className="mt-0.5 text-sm text-slate-300">
                          Số máy trống theo phân khu — chọn cơ sở trước khi đến quán.
                        </p>
                      </div>
                      {dash.stores.length > 0 && (
                        <select
                          value={activeStoreId ?? ""}
                          onChange={(e) => setSelectedStoreId(Number(e.target.value))}
                          className="h-10 rounded-xl border border-white/12 bg-slate-950 px-3.5 text-sm font-semibold text-white focus:border-cyan-400 focus:outline-none"
                        >
                          {dash.stores.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
                      {(
                        availabilityQuery.data?.rooms ?? [
                          { room_type: "STANDARD", available: 6, in_use: 2, maintenance: 0, total: 8, min_rate: 10000 },
                          { room_type: "VIP", available: 8, in_use: 0, maintenance: 0, total: 8, min_rate: 20000 },
                          { room_type: "COUPLE", available: 2, in_use: 0, maintenance: 0, total: 2, min_rate: 25000 },
                          { room_type: "SUPER_VIP", available: 2, in_use: 0, maintenance: 0, total: 2, min_rate: 35000 },
                        ]
                      ).map((r) => {
                        const meta = ROOM_META[r.room_type] ?? ROOM_META.STANDARD;
                        return (
                          <div
                            key={r.room_type}
                            className="rounded-2xl border border-white/10 bg-white/[0.04] p-4"
                          >
                            <div className="font-mono text-xs font-bold text-cyan-300">{meta.short}</div>
                            <div className="mt-1 text-sm font-semibold text-white">{meta.label}</div>
                            <div className="mt-2 font-mono text-2xl font-extrabold text-emerald-300 tabular-nums">
                              {r.available}
                              <span className="text-xs font-medium text-slate-400">/{r.total} trống</span>
                            </div>
                            {r.min_rate ? (
                              <div className="mt-1 font-mono text-xs text-slate-300">
                                Từ {formatVnd(r.min_rate)}/h
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Top-Up Bonus Simulator */}
                  <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-6 backdrop-blur-xl lg:col-span-5">
                    <h3 className="flex items-center gap-2 font-display text-lg font-bold text-white">
                      <Calculator className="h-5 w-5 text-fuchsia-400" />
                      Ước tính thưởng khi nạp ví
                    </h3>
                    <p className="mt-1 text-sm text-slate-300">
                      Kiểm tra chính xác tiền khuyến mãi được cộng khi nạp tại quầy.
                    </p>
                    <div className="mt-4 flex gap-2">
                      <div className="relative flex-1">
                        <VndInput
                          value={quoteAmount}
                          onValueChange={setQuoteAmount}
                          placeholder="100.000"
                          aria-label="Số tiền nạp ước tính (VND)"
                          className="h-10 w-full rounded-xl border border-white/15 bg-slate-950 pl-3.5 pr-9 font-mono text-sm font-semibold text-white focus:border-cyan-400 focus:outline-none"
                        />
                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-slate-400">
                          ₫
                        </span>
                      </div>
                      <Button
                        variant="primary"
                        disabled={!isLive || !activeStoreId || quoteMutation.isPending}
                        onClick={() => quoteMutation.mutate()}
                      >
                        Tính thử
                      </Button>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {[50_000, 100_000, 200_000, 500_000].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setQuoteAmount(String(preset))}
                          className="rounded-lg border border-white/12 bg-white/[0.06] px-3.5 py-1.5 font-mono text-xs font-semibold text-slate-200 transition hover:border-cyan-400/50 hover:text-white cursor-pointer"
                        >
                          {preset / 1000}k
                        </button>
                      ))}
                    </div>
                    {quoteMutation.data && (
                      <div className="mt-4 rounded-2xl border border-cyan-400/30 bg-cyan-500/10 p-3.5 text-xs">
                        <div className="flex justify-between text-slate-300">
                          <span>Thưởng khuyến mãi:</span>
                          <strong className="font-mono text-amber-300">
                            +{formatVnd(quoteMutation.data.bonus_amount)}
                          </strong>
                        </div>
                        <div className="mt-1 flex justify-between text-sm font-bold text-white">
                          <span>Tổng tiền vào ví:</span>
                          <span className="font-mono text-cyan-300">
                            {formatVnd(quoteMutation.data.credited_total)}
                          </span>
                        </div>
                        {quoteMutation.data.next_tier && (
                          <div className="mt-1.5 text-xs text-slate-300">
                            Nạp thêm {formatVnd(quoteMutation.data.amount_to_next)} để đạt ưu đãi{" "}
                            <strong>+{quoteMutation.data.next_tier.bonus_percent}%</strong>!
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* ECharts Spending Trend + Usage Stats */}
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-5 backdrop-blur-xl lg:col-span-8">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="font-display text-base font-bold text-white">
                        Biểu đồ Chi tiêu &amp; Nạp ví (30 ngày)
                      </h3>
                      <span className="font-mono text-xs text-slate-400">Apache ECharts</span>
                    </div>
                    <EChart option={spendingChartOption} className="h-60" />
                  </div>

                  <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-5 backdrop-blur-xl lg:col-span-4">
                    <h3 className="flex items-center gap-2 font-display text-base font-bold text-white">
                      <Activity className="h-4 w-4 text-cyan-400" />
                      Phân tích thời gian chơi
                    </h3>
                    <div className="mt-4 space-y-3">
                      {[
                        {
                          label: "Tổng thời lượng (30 ngày)",
                          val: formatDuration(usageQuery.data?.usage_seconds ?? 18_000),
                        },
                        {
                          label: "Trung bình mỗi phiên",
                          val: formatDuration(usageQuery.data?.average_seconds ?? 7_200),
                        },
                        {
                          label: "Phiên dài nhất",
                          val: formatDuration(usageQuery.data?.longest_seconds ?? 10_800),
                        },
                        {
                          label: "Số máy đã trải nghiệm",
                          val: `${usageQuery.data?.machines ?? 3} máy`,
                        },
                      ].map((row) => (
                        <div
                          key={row.label}
                          className="flex items-center justify-between rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-2.5 text-xs"
                        >
                          <span className="text-slate-400">{row.label}</span>
                          <span className="font-mono text-sm font-bold text-white tabular-nums">{row.val}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* History Explorer */}
                {isLive && (
                  <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-6 backdrop-blur-xl">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                      <h3 className="flex items-center gap-2 font-display text-lg font-bold text-white">
                        <History className="h-5 w-5 text-cyan-400" />
                        Lịch sử hoạt động
                      </h3>
                      <div className="flex flex-wrap gap-2">
                        {(
                          [
                            { id: "transactions", label: "Giao dịch ví" },
                            { id: "invoices", label: "Hóa đơn" },
                            { id: "sessions", label: "Phiên chơi" },
                          ] as const
                        ).map((k) => (
                          <button
                            key={k.id}
                            type="button"
                            onClick={() => setHistoryKind(k.id)}
                            className={cn(
                              "rounded-xl border px-3.5 py-2 text-sm font-semibold cursor-pointer",
                              historyKind === k.id
                                ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-200"
                                : "border-white/10 bg-white/[0.04] text-slate-300 hover:text-white",
                            )}
                          >
                            {k.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {historyQuery.isLoading ? (
                      <Skeleton className="h-36 rounded-xl" />
                    ) : (historyQuery.data?.items.length ?? 0) === 0 ? (
                      <div className="rounded-xl border border-dashed border-white/15 py-8 text-center text-sm text-slate-400">
                        Chưa có bản ghi nào trong mục này.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="border-b border-white/10 text-xs uppercase text-slate-400">
                            <tr>
                              <th className="py-2.5 pr-3">Mã</th>
                              <th className="py-2.5 pr-3">Loại / Trạng thái</th>
                              <th className="py-2.5 pr-3 text-right">Số tiền / Thời lượng</th>
                              <th className="py-2.5 text-right">Thời gian</th>
                              {historyKind === "invoices" && <th className="py-2.5 pl-3 text-right">Biên lai</th>}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/8">
                            {historyQuery.data!.items.map((row, i) => {
                              const invoiceId = Number(row.id ?? row.invoice_id ?? 0);
                              return (
                                <tr key={i} className="hover:bg-white/[0.03]">
                                  <td className="py-3 pr-3 font-mono font-semibold text-cyan-300">
                                    {String(row.code ?? row.invoice_code ?? row.machine_code ?? `#${i + 1}`)}
                                  </td>
                                  <td className="py-3 pr-3 text-slate-200">
                                    {String(row.type ?? row.status ?? row.machine_code ?? "—")}
                                  </td>
                                  <td className="py-3 pr-3 text-right font-mono font-bold text-white tabular-nums">
                                    {typeof row.amount === "number"
                                      ? formatVnd(row.amount)
                                      : typeof row.total_amount === "number"
                                        ? formatVnd(row.total_amount)
                                        : typeof row.cost === "number"
                                          ? formatVnd(row.cost)
                                          : "—"}
                                  </td>
                                  <td className="py-3 text-right font-mono text-xs text-slate-400">
                                    {formatDateTime(String(row.created_at ?? row.started_at ?? ""))}
                                  </td>
                                  {historyKind === "invoices" && (
                                    <td className="py-3 pl-3 text-right">
                                      {invoiceId > 0 ? (
                                        <div className="inline-flex items-center gap-1.5">
                                          <a
                                            href={api.portal.exportInvoiceUrl(invoiceId, "html")}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                                            title="Xem & in biên lai HTML"
                                          >
                                            <Printer className="h-3.5 w-3.5" />
                                            In
                                          </a>
                                          <a
                                            href={api.portal.exportInvoiceUrl(invoiceId, "csv")}
                                            download
                                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/15"
                                            title="Tải CSV"
                                          >
                                            <Download className="h-3.5 w-3.5" />
                                            CSV
                                          </a>
                                        </div>
                                      ) : (
                                        <span className="text-slate-500">—</span>
                                      )}
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* ============================================================ */}
            {/* TAB 2: FOOD & DRINK MENU + CART DRAWER                       */}
            {/* ============================================================ */}
            {tab === "menu" && (
              menuData ? (
                <CustomerFoodOrderPanel
                  menu={menuData}
                  selectedStoreId={activeStoreId}
                  onSelectStore={setSelectedStoreId}
                  previewMode={previewMode}
                />
              ) : (
                <Skeleton className="h-96 rounded-3xl" />
              )
            )}

            {/* ============================================================ */}
            {/* TAB 3: GAME CENTER, LUCKY WHEEL, REWARDED ADS & COIN SHOP    */}
            {/* ============================================================ */}
            {tab === "game" && (
              gameData ? (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    <div id="lucky-wheel-stage" className="lg:col-span-6">
                      <LuckyWheelCard gameData={gameData} previewMode={previewMode} />
                    </div>

                    <div className="space-y-5 lg:col-span-6">
                      {/* Rewarded Ads Card */}
                      <div className="rounded-3xl border border-fuchsia-400/30 bg-gradient-to-br from-fuchsia-950/50 via-slate-900/90 to-indigo-950/60 p-6 shadow-xl">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-400/35 bg-fuchsia-500/15 px-3 py-1 text-xs font-semibold text-fuchsia-200">
                              <Tv className="h-3.5 w-3.5" />
                              Quảng cáo nhận thưởng tự nguyện
                            </div>
                            <h3 className="mt-2.5 font-display text-xl font-bold text-white">
                              Xem tin ưu đãi 10–15 giây → Nhận thêm lượt quay!
                            </h3>
                            <p className="mt-1.5 text-sm leading-relaxed text-slate-300">
                              Xác minh thời lượng bằng đồng hồ máy chủ. Còn{" "}
                              <strong className="font-mono text-cyan-300">
                                {adsQuery.data?.remaining ?? 3}/{adsQuery.data?.daily_cap ?? 3}
                              </strong>{" "}
                              lượt nhận thưởng hôm nay.
                            </p>
                          </div>
                        </div>
                        <div className="mt-5">
                          <Button
                            variant="primary"
                            disabled={
                              previewMode ||
                              startAdMutation.isPending ||
                              (adsQuery.data ? !adsQuery.data.enabled || adsQuery.data.remaining <= 0 : false)
                            }
                            onClick={() => startAdMutation.mutate()}
                          >
                            <Gift className="h-4 w-4" />
                            {startAdMutation.isPending ? "Đang tải..." : "Xem ngay để nhận thưởng"}
                          </Button>
                        </div>
                      </div>

                      {/* Coin Reward Shop */}
                      <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-6 backdrop-blur-xl">
                        <div className="mb-4 flex items-center justify-between gap-2">
                          <h3 className="flex items-center gap-2 font-display text-lg font-bold text-white">
                            <Coins className="h-5 w-5 text-amber-300" />
                            Cửa hàng đổi Xu → Voucher
                          </h3>
                          <span className="font-mono text-sm font-bold text-amber-300">
                            Đang có {gameData.wallet.balance} xu
                          </span>
                        </div>
                        <div className="space-y-3">
                          {gameData.shop.map((reward) => {
                            const affordable = !previewMode && gameData.wallet.balance >= reward.coin_cost;
                            return (
                              <div
                                key={reward.id}
                                className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4"
                              >
                                <div>
                                  <div className="text-[15px] font-bold text-white">{reward.name}</div>
                                  <div className="mt-1 text-xs text-slate-300">
                                    HSD {reward.valid_days} ngày • {reward.store_name ?? "Mọi cơ sở CyberHub"}
                                  </div>
                                </div>
                                <Button
                                  size="sm"
                                  variant={affordable ? "primary" : "secondary"}
                                  disabled={!affordable || redeemShopMutation.isPending}
                                  onClick={() => redeemShopMutation.mutate(reward.id)}
                                >
                                  <Coins className="h-4 w-4" />
                                  {reward.coin_cost} xu
                                </Button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Game Center Catalog */}
                  <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-6 backdrop-blur-xl">
                    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="font-display text-xl font-bold text-white">
                          CyberHub Game Center
                        </h3>
                        <p className="mt-1 text-sm text-slate-300">
                          Bấm vào bất kỳ mini-game sẵn sàng bên dưới để chơi ngay và mở khóa lượt nhận thưởng máy chủ.
                        </p>
                      </div>
                      <span className="rounded-full border border-cyan-400/25 bg-cyan-500/10 px-3 py-1 font-mono text-xs font-semibold text-cyan-200">
                        {gameData.catalog.filter((g) => g.active).length} game sẵn sàng
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                      {gameData.catalog.map((g) => {
                        const isWheel = g.code === "wheel";
                        const playableMini = g.code in PLAYABLE_MINI_GAMES;
                        const canPlay = g.active && (isWheel || playableMini);
                        const miniMeta = playableMini ? PLAYABLE_MINI_GAMES[g.code as MiniGameCode] : null;
                        const emoji = isWheel
                          ? "🎡"
                          : miniMeta
                            ? miniMeta.icon
                            : g.code === "bubble"
                              ? "🫧"
                              : g.code === "candy"
                                ? "🍬"
                                : "🎮";
                        return (
                          <button
                            key={g.code}
                            type="button"
                            disabled={!canPlay}
                            onClick={() => {
                              if (!canPlay) return;
                              if (isWheel) {
                                document
                                  .getElementById("lucky-wheel-stage")
                                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
                              } else {
                                setActiveMiniGame(g.code as MiniGameCode);
                              }
                            }}
                            className={cn(
                              "group flex min-h-[128px] flex-col justify-between rounded-2xl border p-4 text-left transition",
                              canPlay
                                ? miniMeta?.badge
                                  ? "border-fuchsia-400/35 bg-gradient-to-br from-fuchsia-500/[0.09] via-slate-900/75 to-cyan-500/[0.09] hover:-translate-y-0.5 hover:border-cyan-300/75 hover:shadow-lg hover:shadow-cyan-950/50 cursor-pointer"
                                  : "border-cyan-400/35 bg-cyan-500/[0.08] hover:-translate-y-0.5 hover:border-cyan-300/70 hover:bg-cyan-500/15 hover:shadow-lg hover:shadow-cyan-950/50 cursor-pointer"
                                : "border-white/8 bg-white/[0.02] opacity-55 cursor-not-allowed",
                            )}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-2xl leading-none" aria-hidden="true">{emoji}</span>
                                <div className="flex flex-wrap items-center justify-end gap-1.5">
                                  {miniMeta?.badge && (
                                    <span className="rounded-full bg-fuchsia-500/25 px-2 py-0.5 font-mono text-xs font-extrabold text-fuchsia-200">
                                      {miniMeta.badge}
                                    </span>
                                  )}
                                  {canPlay && (
                                    <span className="rounded-full bg-cyan-500/20 px-2.5 py-0.5 font-mono text-xs font-bold text-cyan-200 transition group-hover:bg-cyan-400 group-hover:text-slate-950">
                                      Chơi ngay
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="mt-3 text-base font-bold leading-snug text-white">{g.name}</div>
                            </div>
                            <div className="mt-2 font-mono text-xs text-slate-300">
                              {canPlay
                                ? isWheel
                                  ? "Quay thưởng mỗi ngày"
                                  : miniMeta!.goalLabel
                                : g.sponsored
                                  ? "Tài trợ sắp ra mắt"
                                  : "Tạm đóng"}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Sponsored Partner Iframe Sandbox Games */}
                    {(partnerGamesQuery.data?.length ?? 0) > 0 && (
                      <div className="mt-6 border-t border-white/10 pt-5">
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                          <h4 className="flex items-center gap-2 text-base font-bold text-white">
                            <ShieldCheck className="h-5 w-5 text-emerald-400" />
                            Game Tài trợ Đối tác (Iframe Sandbox · Thưởng xác thực HMAC)
                          </h4>
                          <span className="font-mono text-xs text-slate-300">
                            {partnerGamesQuery.data!.length} sự kiện đang mở
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                          {partnerGamesQuery.data!.map((pg) => (
                            <button
                              key={String(pg.code)}
                              type="button"
                              disabled={previewMode || launchPartnerGameMutation.isPending}
                              onClick={() => launchPartnerGameMutation.mutate(pg)}
                              className="group flex flex-col justify-between rounded-2xl border border-fuchsia-400/35 bg-gradient-to-br from-fuchsia-500/[0.1] via-slate-900/80 to-indigo-500/[0.09] p-5 text-left transition hover:-translate-y-0.5 hover:border-fuchsia-300/70 hover:shadow-lg cursor-pointer disabled:opacity-60"
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="rounded-full bg-fuchsia-500/20 px-2.5 py-0.5 font-mono text-xs font-bold text-fuchsia-200">
                                    {String(pg.partner_name ?? "PARTNER")}
                                  </span>
                                  {pg.reward_type !== "NONE" && Number(pg.reward_amount ?? 0) > 0 && (
                                    <span className="font-mono text-xs font-bold text-amber-300">
                                      +{String(pg.reward_amount)} {String(pg.reward_type)}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-2.5 text-base font-bold text-white">
                                  {String(pg.campaign_name ?? pg.code)}
                                </div>
                              </div>
                              <div className="mt-4 flex items-center justify-between text-xs text-slate-300">
                                <span className="font-mono text-slate-400">{String(pg.code)}</span>
                                <span className="inline-flex items-center gap-1.5 font-semibold text-cyan-300 group-hover:text-white">
                                  Chơi Sandbox
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </span>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Game Center Weekly & All-Time Leaderboard */}
                  <GameLeaderboardCard previewMode={previewMode} />
                </div>
              ) : (
                <Skeleton className="h-96 rounded-3xl" />
              )
            )}

            {/* ============================================================ */}
            {/* TAB 4: VOUCHER WALLET                                        */}
            {/* ============================================================ */}
            {tab === "vouchers" && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-white">Kho Voucher của tôi</h2>
                    <p className="mt-1 text-sm text-slate-300">
                      Đọc mã voucher cho nhân viên quầy để giảm giá đồ ăn, cộng giờ chơi hoặc cộng điểm.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {(
                      [
                        { id: "ACTIVE", label: `Còn hiệu lực (${vouchersData?.active ?? 0})` },
                        { id: "ALL", label: `Tất cả (${vouchersData?.items.length ?? 0})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setVoucherFilter(f.id)}
                        className={cn(
                          "rounded-xl border px-4 py-2 text-sm font-semibold cursor-pointer",
                          voucherFilter === f.id
                            ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-200"
                            : "border-white/10 bg-white/[0.04] text-slate-300 hover:text-white",
                        )}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredVouchers.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-white/15 py-14 text-center text-sm text-slate-300">
                    Chưa có voucher nào — ghé tab <strong>Game &amp; Xu</strong> để quay thưởng đổi quà!
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {filteredVouchers.map((v) => {
                      const active = v.state === "ACTIVE";
                      return (
                        <div
                          key={v.id}
                          className={cn(
                            "relative overflow-hidden rounded-2xl border p-5 backdrop-blur-xl",
                            active
                              ? "border-cyan-400/35 bg-gradient-to-br from-slate-900/95 via-cyan-950/35 to-slate-900/95"
                              : "border-white/10 bg-slate-900/60 opacity-65",
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span
                              className={cn(
                                "rounded-full px-2.5 py-0.5 font-mono text-xs font-bold",
                                active
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : v.state === "USED"
                                    ? "bg-indigo-500/20 text-indigo-300"
                                    : "bg-slate-500/20 text-slate-300",
                              )}
                            >
                              {v.state}
                            </span>
                            <span className="font-mono text-xs text-slate-400">{v.source}</span>
                          </div>
                          <h4 className="mt-3 font-display text-lg font-bold text-white">{v.name}</h4>
                          <div className="mt-1.5 text-sm text-slate-300">
                            {v.min_order_amount > 0
                              ? `Áp dụng đơn từ ${formatVnd(v.min_order_amount)}`
                              : "Không yêu cầu giá trị đơn tối thiểu"}
                          </div>
                          <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-dashed border-cyan-400/35 bg-slate-950/75 px-3.5 py-2.5">
                            <span className="font-mono text-base font-extrabold tracking-wider text-cyan-300">
                              {v.code}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyVoucher(v.code)}
                              className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
                            >
                              {copiedCode === v.code ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                              {copiedCode === v.code ? "Đã chép" : "Sao chép"}
                            </button>
                          </div>
                          <div className="mt-3 text-xs text-slate-400">
                            Hạn sử dụng: <span className="font-mono text-slate-300">{formatDateTime(v.expires_at)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ============================================================ */}
            {/* TAB 5: PROFILE, AVATAR & PASSWORD                            */}
            {/* ============================================================ */}
            {tab === "profile" && (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Avatar & Info */}
                <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-6 backdrop-blur-xl lg:col-span-6">
                  <h3 className="flex items-center gap-2 font-display text-lg font-bold text-white">
                    <User className="h-5 w-5 text-cyan-400" />
                    Thông tin hội viên &amp; Ảnh đại diện
                  </h3>

                  <div className="mt-5 flex items-center gap-4">
                    {dash?.avatar_version && isLive ? (
                      <img
                        src={api.portal.avatarUrl(dash.avatar_version)}
                        alt="Avatar"
                        className="h-16 w-16 rounded-2xl object-cover ring-2 ring-cyan-400/40"
                      />
                    ) : (
                      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/30 to-fuchsia-500/30 font-mono text-xl font-bold text-white ring-1 ring-white/20">
                        {(dash?.profile.full_name ?? "CH").slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <label className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer">
                        <ImagePlus className="h-3.5 w-3.5" />
                        Đổi ảnh đại diện
                        <input
                          type="file"
                          disabled={!isLive}
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) uploadAvatarMutation.mutate(f);
                          }}
                        />
                      </label>
                      {dash?.avatar_version && isLive && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => deleteAvatarMutation.mutate()}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Xóa ảnh
                        </Button>
                      )}
                    </div>
                  </div>

                  <form
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      if (isLive) updateProfileMutation.mutate();
                    }}
                    className="mt-6 space-y-4"
                  >
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">Họ và tên</label>
                      <input
                        required
                        disabled={!isLive}
                        value={fullName || dash?.profile.full_name || ""}
                        onChange={(e) => setFullName(e.target.value)}
                        className="h-10 w-full rounded-xl border border-white/15 bg-slate-950 px-3.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">Số điện thoại (10 số)</label>
                      <input
                        required
                        disabled={!isLive}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="0901000005"
                        className="h-10 w-full rounded-xl border border-white/15 bg-slate-950 px-3.5 font-mono text-sm text-white focus:border-cyan-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">
                        Nhập mật khẩu hiện tại để xác nhận
                      </label>
                      <input
                        type="password"
                        required
                        disabled={!isLive}
                        value={profilePassword}
                        onChange={(e) => setProfilePassword(e.target.value)}
                        className="h-10 w-full rounded-xl border border-white/15 bg-slate-950 px-3.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={!isLive || updateProfileMutation.isPending}
                    >
                      {updateProfileMutation.isPending ? "Đang lưu..." : "Lưu thông tin"}
                    </Button>
                  </form>
                </div>

                {/* Change Password */}
                <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-6 backdrop-blur-xl lg:col-span-6">
                  <h3 className="flex items-center gap-2 font-display text-lg font-bold text-white">
                    <ShieldCheck className="h-5 w-5 text-emerald-400" />
                    Đổi mật khẩu &amp; Bảo mật phiên
                  </h3>
                  <p className="mt-1 text-xs text-slate-400">
                    Đổi mật khẩu sẽ tự động tăng `auth_version` và đăng xuất toàn bộ thiết bị cũ ngay lập tức.
                  </p>
                  <form
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      if (isLive) changePasswordMutation.mutate();
                    }}
                    className="mt-5 space-y-4"
                  >
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">Mật khẩu hiện tại</label>
                      <input
                        type="password"
                        required
                        disabled={!isLive}
                        value={curPw}
                        onChange={(e) => setCurPw(e.target.value)}
                        className="h-10 w-full rounded-xl border border-white/15 bg-slate-950 px-3.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">Mật khẩu mới (≥ 6 ký tự)</label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        disabled={!isLive}
                        value={newPw}
                        onChange={(e) => setNewPw(e.target.value)}
                        className="h-10 w-full rounded-xl border border-white/15 bg-slate-950 px-3.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">Xác nhận mật khẩu mới</label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        disabled={!isLive}
                        value={confirmPw}
                        onChange={(e) => setConfirmPw(e.target.value)}
                        className="h-10 w-full rounded-xl border border-white/15 bg-slate-950 px-3.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={!isLive || changePasswordMutation.isPending}
                    >
                      <Lock className="h-4 w-4" />
                      {changePasswordMutation.isPending ? "Đang cập nhật..." : "Đổi mật khẩu ngay"}
                    </Button>
                  </form>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-white/12 bg-slate-950/92 px-2 py-2 backdrop-blur-xl lg:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
          {NAV_TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-semibold transition cursor-pointer",
                  active ? "bg-cyan-500/18 text-cyan-300" : "text-slate-400",
                )}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Realtime Notification Drawer */}
      <AnimatePresence>
        {notifOpen && (
          <div className="fixed inset-0 z-50 flex justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setNotifOpen(false)}
              className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
            />
            <motion.aside
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-white/15 bg-slate-950 p-6 text-white shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div>
                  <h3 className="font-display text-lg font-bold">Thông báo ({unreadCount} mới)</h3>
                  <p className="text-xs text-slate-400">Đơn đồ ăn, ví giờ chơi, ưu đãi mới nhất</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {unreadCount > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-cyan-300"
                      onClick={() => {
                        const unreadKeys = (notificationsQuery.data?.items ?? [])
                          .filter((n) => !n.read)
                          .map((n) => n.key);
                        if (unreadKeys.length > 0) markReadMutation.mutate(unreadKeys);
                      }}
                    >
                      <CheckCheck className="h-4 w-4" />
                      Đọc hết
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>
              <div className="flex-1 space-y-2.5 overflow-y-auto py-4">
                {(notificationsQuery.data?.items ?? []).length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">Chưa có thông báo nào.</div>
                ) : (
                  notificationsQuery.data!.items.map((n) => (
                    <div
                      key={n.key}
                      onClick={() => {
                        if (!n.read) markReadMutation.mutate([n.key]);
                      }}
                      className={cn(
                        "rounded-xl border p-3.5 text-xs transition cursor-pointer",
                        n.read
                          ? "border-white/8 bg-white/[0.02] text-slate-400"
                          : "border-cyan-400/35 bg-cyan-500/10 text-white",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-cyan-300">{n.kind}</span>
                        <span className="font-mono text-xs text-slate-400">
                          {formatDateTime(n.created_at)}
                        </span>
                      </div>
                      <div className="mt-1">
                        {n.name || n.code || "Cập nhật hệ thống"}
                        {typeof n.amount === "number" && n.amount > 0 ? ` • ${formatVnd(n.amount)}` : ""}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Rewarded Ad Modal */}
      <RewardedAdModal adSession={adSession} onClose={() => setAdSession(null)} />

      {/* Interactive Mini-Game Modal (lazy-loaded on demand + isolated ErrorBoundary) */}
      {activeMiniGame && (
        <ErrorBoundary
          compact
          resetKey={activeMiniGame}
          title="Mini-game gặp sự cố tạm thời"
          description="Nhấn Thử lại để mở lại trò chơi mà không mất dữ liệu phiên."
        >
          <Suspense fallback={null}>
            <CustomerMiniGameModal
              code={activeMiniGame}
              spinsLeft={gameData?.spins_left ?? 0}
              previewMode={previewMode}
              onClose={() => setActiveMiniGame(null)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Sandboxed Partner Game Iframe Modal (lazy-loaded on demand + isolated ErrorBoundary) */}
      {activePartnerGame && (
        <ErrorBoundary
          compact
          resetKey={activePartnerGame.session_id}
          title="Không thể mở khung game đối tác"
          description="Nhấn Thử lại hoặc đóng cửa sổ để tiếp tục sử dụng Cổng Hội viên."
        >
          <Suspense fallback={null}>
            <PartnerGameIframeModal
              game={activePartnerGame}
              onClose={() => setActivePartnerGame(null)}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
}
