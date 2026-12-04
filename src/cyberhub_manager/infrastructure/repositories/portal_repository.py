"""Customer self-service persistence: credentials, snapshots, analytics, and read receipts."""

from datetime import timezone

from cyberhub_manager.domain.policies import CustomerSession
from cyberhub_manager.infrastructure.pii_crypto import (
    blind_index_phone,
    decrypt_pii,
    encrypt_pii,
    extract_phone_last4,
)
from cyberhub_manager.infrastructure.repositories.mysql_cursor import execute, rows, utc


def _rows(conn, sql, params=()):
    result = rows(conn, sql, params)
    for item in result:
        for key, value in item.items():
            if hasattr(value, "tzinfo") and value.tzinfo is None:
                item[key] = value.replace(tzinfo=timezone.utc)
    return result


def _db_time(value):
    return value.astimezone(timezone.utc).replace(tzinfo=None)


class PortalRepository:
    """Owner-scoped customer portal queries and self-service mutations."""

    def customer_credentials(self, conn, *, username=None, account_id=None, lock=False):
        column, value = (
            ("a.username", username) if username is not None else ("a.id", account_id)
        )
        result = rows(
            conn,
            "SELECT c.id AS customer_id,a.id AS account_id,c.full_name,a.username,"
            "a.password_hash,a.auth_version "
            "FROM accounts a JOIN customers c ON c.id=a.customer_id WHERE "
            + column
            + "=%s AND a.status='ACTIVE' AND a.web_login_enabled=TRUE AND c.status='ACTIVE'"
            + (" FOR UPDATE" if lock else ""),
            (value,),
        )
        if not result:
            return None
        record = result[0]
        return (
            CustomerSession(
                record["customer_id"],
                record["account_id"],
                record["full_name"],
                record["username"],
                record["auth_version"],
            ),
            record["password_hash"],
        )

    def customer_snapshot(self, conn, principal):
        account_id, customer_id = principal.account_id, principal.customer_id
        wallet = dict(
            rows(
                conn,
                "SELECT a.code AS account_code,a.balance,a.bonus_balance,(a.balance - a.bonus_balance) AS cash_balance,c.phone "
                "FROM accounts a JOIN customers c ON c.id=a.customer_id WHERE a.id=%s",
                (account_id,),
            )[0]
        )
        wallet["phone"] = decrypt_pii(wallet.get("phone")) or ""
        history = rows(
            conn,
            "SELECT t.code,t.type,t.amount,t.method,t.created_at,s.name AS store_name "
            "FROM account_transactions t LEFT JOIN stores s ON s.id=t.store_id "
            "WHERE t.account_id=%s ORDER BY t.created_at DESC,t.id DESC LIMIT 100",
            (account_id,),
        )
        sessions = rows(
            conn,
            "SELECT u.code,m.code AS machine_code,s.name AS store_name,u.started_at,u.ended_at,"
            "u.hourly_rate,u.status,u.cost FROM usage_sessions u "
            "JOIN machines m ON m.id=u.machine_id JOIN stores s ON s.id=m.store_id "
            "WHERE u.customer_id=%s ORDER BY u.id DESC LIMIT 100",
            (customer_id,),
        )
        invoices = rows(
            conn,
            "SELECT i.id,i.code,i.usage_cost,i.settlement_amount,i.bonus_used,i.status,"
            "i.created_at,s.name AS store_name FROM invoices i "
            "JOIN stores s ON s.id=i.store_id WHERE i.customer_id=%s "
            "ORDER BY i.id DESC LIMIT 100",
            (customer_id,),
        )
        for group in (history, sessions, invoices):
            for row in group:
                for key, value in row.items():
                    if hasattr(value, "tzinfo") and value.tzinfo is None:
                        row[key] = utc(value)
        return {
            "profile": principal,
            "wallet": wallet,
            "transactions": history,
            "sessions": sessions,
            "invoices": invoices,
        }

    def portal_room_counts(self, conn, store_id):
        result = _rows(
            conn,
            "SELECT COALESCE(r.room_type,'STANDARD') AS room_type,COUNT(*) AS total,"
            "SUM(CASE WHEN m.status='AVAILABLE' AND NOT EXISTS(SELECT 1 FROM usage_sessions u "
            "WHERE u.machine_id=m.id AND u.status='ACTIVE') THEN 1 ELSE 0 END) AS available,"
            "MIN(m.hourly_rate) AS min_hourly_rate,MAX(m.hourly_rate) AS max_hourly_rate "
            "FROM machines m LEFT JOIN machine_room_types r ON r.machine_id=m.id "
            "WHERE m.store_id=%s AND m.is_active=1 GROUP BY COALESCE(r.room_type,'STANDARD')",
            (store_id,),
        )
        values = {r["room_type"]: r for r in result}
        return [
            dict(
                room_type=kind,
                total=int(values.get(kind, {}).get("total", 0)),
                available=int(values.get(kind, {}).get("available", 0)),
                min_hourly_rate=(
                    int(values[kind]["min_hourly_rate"]) if kind in values else None
                ),
                max_hourly_rate=(
                    int(values[kind]["max_hourly_rate"]) if kind in values else None
                ),
            )
            for kind in ("STANDARD", "VIP", "COUPLE", "SUPER_VIP")
        ]

    def portal_usage_sessions(self, conn, principal, start, end):
        return _rows(
            conn,
            "SELECT u.machine_id,m.store_id,s.name AS store_name,u.started_at,u.ended_at,u.status "
            "FROM usage_sessions u JOIN machines m ON m.id=u.machine_id JOIN stores s ON s.id=m.store_id "
            "WHERE u.customer_id=%s AND u.status IN ('ACTIVE','COMPLETED') "
            "AND u.started_at < %s AND (u.ended_at IS NULL OR u.ended_at>%s) ORDER BY u.started_at,u.id",
            (principal.customer_id, _db_time(end), _db_time(start)),
        )

    def portal_profile(self, conn, principal):
        row = dict(
            _rows(
                conn,
                "SELECT c.code AS customer_code,c.full_name,c.phone,c.created_at AS member_since,"
                "a.code AS account_code,a.username,a.status AS account_status "
                "FROM customers c JOIN accounts a ON a.customer_id=c.id WHERE a.id=%s AND c.id=%s",
                (principal.account_id, principal.customer_id),
            )[0]
        )
        row["phone"] = decrypt_pii(row.get("phone")) or ""
        return row

    def portal_phone_taken(self, conn, principal, phone):
        cleaned = str(phone or "").strip()
        phone_hash = blind_index_phone(cleaned)
        return bool(
            _rows(
                conn,
                "SELECT id FROM customers WHERE (phone_hash=%s OR (phone_hash IS NULL AND phone=%s)) AND id<>%s LIMIT 1",
                (phone_hash, cleaned, principal.customer_id),
            )
        )

    def portal_update_profile(self, conn, principal, name, phone):
        execute(
            conn,
            "UPDATE customers SET full_name=%s,phone=%s,phone_hash=%s,phone_last4=%s WHERE id=%s",
            (
                name,
                encrypt_pii(phone),
                blind_index_phone(phone),
                extract_phone_last4(phone),
                principal.customer_id,
            ),
        )

    def portal_change_password(self, conn, principal, password_hash):
        execute(
            conn,
            "UPDATE accounts SET password_hash=%s,auth_version=auth_version+1 WHERE id=%s",
            (password_hash, principal.account_id),
        )

    def portal_totals(self, conn, principal, start, end, now):
        start, end, now = map(_db_time, (start, end, now))
        paid = _rows(
            conn,
            "SELECT COALESCE(SUM(usage_cost),0) AS spent, COUNT(*) AS paid_invoices, "
            "COALESCE(SUM(bonus_used),0) AS bonus_spent FROM invoices "
            "WHERE customer_id=%s AND status='PAID' AND created_at >= %s AND created_at < %s",
            (principal.customer_id, start, end),
        )[0]
        credits = _rows(
            conn,
            "SELECT COALESCE(SUM(CASE WHEN type='TOP_UP' THEN amount ELSE 0 END),0) AS topped_up, "
            "COALESCE(SUM(CASE WHEN type='PROMOTION' THEN amount ELSE 0 END),0) AS bonus_received "
            "FROM account_transactions WHERE account_id=%s AND created_at >= %s AND created_at < %s",
            (principal.account_id, start, end),
        )[0]
        usage = _rows(
            conn,
            "SELECT COALESCE(SUM(GREATEST(0,TIMESTAMPDIFF(SECOND,GREATEST(started_at,%s),"
            "LEAST(COALESCE(ended_at,%s),%s,%s)))),0) AS usage_seconds FROM usage_sessions "
            "WHERE customer_id=%s AND status IN ('ACTIVE','COMPLETED') "
            "AND started_at < %s AND (ended_at IS NULL OR ended_at > %s)",
            (start, now, now, end, principal.customer_id, end, start),
        )[0]
        daily_paid = _rows(
            conn,
            "SELECT DATE(DATE_ADD(created_at,INTERVAL 7 HOUR)) AS day, SUM(usage_cost) AS spent "
            "FROM invoices WHERE customer_id=%s AND status='PAID' "
            "AND created_at >= %s AND created_at < %s GROUP BY day ORDER BY day",
            (principal.customer_id, start, end),
        )
        daily_topups = _rows(
            conn,
            "SELECT DATE(DATE_ADD(created_at,INTERVAL 7 HOUR)) AS day, SUM(amount) AS topped_up "
            "FROM account_transactions WHERE account_id=%s AND type='TOP_UP' "
            "AND created_at >= %s AND created_at < %s GROUP BY day ORDER BY day",
            (principal.account_id, start, end),
        )
        return {**paid, **credits, **usage}, daily_paid, daily_topups

    def portal_active_sessions(self, conn, principal):
        return _rows(
            conn,
            "SELECT u.id,u.code,m.code AS machine_code,s.name AS store_name,u.started_at,u.hourly_rate "
            "FROM usage_sessions u JOIN machines m ON m.id=u.machine_id JOIN stores s ON s.id=m.store_id "
            "WHERE u.customer_id=%s AND u.status='ACTIVE' ORDER BY u.id DESC",
            (principal.customer_id,),
        )

    def portal_history(
        self, conn, principal, kind, status, start, end, page, page_size
    ):
        if kind == "transactions":
            source = "account_transactions h LEFT JOIN stores s ON s.id=h.store_id"
            owner, owner_id, time = "h.account_id", principal.account_id, "h.created_at"
            fields = (
                "h.id,h.code,h.type,h.amount,h.method,h.created_at,s.name AS store_name"
            )
            status_column = "h.type"
        elif kind == "invoices":
            source = "invoices h JOIN stores s ON s.id=h.store_id"
            owner, owner_id, time = (
                "h.customer_id",
                principal.customer_id,
                "h.created_at",
            )
            fields = "h.id,h.code,h.usage_cost,h.bonus_used,h.settlement_amount,h.status,h.created_at,s.name AS store_name"
            status_column = "h.status"
        else:
            source = "usage_sessions h JOIN machines m ON m.id=h.machine_id JOIN stores s ON s.id=m.store_id"
            owner, owner_id, time = (
                "h.customer_id",
                principal.customer_id,
                "h.started_at",
            )
            fields = "h.id,h.code,m.code AS machine_code,s.name AS store_name,h.started_at,h.ended_at,h.hourly_rate,h.status,h.cost"
            status_column = "h.status"
        where, params = f"{owner}=%s", [owner_id]
        if start:
            where += f" AND {time} >= %s"
            params.append(_db_time(start))
        if end:
            where += f" AND {time} < %s"
            params.append(_db_time(end))
        if status != "all":
            where += f" AND {status_column}=%s"
            params.append(status)
        total = _rows(
            conn, f"SELECT COUNT(*) AS total FROM {source} WHERE {where}", tuple(params)
        )[0]["total"]
        items = _rows(
            conn,
            f"SELECT {fields} FROM {source} WHERE {where} ORDER BY {time} DESC,h.id DESC LIMIT %s OFFSET %s",
            (*params, page_size, (page - 1) * page_size),
        )
        return dict(items=items, total=total, page=page, page_size=page_size)

    def portal_events(self, conn, principal, since, now):
        # Each source is bounded before merging; the service returns the newest 50.
        params = (principal.account_id, _db_time(since), _db_time(now))
        transactions = _rows(
            conn,
            "SELECT id,code,type AS kind,amount,created_at FROM account_transactions "
            "WHERE account_id=%s AND type IN ('TOP_UP','PROMOTION') "
            "AND created_at >= %s AND created_at <= %s ORDER BY created_at DESC,id DESC LIMIT 50",
            params,
        )
        invoices = _rows(
            conn,
            "SELECT id,code,status AS kind,usage_cost AS amount,created_at FROM invoices "
            "WHERE customer_id=%s AND created_at >= %s AND created_at <= %s "
            "ORDER BY created_at DESC,id DESC LIMIT 50",
            (principal.customer_id, *params[1:]),
        )
        menu_orders = _rows(
            conn,
            "SELECT id,notification_key,kind,code,amount,created_at "
            "FROM customer_notification_events WHERE account_id=%s "
            "AND created_at >= %s AND created_at <= %s "
            "ORDER BY created_at DESC,id DESC LIMIT 50",
            params,
        )
        return transactions, invoices, menu_orders

    def portal_read_keys(self, conn, principal, keys):
        if not keys:
            return set()
        return {
            r["notification_key"]
            for r in _rows(
                conn,
                "SELECT notification_key FROM customer_notification_reads WHERE account_id=%s "
                "AND notification_key IN (" + ",".join(["%s"] * len(keys)) + ")",
                (principal.account_id, *keys),
            )
        }

    def portal_mark_read(self, conn, principal, keys):
        for key in keys:
            execute(
                conn,
                "INSERT IGNORE INTO customer_notification_reads(account_id,notification_key) VALUES(%s,%s)",
                (principal.account_id, key),
            )
