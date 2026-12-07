from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from dependencies import require_auth
from routers import dashboard, jobs
from services.settlement import should_settle
from repositories import fifo_checkpoints


def test_history_is_compact_and_roi_is_not_asset_growth(monkeypatch):
    calls = []
    def query(name, params):
        calls.append((name, params))
        return [dict(date='2026-12-01', total_assets=50000, invested=10000, realized_pnl=300, unrealized_pnl=700),
                dict(date='2026-12-02', total_assets=90000, invested=0, realized_pnl=300, unrealized_pnl=700)]
    monkeypatch.setattr(dashboard, 'call_money_rpc', query)
    result = dashboard.history('台股', 30)
    assert result['points'][0]['roi'] == .1
    assert result['points'][1]['roi'] is None
    assert calls[0][0] == 'dashboard_history'
    assert calls[0][1]['p_account'] == '台股'


def test_history_requires_auth_and_validates_scope(monkeypatch):
    app = FastAPI(); app.include_router(dashboard.router, prefix='/api/dashboard')
    with TestClient(app) as client:
        response = client.get('/api/dashboard/history')
        assert response.status_code in (401, 503)
        app.dependency_overrides[require_auth] = lambda: {}
        monkeypatch.setattr(dashboard, 'call_money_rpc', lambda *args: [])
        assert client.get('/api/dashboard/history?account=unknown').status_code == 422
        assert client.get('/api/dashboard/history?days=999999').status_code == 422
        assert client.get('/api/dashboard/history').json()['points'] == []
        for days in (7,30,90,180,365,3660):
            assert client.get(f'/api/dashboard/history?account=__overall__&days={days}').status_code == 200
        assert client.get('/api/dashboard/history?days=0').status_code == 422


def test_checkpoint_boundary_advances_even_without_new_edits():
    now = datetime(2026, 12, 7, 12, tzinfo=timezone.utc)
    assert should_settle('2026-12-06T12:00:00Z', '2026-12-01T00:00:00Z', now,
                         last_checkpoint_date='2026-12-05', boundary_date='2026-12-06')
    assert not should_settle('2026-12-07T11:00:00Z', '2026-12-01T00:00:00Z', now,
                             last_checkpoint_date='2026-12-05', boundary_date='2026-12-06')


def test_latest_checkpoints_use_one_server_side_query(monkeypatch):
    calls = []
    def rpc(name, args):
        calls.append((name, args))
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=[dict(account='台股', ticker='2330', dividend_income=50)]))
    monkeypatch.setattr(fifo_checkpoints, 'get_supabase', lambda: SimpleNamespace(rpc=rpc))
    assert fifo_checkpoints.list_latest_checkpoints('台股', '2026-12-06')['2330']['dividend_income'] == 50
    assert len(calls) == 1
    assert calls[0][0] == 'latest_fifo_checkpoints'


def test_snapshot_checks_fifo_even_when_quotes_are_incomplete(monkeypatch):
    import asyncio
    calls = []
    monkeypatch.setattr(jobs, 'settle_fifo', lambda **kwargs: calls.append('settle') or {'ok': True})
    async def refresh(**kwargs):
        calls.append('refresh')
        return {'summary': {'valuation_complete': False}}
    monkeypatch.setattr(jobs, '_refresh_all', refresh)
    monkeypatch.setattr(jobs, 'record_job_run', lambda *args, **kwargs: None)
    assert asyncio.run(jobs.snapshot_all(_={}))['skipped']
    assert calls == ['settle', 'refresh']
