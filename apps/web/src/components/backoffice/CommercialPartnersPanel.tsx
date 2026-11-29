import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileCheck2, Globe, Megaphone, Plus, Receipt } from "lucide-react";
import { toast } from "sonner";
import { Button, Modal } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatVnd } from "@/lib/utils";

function todayIsoDate(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function CommercialPartnersPanel() {
  const { actor, can } = useAuth();
  const qc = useQueryClient();

  const commQuery = useQuery({
    queryKey: ["backoffice", "commercial"],
    queryFn: () => api.backoffice.commercial(),
  });

  // Partner modal
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [cpCode, setCpCode] = useState("");
  const [cpName, setCpName] = useState("");
  const [cpType, setCpType] = useState<"GAME" | "AD_NETWORK" | "BOTH">("BOTH");
  const [cpSecretRef, setCpSecretRef] = useState("CYBERHUB_PARTNER_NEW_SECRET");

  // Contract modal
  const [contractModalOpen, setContractModalOpen] = useState(false);
  const [ctPartnerId, setCtPartnerId] = useState("");
  const [ctCode, setCtCode] = useState("");
  const [ctModel, setCtModel] = useState<"FIXED" | "CPM" | "CPC" | "CPA">("FIXED");
  const [ctRate, setCtRate] = useState("5000000");
  const [ctStartsOn, setCtStartsOn] = useState(todayIsoDate(0));
  const [ctEndsOn, setCtEndsOn] = useState(todayIsoDate(30));

  // Campaign modal
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [cmContractId, setCmContractId] = useState("");
  const [cmCode, setCmCode] = useState("");
  const [cmName, setCmName] = useState("");
  const [cmKind, setCmKind] = useState<"AD" | "GAME">("AD");
  const [cmStartDate, setCmStartDate] = useState(todayIsoDate(0));
  const [cmEndDate, setCmEndDate] = useState(todayIsoDate(15));
  const [cmBudget, setCmBudget] = useState("10000000");
  const [cmRewardType, setCmRewardType] = useState<"NONE" | "COINS" | "VOUCHER" | "EXTRA_SPIN">("NONE");
  const [cmRewardAmt, setCmRewardAmt] = useState("0");

  // Placement modal (Sandboxed Iframe)
  const [placementModalOpen, setPlacementModalOpen] = useState(false);
  const [plCampaignId, setPlCampaignId] = useState("");
  const [plCode, setPlCode] = useState("");
  const [plType, setPlType] = useState<"GAME" | "AD">("GAME");
  const [plSurface, setPlSurface] = useState<"GAME_CENTER" | "PORTAL_BANNER" | "REWARDED_AD">("GAME_CENTER");
  const [plEmbedUrl, setPlEmbedUrl] = useState("https://");

  // Settlement modal
  const [settlementModalOpen, setSettlementModalOpen] = useState(false);
  const [stContractId, setStContractId] = useState("");
  const [stStart, setStStart] = useState(todayIsoDate(0));
  const [stEnd, setStEnd] = useState(todayIsoDate(30));
  const [stAdj, setStAdj] = useState("0");
  const [stReason, setStReason] = useState("");

  const partners = (commQuery.data?.partners ?? []) as Record<string, unknown>[];
  const contracts = (commQuery.data?.contracts ?? []) as Record<string, unknown>[];
  const campaigns = (commQuery.data?.campaigns ?? []) as Record<string, unknown>[];
  const placements = (commQuery.data?.placements ?? []) as Record<string, unknown>[];
  const settlements = (commQuery.data?.settlements ?? []) as Record<string, unknown>[];

  const activeContracts = contracts.filter((c) => c.status === "ACTIVE");

  function openContractModal() {
    const activeP = partners.find((p) => p.status === "ACTIVE");
    setCtPartnerId(activeP ? String(activeP.id) : "");
    setCtCode("");
    setCtModel("FIXED");
    setCtRate("5000000");
    setCtStartsOn(todayIsoDate(0));
    setCtEndsOn(todayIsoDate(30));
    setContractModalOpen(true);
  }

  function openCampaignModal() {
    const first = activeContracts[0];
    setCmContractId(first ? String(first.id) : "");
    setCmCode("");
    setCmName("");
    setCmKind(first?.partner_type === "GAME" ? "GAME" : "AD");
    setCmStartDate(first ? String(first.starts_on ?? todayIsoDate(0)).slice(0, 10) : todayIsoDate(0));
    setCmEndDate(first ? String(first.ends_on ?? todayIsoDate(15)).slice(0, 10) : todayIsoDate(15));
    setCmBudget("10000000");
    setCmRewardType("NONE");
    setCmRewardAmt("0");
    setCampaignModalOpen(true);
  }

  function handleCampaignContractChange(contractId: string) {
    setCmContractId(contractId);
    const chosen = activeContracts.find((c) => String(c.id) === contractId);
    if (chosen) {
      if (chosen.partner_type === "GAME") setCmKind("GAME");
      else if (chosen.partner_type === "AD_NETWORK") setCmKind("AD");
      setCmStartDate(String(chosen.starts_on ?? cmStartDate).slice(0, 10));
      setCmEndDate(String(chosen.ends_on ?? cmEndDate).slice(0, 10));
    }
  }

  function openPlacementModal() {
    const first = campaigns[0];
    setPlCampaignId(first ? String(first.id) : "");
    setPlCode("");
    const kind = first?.kind === "AD" ? "AD" : "GAME";
    setPlType(kind);
    setPlSurface(kind === "GAME" ? "GAME_CENTER" : "PORTAL_BANNER");
    setPlEmbedUrl(kind === "GAME" ? "https://partner-game.example.com/play" : "");
    setPlacementModalOpen(true);
  }

  function handlePlacementCampaignChange(campaignId: string) {
    setPlCampaignId(campaignId);
    const chosen = campaigns.find((c) => String(c.id) === campaignId);
    if (chosen) {
      const kind = chosen.kind === "AD" ? "AD" : "GAME";
      setPlType(kind);
      setPlSurface(kind === "GAME" ? "GAME_CENTER" : "PORTAL_BANNER");
    }
  }

  function openSettlementModal() {
    const first = activeContracts[0] ?? contracts[0];
    setStContractId(first ? String(first.id) : "");
    setStStart(first ? String(first.starts_on ?? todayIsoDate(0)).slice(0, 10) : todayIsoDate(0));
    setStEnd(first ? String(first.ends_on ?? todayIsoDate(30)).slice(0, 10) : todayIsoDate(30));
    setStAdj("0");
    setStReason("");
    setSettlementModalOpen(true);
  }

  function handleSettlementContractChange(contractId: string) {
    setStContractId(contractId);
    const chosen = contracts.find((c) => String(c.id) === contractId);
    if (chosen) {
      setStStart(String(chosen.starts_on ?? stStart).slice(0, 10));
      setStEnd(String(chosen.ends_on ?? stEnd).slice(0, 10));
    }
  }

  const createPartnerMut = useMutation({
    mutationFn: () =>
      api.backoffice.createPartner({
        code: cpCode.trim().toUpperCase(),
        name: cpName.trim(),
        partner_type: cpType,
        status: "ACTIVE",
        callback_secret_ref: cpSecretRef.trim().toUpperCase(),
      }),
    onSuccess: () => {
      toast.success("Đã thêm đối tác thương mại");
      void qc.invalidateQueries({ queryKey: ["backoffice", "commercial"] });
      setPartnerModalOpen(false);
      setCpCode("");
      setCpName("");
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể lưu đối tác"),
  });

  const createContractMut = useMutation({
    mutationFn: () =>
      api.backoffice.createContract({
        partner_id: Number(ctPartnerId),
        code: ctCode.trim().toUpperCase(),
        revenue_model: ctModel,
        rate_amount: Number(ctRate) || 0,
        starts_on: ctStartsOn,
        ends_on: ctEndsOn,
      }),
    onSuccess: () => {
      toast.success("Đã lập hợp đồng thương mại (trạng thái DRAFT chờ duyệt chéo)");
      void qc.invalidateQueries({ queryKey: ["backoffice", "commercial"] });
      setContractModalOpen(false);
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể tạo hợp đồng"),
  });

  const activateContractMut = useMutation({
    mutationFn: (id: number) => api.backoffice.activateContract(id),
    onSuccess: () => {
      toast.success("Đã kích hoạt hợp đồng thương mại");
      void qc.invalidateQueries({ queryKey: ["backoffice", "commercial"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể kích hoạt hợp đồng"),
  });

  const createCampaignMut = useMutation({
    mutationFn: () =>
      api.backoffice.createCampaign({
        contract_id: Number(cmContractId),
        code: cmCode.trim().toUpperCase(),
        name: cmName.trim(),
        kind: cmKind,
        starts_at: `${cmStartDate}T00:00:00Z`,
        ends_at: `${cmEndDate}T23:59:59Z`,
        budget_amount: cmBudget.trim() ? Number(cmBudget) : null,
        reward_type: cmRewardType,
        reward_amount: cmRewardType === "NONE" ? 0 : Number(cmRewardAmt) || 0,
      }),
    onSuccess: () => {
      toast.success("Đã tạo chiến dịch đối tác (DRAFT)");
      void qc.invalidateQueries({ queryKey: ["backoffice", "commercial"] });
      setCampaignModalOpen(false);
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể tạo chiến dịch"),
  });

  const campaignStatusMut = useMutation({
    mutationFn: ({ id, status }: { id: number; status: "ACTIVE" | "PAUSED" | "ENDED" }) =>
      api.backoffice.setCampaignStatus(id, status),
    onSuccess: () => {
      toast.success("Đã cập nhật trạng thái chiến dịch");
      void qc.invalidateQueries({ queryKey: ["backoffice", "commercial"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể đổi trạng thái"),
  });

  const createPlacementMut = useMutation({
    mutationFn: () =>
      api.backoffice.createPlacement({
        campaign_id: Number(plCampaignId),
        store_id: null,
        code: plCode.trim().toUpperCase(),
        placement_type: plType,
        surface: plSurface,
        embed_url: plType === "GAME" ? plEmbedUrl.trim() : null,
      }),
    onSuccess: () => {
      toast.success("Đã tạo vị trí nhúng Iframe Sandbox");
      void qc.invalidateQueries({ queryKey: ["backoffice", "commercial"] });
      setPlacementModalOpen(false);
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể tạo vị trí nhúng"),
  });

  const generateSettlementMut = useMutation({
    mutationFn: () => {
      const adj = Number(stAdj) || 0;
      return api.backoffice.generateSettlement({
        contract_id: Number(stContractId),
        period_start: stStart,
        period_end: stEnd,
        adjustment_amount: adj,
        adjustment_reason: adj !== 0 ? stReason.trim() : null,
      });
    },
    onSuccess: () => {
      toast.success("Đã lập bảng quyết toán đối tác (chờ duyệt chéo)");
      void qc.invalidateQueries({ queryKey: ["backoffice", "commercial"] });
      setSettlementModalOpen(false);
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể lập quyết toán"),
  });

  const approveSettlementMut = useMutation({
    mutationFn: (id: number) => api.backoffice.approveSettlement(id),
    onSuccess: () => {
      toast.success("Đã phê duyệt quyết toán đối tác");
      void qc.invalidateQueries({ queryKey: ["backoffice", "commercial"] });
    },
    onError: (e) => toast.error(e instanceof CyberHubApiError ? e.message : "Không thể duyệt quyết toán"),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-fg">
            Đối tác Thương mại, Hợp đồng, Chiến dịch &amp; Quyết toán
          </h2>
          <p className="mt-1 text-sm text-fg-muted">
            Quản lý đối tác Game &amp; Ad Network, hợp đồng tài trợ, vị trí nhúng Iframe Sandbox và đối soát quyết toán 2 cấp.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can("commercial_manage") && (
            <>
              <Button size="sm" variant="secondary" onClick={() => setPartnerModalOpen(true)}>
                <Plus className="h-4 w-4" /> Đối tác
              </Button>
              <Button size="sm" variant="secondary" onClick={openContractModal} disabled={partners.length === 0}>
                <FileCheck2 className="h-4 w-4" /> Hợp đồng
              </Button>
              <Button size="sm" variant="secondary" onClick={openCampaignModal} disabled={activeContracts.length === 0}>
                <Megaphone className="h-4 w-4" /> Chiến dịch
              </Button>
              <Button size="sm" variant="secondary" onClick={openPlacementModal} disabled={campaigns.length === 0}>
                <Globe className="h-4 w-4" /> Vị trí nhúng
              </Button>
            </>
          )}
          {can("commercial_reconcile") && (
            <Button size="sm" variant="primary" onClick={openSettlementModal} disabled={contracts.length === 0}>
              <Receipt className="h-4 w-4" /> Lập quyết toán
            </Button>
          )}
        </div>
      </div>

      {/* Commercial KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Đối tác thương mại</div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-fg tabular-nums">{partners.length}</div>
          <div className="mt-0.5 text-xs text-fg-muted">Game &amp; Mạng quảng cáo</div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Hợp đồng</div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-cyan-600 dark:text-cyan-300 tabular-nums">
            {contracts.length}
          </div>
          <div className="mt-0.5 text-xs text-fg-muted">{activeContracts.length} hợp đồng đang hiệu lực</div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Chiến dịch · Nhúng</div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-indigo-500 dark:text-indigo-300 tabular-nums">
            {campaigns.length} / {placements.length}
          </div>
          <div className="mt-0.5 text-xs text-fg-muted">Vị trí Iframe Sandbox</div>
        </div>
        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.05] p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-300">
            Kỳ quyết toán
          </div>
          <div className="mt-1.5 font-mono text-2xl font-extrabold text-emerald-600 dark:text-emerald-300 tabular-nums">
            {settlements.length}
          </div>
          <div className="mt-0.5 text-xs text-fg-muted">Đối soát Maker-Checker</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Partners */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
            <h3 className="text-base font-bold text-fg">Đối tác</h3>
            <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 font-mono text-xs font-bold text-fg-muted">
              {partners.length}
            </span>
          </div>
          <div className="space-y-3 text-sm">
            {partners.map((p) => (
              <div key={String(p.id)} className="rounded-xl border border-border/70 bg-surface-elevated/60 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">{String(p.code)}</span>
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {String(p.status)}
                  </span>
                </div>
                <div className="mt-1.5 text-[15px] font-semibold text-fg">{String(p.name)}</div>
                <div className="mt-1 truncate font-mono text-xs text-fg-muted">{String(p.callback_secret_ref)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Contracts */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
            <h3 className="text-base font-bold text-fg">Hợp đồng</h3>
            <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 font-mono text-xs font-bold text-fg-muted">
              {contracts.length}
            </span>
          </div>
          <div className="space-y-3 text-sm">
            {contracts.map((c) => {
              const isDraft = c.status === "DRAFT";
              const canActivate = can("commercial_manage") && isDraft && c.created_by !== actor?.employee_id;
              return (
                <div key={String(c.id)} className="rounded-xl border border-border/70 bg-surface-elevated/60 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-fg">{String(c.code)}</span>
                    <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                      {String(c.status)}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[15px] font-semibold text-fg">{String(c.partner_name)}</div>
                  <div className="mt-1 text-sm text-fg-muted">
                    {String(c.revenue_model)} ·{" "}
                    <strong className="font-mono text-fg">{formatVnd(Number(c.rate_amount ?? 0))}</strong>
                  </div>
                  <div className="mt-1 font-mono text-xs text-fg-subtle">
                    {String(c.starts_on ?? "").slice(0, 10)} → {String(c.ends_on ?? "").slice(0, 10)}
                  </div>
                  {canActivate && (
                    <div className="mt-3">
                      <Button size="sm" variant="primary" onClick={() => activateContractMut.mutate(Number(c.id))}>
                        <CheckCircle2 className="h-4 w-4" />
                        Kích hoạt HĐ
                      </Button>
                    </div>
                  )}
                  {isDraft && c.created_by === actor?.employee_id && (
                    <div className="mt-2 text-xs font-medium text-amber-600 dark:text-amber-300">
                      Chờ quản lý khác duyệt kích hoạt (SoD)
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Campaigns */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
            <h3 className="text-base font-bold text-fg">Chiến dịch</h3>
            <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 font-mono text-xs font-bold text-fg-muted">
              {campaigns.length}
            </span>
          </div>
          <div className="space-y-3 text-sm">
            {campaigns.map((cm) => (
              <div key={String(cm.id)} className="rounded-xl border border-border/70 bg-surface-elevated/60 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-fg">{String(cm.code)}</span>
                  <span className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-xs font-semibold text-fg-muted">
                    {String(cm.status)}
                  </span>
                </div>
                <div className="mt-1.5 text-[15px] font-semibold text-fg">{String(cm.name)}</div>
                <div className="mt-1 text-[13px] text-fg-muted">
                  {String(cm.kind)} • Thưởng: <strong className="font-mono text-fg">{String(cm.reward_type ?? "NONE")}</strong>
                </div>
                {can("commercial_manage") && cm.status !== "ENDED" && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {cm.status === "ACTIVE" ? (
                      <Button size="sm" variant="secondary" onClick={() => campaignStatusMut.mutate({ id: Number(cm.id), status: "PAUSED" })}>
                        Tạm dừng
                      </Button>
                    ) : (
                      <Button size="sm" variant="primary" onClick={() => campaignStatusMut.mutate({ id: Number(cm.id), status: "ACTIVE" })}>
                        Kích hoạt
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => campaignStatusMut.mutate({ id: Number(cm.id), status: "ENDED" })}>
                      Kết thúc
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Active Sandboxed Iframe Placements */}
      {placements.length > 0 && (
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <h3 className="text-base font-bold text-fg">Vị trí nhúng Iframe Sandbox ({placements.length})</h3>
            <span className="rounded-full bg-cyan-500/12 px-3 py-1 font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-300">
              sandbox=&quot;allow-scripts allow-pointer-lock&quot;
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {placements.map((pl) => (
              <div key={String(pl.id)} className="rounded-xl border border-border bg-surface-elevated/55 p-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">{String(pl.code)}</span>
                  <span className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-xs font-semibold text-fg-muted">
                    {String(pl.surface)}
                  </span>
                </div>
                <div className="mt-1.5 text-[15px] font-semibold text-fg">
                  {String(pl.campaign_name || `Chiến dịch #${pl.campaign_id}`)}
                </div>
                {pl.embed_url ? (
                  <div className="mt-1 truncate font-mono text-xs text-fg-muted">{String(pl.embed_url)}</div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Settlements Reconciliation Ledger */}
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <h3 className="text-base font-bold text-fg">Bảng quyết toán đối tác ({settlements.length})</h3>
          <span className="text-sm text-fg-muted">Áp dụng đối soát 2 cấp (Maker-Checker SoD)</span>
        </div>
        {settlements.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-fg-muted">
            Chưa có kỳ quyết toán nào. Bấm <strong>Lập quyết toán</strong> để tổng hợp doanh thu hợp đồng.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {settlements.map((st) => {
              const isPending = st.status === "PENDING" || st.status === "DRAFT";
              const canApprove =
                can("commercial_reconcile") && isPending && st.generated_by !== actor?.employee_id;
              return (
                <div key={String(st.id)} className="rounded-xl border border-border bg-surface-elevated/55 p-4 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">
                      {String(st.contract_code ?? `HĐ #${st.contract_id}`)}
                    </span>
                    <span className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-xs font-semibold text-fg-muted">
                      {String(st.status)}
                    </span>
                  </div>
                  <div className="mt-1.5 font-mono text-xs text-fg-muted">
                    Kỳ: {String(st.period_start ?? "").slice(0, 10)} → {String(st.period_end ?? "").slice(0, 10)}
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-sm text-fg-muted">Thực nhận (Net)</span>
                    <strong className="font-mono text-base font-extrabold text-emerald-600 dark:text-emerald-300 tabular-nums">
                      {formatVnd(Number(st.net_amount ?? 0))}
                    </strong>
                  </div>
                  {canApprove && (
                    <div className="mt-3">
                      <Button size="sm" variant="primary" onClick={() => approveSettlementMut.mutate(Number(st.id))}>
                        <CheckCircle2 className="h-4 w-4" />
                        Duyệt quyết toán
                      </Button>
                    </div>
                  )}
                  {isPending && st.generated_by === actor?.employee_id && (
                    <div className="mt-2 text-xs font-medium text-amber-600 dark:text-amber-300">
                      Chờ người đối soát khác duyệt (SoD)
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modals */}
      <Modal open={partnerModalOpen} onClose={() => setPartnerModalOpen(false)} title="Thêm đối tác thương mại">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); createPartnerMut.mutate(); }} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <input required value={cpCode} onChange={(e) => setCpCode(e.target.value.toUpperCase())} placeholder="Mã (VD: VNG_GAMES)" className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            <select value={cpType} onChange={(e) => setCpType(e.target.value as typeof cpType)} className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg">
              <option value="BOTH">GAME + AD_NETWORK</option>
              <option value="GAME">GAME</option>
              <option value="AD_NETWORK">AD_NETWORK</option>
            </select>
          </div>
          <input required value={cpName} onChange={(e) => setCpName(e.target.value)} placeholder="Tên đối tác" className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg" />
          <input required value={cpSecretRef} onChange={(e) => setCpSecretRef(e.target.value.toUpperCase())} placeholder="Tên biến ENV secret (CYBERHUB_PARTNER_*_SECRET)" className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-xs text-fg" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPartnerModalOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={createPartnerMut.isPending}>Lưu đối tác</Button>
          </div>
        </form>
      </Modal>

      <Modal open={contractModalOpen} onClose={() => setContractModalOpen(false)} title="Lập hợp đồng thương mại (DRAFT)">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); createContractMut.mutate(); }} className="space-y-3.5">
          <select required value={ctPartnerId} onChange={(e) => setCtPartnerId(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg">
            <option value="">— Chọn đối tác đang hoạt động —</option>
            {partners
              .filter((p) => p.status === "ACTIVE")
              .map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  {String(p.code)} — {String(p.name)}
                </option>
              ))}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input required minLength={3} value={ctCode} onChange={(e) => setCtCode(e.target.value.toUpperCase())} placeholder="Mã HĐ (VD: HD-Q4-01)" className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            <select value={ctModel} onChange={(e) => setCtModel(e.target.value as typeof ctModel)} className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg">
              <option value="FIXED">FIXED (Trọn gói)</option>
              <option value="CPM">CPM (1000 hiển thị)</option>
              <option value="CPC">CPC (Lượt nhấp)</option>
              <option value="CPA">CPA (Hoàn tất)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-fg-muted">Đơn giá / Giá trị hợp đồng (VND)</label>
            <input type="number" required min={0} value={ctRate} onChange={(e) => setCtRate(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Từ ngày</label>
              <input type="date" required value={ctStartsOn} onChange={(e) => setCtStartsOn(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Đến ngày</label>
              <input type="date" required value={ctEndsOn} onChange={(e) => setCtEndsOn(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setContractModalOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={createContractMut.isPending}>Lập hợp đồng</Button>
          </div>
        </form>
      </Modal>

      <Modal open={campaignModalOpen} onClose={() => setCampaignModalOpen(false)} title="Tạo chiến dịch thương mại">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); createCampaignMut.mutate(); }} className="space-y-3.5">
          <select required value={cmContractId} onChange={(e) => handleCampaignContractChange(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg">
            <option value="">— Chọn hợp đồng ACTIVE —</option>
            {activeContracts.map((c) => (
              <option key={String(c.id)} value={String(c.id)}>
                {String(c.code)} — {String(c.partner_name)}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input required minLength={3} value={cmCode} onChange={(e) => setCmCode(e.target.value.toUpperCase())} placeholder="Mã CD (VD: CMP-TET)" className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            <select value={cmKind} onChange={(e) => setCmKind(e.target.value as "AD" | "GAME")} className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg">
              <option value="AD">AD (Quảng cáo)</option>
              <option value="GAME">GAME (Minigame đối tác)</option>
            </select>
          </div>
          <input required value={cmName} onChange={(e) => setCmName(e.target.value)} placeholder="Tên chiến dịch" className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg" />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Bắt đầu</label>
              <input type="date" required value={cmStartDate} onChange={(e) => setCmStartDate(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Kết thúc</label>
              <input type="date" required value={cmEndDate} onChange={(e) => setCmEndDate(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Ngân sách</label>
              <input type="number" min={0} value={cmBudget} onChange={(e) => setCmBudget(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2.5 font-mono text-xs text-fg" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Loại thưởng</label>
              <select value={cmRewardType} onChange={(e) => setCmRewardType(e.target.value as typeof cmRewardType)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2 text-xs text-fg">
                <option value="NONE">Không thưởng</option>
                <option value="COINS">COINS</option>
                <option value="EXTRA_SPIN">EXTRA_SPIN</option>
                <option value="VOUCHER">VOUCHER</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Số lượng</label>
              <input
                type="number"
                min={0}
                disabled={cmRewardType === "NONE"}
                value={cmRewardType === "NONE" ? "0" : cmRewardAmt}
                onChange={(e) => setCmRewardAmt(e.target.value)}
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-2.5 font-mono text-xs text-fg disabled:opacity-50"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCampaignModalOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={createCampaignMut.isPending}>Tạo chiến dịch</Button>
          </div>
        </form>
      </Modal>

      <Modal open={placementModalOpen} onClose={() => setPlacementModalOpen(false)} title="Tạo vị trí nhúng Iframe Sandbox">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); createPlacementMut.mutate(); }} className="space-y-3.5">
          <select required value={plCampaignId} onChange={(e) => handlePlacementCampaignChange(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg">
            <option value="">— Chọn chiến dịch —</option>
            {campaigns.map((c) => (
              <option key={String(c.id)} value={String(c.id)}>
                {String(c.code)} — {String(c.name)} ({String(c.kind)})
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input required minLength={3} value={plCode} onChange={(e) => setPlCode(e.target.value.toUpperCase())} placeholder="Mã vị trí (VD: GAME-PARTNER-01)" className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            <select value={plSurface} onChange={(e) => setPlSurface(e.target.value as typeof plSurface)} className="h-10 rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg">
              {plType === "GAME" ? (
                <option value="GAME_CENTER">GAME_CENTER</option>
              ) : (
                <>
                  <option value="PORTAL_BANNER">PORTAL_BANNER</option>
                  <option value="REWARDED_AD">REWARDED_AD</option>
                </>
              )}
            </select>
          </div>
          {plType === "GAME" && (
            <div>
              <label className="mb-1 block text-xs text-fg-muted">HTTPS Embed URL (Iframe Sandbox)</label>
              <input
                type="url"
                required
                value={plEmbedUrl}
                onChange={(e) => setPlEmbedUrl(e.target.value)}
                placeholder="https://arena.partner.example/embed"
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-xs text-fg"
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPlacementModalOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={createPlacementMut.isPending}>Tạo vị trí nhúng</Button>
          </div>
        </form>
      </Modal>

      <Modal open={settlementModalOpen} onClose={() => setSettlementModalOpen(false)} title="Lập bảng quyết toán đối tác">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); generateSettlementMut.mutate(); }} className="space-y-3.5">
          <select required value={stContractId} onChange={(e) => handleSettlementContractChange(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg">
            <option value="">— Chọn hợp đồng —</option>
            {contracts.map((c) => (
              <option key={String(c.id)} value={String(c.id)}>
                {String(c.code)} — {String(c.partner_name)} ({String(c.revenue_model)})
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Kỳ từ ngày</label>
              <input type="date" required value={stStart} onChange={(e) => setStStart(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Đến ngày</label>
              <input type="date" required value={stEnd} onChange={(e) => setStEnd(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Điều chỉnh (VND, ±)</label>
              <input type="number" value={stAdj} onChange={(e) => setStAdj(e.target.value)} className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-sm text-fg" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-fg-muted">Lý do điều chỉnh (nếu ≠ 0)</label>
              <input
                required={Number(stAdj) !== 0}
                minLength={Number(stAdj) !== 0 ? 5 : 0}
                value={stReason}
                onChange={(e) => setStReason(e.target.value)}
                placeholder="Ghi rõ lý do..."
                className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setSettlementModalOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary" disabled={generateSettlementMut.isPending}>Lập quyết toán</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
