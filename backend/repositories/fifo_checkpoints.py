"""FIFO checkpoint：增量結算的儲存層。

每筆 checkpoint 代表「截至 as_of_date 收盤為止」的 FIFO 狀態。
之後只需要套用 date > as_of_date 的交易，不必每次重跑全部歷史。
"""

from database import fetch_all, get_supabase

# 保留策略：月底 checkpoint 永久保留，其餘只留最新幾筆
KEEP_RECENT = 2


def list_latest_checkpoints(account: str, on_or_before: str) -> dict[str, dict]:
    return list_latest_checkpoints_for_accounts([account], on_or_before).get(account, {})


def list_latest_checkpoints_for_accounts(accounts: list[str], on_or_before: str) -> dict[str, dict[str, dict]]:
    latest = {account: {} for account in accounts}
    if not accounts:
        return latest
    rows = get_supabase().rpc("latest_fifo_checkpoints", {
        "p_accounts": accounts, "p_before": on_or_before,
    }).execute().data or []
    for row in rows:
        if row.get("account") in latest and row.get("ticker"):
            latest[row["account"]][row["ticker"]] = row
    return latest


def upsert_checkpoints(rows: list[dict], revision: int) -> list[dict]:
    if not rows:
        return []
    from repositories.summary_cache import CacheRevisionChanged
    if not get_supabase().rpc("write_fifo_checkpoints", {"p_revision": revision, "p_rows": rows}).execute().data:
        raise CacheRevisionChanged("交易在結算期間已更新，稍後重新結算。")
    return rows


def invalidate_from(account: str, ticker: str, from_date: str) -> None:
    """作廢受影響的 checkpoint。

    當某筆交易被新增／修改／刪除時，所有涵蓋該日期的 checkpoint 都不再正確，
    必須刪掉，讓下次計算自動退回更早的 checkpoint（或從頭算）。
    """
    (
        get_supabase()
        .table("fifo_checkpoints")
        .delete()
        .eq("account", account)
        .eq("ticker", ticker)
        .gte("as_of_date", from_date)
        .execute()
    )


def clear_checkpoints(account: str | None = None) -> None:
    query = get_supabase().table("fifo_checkpoints").delete()
    if account:
        query = query.eq("account", account)
    else:
        query = query.neq("account", "__never__")
    query.execute()


def prune_checkpoints(account: str, ticker: str) -> None:
    """控制 checkpoint 數量：月底的保留，其餘只留最新 KEEP_RECENT 筆。"""
    response = (
        get_supabase()
        .table("fifo_checkpoints")
        .select("as_of_date")
        .eq("account", account)
        .eq("ticker", ticker)
        .order("as_of_date", desc=True)
        .execute()
    )
    dates = [row["as_of_date"] for row in (response.data or [])]
    if len(dates) <= KEEP_RECENT:
        return

    from datetime import date as Date

    def is_month_end(value: str) -> bool:
        parsed = Date.fromisoformat(value)
        next_day = parsed.toordinal() + 1
        return Date.fromordinal(next_day).month != parsed.month

    droppable = [d for d in dates[KEEP_RECENT:] if not is_month_end(d)]
    if not droppable:
        return

    (
        get_supabase()
        .table("fifo_checkpoints")
        .delete()
        .eq("account", account)
        .eq("ticker", ticker)
        .in_("as_of_date", droppable)
        .execute()
    )
