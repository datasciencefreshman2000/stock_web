"""Regressions found during the December backend audit (no live database)."""

import asyncio
import base64
import json

import pytest
from fastapi import HTTPException

from repositories import trades as trade_repository
from routers import jobs
from services import prices
from services import calculator
from services.auth import verify_password
from services.fifo import calc_fifo
from services.lots import build_buy_lot_details
from services.settlement import _state_to_checkpoint, analyze_account


@pytest.mark.parametrize("payload", [
    None, [], "cursor", 1,
    {"date": "2026-01-01", "created_at": None, "id": "wrong"},
    {"date": "2026-01-01", "created_at": 5, "id": "wrong"},
    {"date": "2026-01-01", "created_at": "2026-01-01", "id": []},
])
def test_invalid_cursor_shape_returns_400(payload):
    cursor = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode()
    with pytest.raises(HTTPException) as error:
        trade_repository.list_trade_page("台股", cursor=cursor)
    assert error.value.status_code == 400


@pytest.mark.parametrize("cursor", ["!!!", "你好", "e30=garbage"])
def test_invalid_base64_cursor_returns_400(cursor):
    with pytest.raises(HTTPException) as error:
        trade_repository.list_trade_page("台股", cursor=cursor)
    assert error.value.status_code == 400


@pytest.mark.parametrize("iterations", ["0", "-1", str(2 ** 64)])
def test_invalid_hash_iteration_count_fails_closed(iterations):
    encoded = f"pbkdf2_sha256${iterations}$aa${'ab' * 32}"
    assert verify_password("password", encoded) is False


def test_checkpoint_preserves_cash_dividends_and_accepts_legacy_rows():
    trades = [
        dict(ticker="AAA", date="2026-01-01", buy_qty=10, price=100, fee=0),
        dict(ticker="AAA", date="2026-04-01", sell_qty=2, price=120, fee=1),
    ]
    actions = {"AAA": [
        dict(action_type="cash_dividend", ex_date="2026-02-01", amount=2),
        dict(action_type="cash_dividend", ex_date="2026-05-01", amount=3),
    ]}
    full = analyze_account("美股", trades, actions_by_symbol=actions)["AAA"]
    prior = analyze_account("美股", trades, actions_by_symbol=actions, up_to="2026-03-31")["AAA"]
    checkpoint = _state_to_checkpoint("美股", "AAA", "2026-03-31", prior["_state"])
    for row in (checkpoint, {**checkpoint, 'dividend_income': None}, {key: value for key, value in checkpoint.items() if key != "dividend_income"}):
        resumed = analyze_account("美股", trades, checkpoints={"AAA": row}, actions_by_symbol=actions)["AAA"]
        assert resumed["dividend_income"] == full["dividend_income"] == 44
        assert resumed["total_cost"] == pytest.approx(full["total_cost"])
        assert resumed["realized_pnl"] == pytest.approx(full["realized_pnl"])


def test_large_fifo_sale_preserves_lot_detail_totals():
    trades = [
        dict(id=str(index), date="2026-01-01", buy_qty=1, price=10 + index % 10, fee=0)
        for index in range(5000)
    ]
    trades.append(dict(id="sale", date="2026-02-01", sell_qty=4500, price=20, fee=5))
    result = calc_fifo(trades, "美股", "AAA")
    details = build_buy_lot_details(trades, "美股", "AAA")
    assert result["current_qty"] == sum(row["remaining_qty"] for row in details) == 500
    assert sum(row["realized_pnl_net"] for row in details) == pytest.approx(result["realized_pnl"])
    assert sum(row["remaining_qty"] * row["price"] for row in details) == pytest.approx(result["total_cost"])


def test_full_recompute_still_applies_corporate_actions(monkeypatch):
    trades = [dict(ticker="AAA", date="2026-01-01", buy_qty=10, price=100, fee=0)]
    actions = {"AAA": [dict(action_type="split", ex_date="2026-02-01", ratio=2)]}
    monkeypatch.setattr(calculator, "load_reference_data", lambda account, tickers: (actions, set()))

    def forbidden_checkpoint(*args):
        raise AssertionError("Full recomputation must not read checkpoints")

    monkeypatch.setattr(calculator, "list_latest_checkpoints", forbidden_checkpoint)
    result = calculator.analyze_account_trades("美股", trades, use_checkpoints=False)["AAA"]
    assert result["current_qty"] == 20
    assert result["avg_price"] == 50


def test_expired_failed_quote_renews_backoff(monkeypatch):
    store = {"TW:9999": {"symbol": "TW:9999", "price": None, "fetched_at": "2000-01-01T00:00:00+00:00"}}
    attempts = []
    monkeypatch.setattr(prices, "list_price_cache", lambda symbols: {symbol: store[symbol] for symbol in symbols if symbol in store})

    def remember(rows):
        store.update({row["symbol"]: row for row in rows})
        return rows

    def provider(ticker, key):
        attempts.append(ticker)
        return None

    monkeypatch.setattr(prices, "upsert_price_cache_rows", remember)
    monkeypatch.setattr(prices, "_fugle_price_sync", provider)
    for _ in range(3):
        asyncio.run(prices.fetch_prices_batch(["9999"], "台股", "", fugle_key="key", fetch_missing=True))
    assert attempts == ["9999"]


def test_failed_quote_is_attempted_once_per_shared_request(monkeypatch):
    monkeypatch.setattr(prices, "list_price_cache", lambda symbols: {})
    monkeypatch.setattr(prices, "upsert_price_cache_rows", lambda rows: rows)
    attempts = []

    async def provider(tickers, key):
        attempts.extend(tickers)
        return {ticker: None for ticker in tickers}

    monkeypatch.setattr(prices, "_finnhub_prices", provider)
    context = prices.PriceContext()

    async def fetch_accounts():
        for account in ("美股", "爸媽美股"):
            result = await prices.fetch_prices_batch(["MISSING"], account, "key", refresh=True, context=context)
            assert result == {"MISSING": None}

    asyncio.run(fetch_accounts())
    assert attempts == ["MISSING"]


def test_snapshot_skips_incomplete_external_account(monkeypatch):
    summary = {
        "valuation_complete": True,
        "accounts": {
            "台股": {"valuation_complete": True},
            "美股": {"valuation_complete": True},
            "爸媽美股": {"valuation_complete": False, "missing_prices": ["MISSING"]},
        },
        "missing_prices": [],
    }

    async def refresh(refresh_prices):
        return {"summary": summary}

    def forbidden_snapshot(*args):
        raise AssertionError("A missing external quote must not be recorded as a zero asset value")

    monkeypatch.setattr(jobs, "_refresh_all", refresh)
    monkeypatch.setattr(jobs, "upsert_snapshots", forbidden_snapshot)
    monkeypatch.setattr(jobs, "record_job_run", lambda *args, **kwargs: None)
    result = asyncio.run(jobs.snapshot_all(_={}))
    assert result["skipped"] is True
    assert result["missing_prices"] == [{"account": "爸媽美股", "ticker": "MISSING"}]
