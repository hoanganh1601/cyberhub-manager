"""In-memory commercial partners, contracts, campaigns and settlements repository adapter."""

from __future__ import annotations

from datetime import date, timedelta


class MemoryCommercialRepository:
    """In-memory persistence plugged into the real CommercialService."""

    def __init__(self, data, mgmt_repo, clock) -> None:
        self._data = data
        self._mgmt = mgmt_repo
        self._clock = clock
        self._partners: dict[int, dict] = {}
        self._contracts: dict[int, dict] = {}
        self._campaigns: dict[int, dict] = {}
        self._placements: dict[int, dict] = {}
        self._settlements: dict[int, dict] = {}
        self._seq = {"partner": 0, "contract": 0, "campaign": 0, "placement": 0, "settlement": 0}

    def seed_demo(self) -> None:
        director = next((e for e in self._data.employees.values() if e.username == "giamdoc01"), None)
        emp_id = director.id if director else 1
        today = date.today()
        partner_id = self.save_partner(
            None, None,
            ("GARENA_VN", "Garena Esports Vietnam", "GAME", "ACTIVE",
             "CYBERHUB_PARTNER_GARENA_SECRET", "Minh Tuấn", "partner@garena.vn"),
        )
        self.save_partner(
            None, None,
            ("CYBER_ADS", "CyberAds Network Asia", "AD_NETWORK", "ACTIVE",
             "CYBERHUB_PARTNER_CYBERADS_SECRET", "Lan Anh", "ads@cyberads.io"),
        )
        contract_id = self.create_contract(
            None, (partner_id, "CTR-GARENA-2026", "FIXED", 15_000_000, today - timedelta(days=30), today + timedelta(days=180), emp_id)
        )
        self._contracts[contract_id]["status"] = "ACTIVE"
        now = self._clock().replace(tzinfo=None)
        campaign_id = self.create_campaign(
            None,
            (contract_id, "CMP-ARENA-Q4", "Giải đấu CyberHub Arena Q4", "GAME", "ACTIVE",
             now - timedelta(days=7), now + timedelta(days=45), 15_000_000, "COINS", 25, emp_id),
        )
        self.create_placement(
            None, (campaign_id, None, "GAME-ARENA-LOBBY", "GAME", "GAME_CENTER",
                   "https://arena.example.com/embed", "https://arena.example.com",
                   "allow-scripts", None, None),
        )

    def overview(self, conn, store_id: int, *, include_global: bool = False) -> dict:
        return dict(
            partners=[dict(p) for p in self._partners.values()],
            contracts=[self.contract(conn, c["id"]) for c in self._contracts.values()],
            campaigns=[self.campaign(conn, c["id"]) for c in self._campaigns.values()],
            placements=[dict(p) for p in self._placements.values()],
            settlements=[dict(s) for s in self._settlements.values()],
        )

    def partner(self, conn, partner_id: int, *, lock: bool = False) -> dict | None:
        p = self._partners.get(partner_id)
        return dict(p) if p else None

    def save_partner(self, conn, partner_id, values) -> int:
        code, name, partner_type, status, secret_ref, contact_name, contact_email = values
        if partner_id is None:
            self._seq["partner"] += 1
            partner_id = self._seq["partner"]
        self._partners[partner_id] = dict(
            id=partner_id, code=code, name=name, partner_type=partner_type,
            status=status, callback_secret_ref=secret_ref,
            contact_name=contact_name, contact_email=contact_email,
        )
        return partner_id

    def contract(self, conn, contract_id: int, *, lock: bool = False) -> dict | None:
        c = self._contracts.get(contract_id)
        if not c:
            return None
        p = self._partners.get(c["partner_id"], {})
        return dict(c, partner_name=p.get("name", ""), partner_type=p.get("partner_type", "BOTH"), partner_status=p.get("status", "ACTIVE"))

    def create_contract(self, conn, values) -> int:
        partner_id, code, model, rate, starts_on, ends_on, emp_id = values
        self._seq["contract"] += 1
        cid = self._seq["contract"]
        self._contracts[cid] = dict(
            id=cid, partner_id=partner_id, code=code, revenue_model=model,
            rate_amount=rate, starts_on=starts_on, ends_on=ends_on,
            status="DRAFT", created_by=emp_id, activated_by=None,
        )
        return cid

    def activate_contract(self, conn, contract_id: int, emp_id: int) -> int:
        c = self._contracts.get(contract_id)
        if not c or c["status"] != "DRAFT":
            return 0
        c.update(status="ACTIVE", activated_by=emp_id)
        return 1

    def campaign(self, conn, campaign_id: int, *, lock: bool = False) -> dict | None:
        c = self._campaigns.get(campaign_id)
        if not c:
            return None
        ctr = self.contract(conn, c["contract_id"]) or {}
        return dict(c, contract_code=ctr.get("code", ""), contract_status=ctr.get("status", "ACTIVE"), partner_status=ctr.get("partner_status", "ACTIVE"))

    def create_campaign(self, conn, values) -> int:
        contract_id, code, name, kind, status, starts_at, ends_at, budget, reward_type, reward_amount, emp_id = values
        self._seq["campaign"] += 1
        cid = self._seq["campaign"]
        self._campaigns[cid] = dict(
            id=cid, contract_id=contract_id, code=code, name=name, kind=kind,
            status=status, starts_at=starts_at, ends_at=ends_at,
            budget_amount=budget, reward_type=reward_type, reward_amount=reward_amount,
            created_by=emp_id,
        )
        return cid

    def set_campaign_status(self, conn, campaign_id: int, status: str) -> int:
        c = self._campaigns.get(campaign_id)
        if not c or c["status"] == status:
            return 0
        c["status"] = status
        return 1

    def create_placement(self, conn, values) -> int:
        campaign_id, store_id, code, placement_type, surface, embed_url, allowed_origin, sandbox, legacy_game_id, legacy_ad_id = values
        self._seq["placement"] += 1
        pid = self._seq["placement"]
        self._placements[pid] = dict(
            id=pid, campaign_id=campaign_id, store_id=store_id, code=code,
            placement_type=placement_type, surface=surface, embed_url=embed_url,
            allowed_origin=allowed_origin, sandbox_policy=sandbox,
        )
        return pid

    def contract_placements(self, conn, contract_id: int) -> list[dict]:
        cmp_ids = {c["id"] for c in self._campaigns.values() if c["contract_id"] == contract_id}
        return [dict(placement_id=p["id"], units=1) for p in self._placements.values() if p["campaign_id"] in cmp_ids]

    def settlement_units(self, conn, contract_id: int, event_type: str, start, before) -> list[dict]:
        return self.contract_placements(conn, contract_id)

    def overlapping_settlement(self, conn, contract_id: int, period_start: date, period_end: date) -> bool:
        return any(
            s["contract_id"] == contract_id and s["period_start"] <= period_end and period_start <= s["period_end"]
            for s in self._settlements.values()
        )

    def create_settlement(self, conn, values, lines) -> int:
        contract_id, period_start, period_end, gross, adjustment, reason, net, emp_id = values
        self._seq["settlement"] += 1
        sid = self._seq["settlement"]
        ctr = self._contracts.get(contract_id, {})
        self._settlements[sid] = dict(
            id=sid, contract_id=contract_id, contract_code=ctr.get("code", ""),
            period_start=period_start, period_end=period_end,
            gross_amount=gross, adjustment_amount=adjustment, adjustment_reason=reason,
            net_amount=net, status="PENDING", generated_by=emp_id, approved_by=None,
            created_at=self._clock(),
        )
        return sid

    def settlement(self, conn, settlement_id: int, *, lock: bool = False) -> dict | None:
        s = self._settlements.get(settlement_id)
        return dict(s) if s else None

    def approve_settlement(self, conn, settlement_id: int, emp_id: int) -> int:
        s = self._settlements.get(settlement_id)
        if not s or s["status"] != "PENDING":
            return 0
        s.update(status="APPROVED", approved_by=emp_id)
        return 1
