"""Custom debts and signed cash adjustments validate before any database write."""

from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

import dependencies
from dependencies import require_auth
from models import CashAdjustment, CashCreate
from repositories import operations
from routers import manual


CASH_ID = "00000000-0000-4000-8000-000000000001"
OPERATION_ID = "00000000-0000-4000-8000-000000000002"
UPDATED_AT = "2026-12-07T08:30:00+08:00"
ADJUSTMENT_PATH = f"/api/manual/cash/{CASH_ID}/adjustments"


def adjustment_payload(**changes):
    return {
        "operation_id": OPERATION_ID,
        "delta": -150.25,
        "reason": "新增欠小明的晚餐錢",
        "expected_updated_at": UPDATED_AT,
        **changes,
    }


def make_app(authenticated=True):
    app = FastAPI()
    app.include_router(manual.router, prefix="/api/manual")
    if authenticated:
        app.dependency_overrides[require_auth] = lambda: {"sub": "owner"}
    return app


@pytest.fixture
def client():
    with TestClient(make_app()) as value:
        yield value


@pytest.mark.parametrize("path,payload", [
    (ADJUSTMENT_PATH, adjustment_payload()),
    ("/api/manual/cash", dict(name="欠小明", category="負債", amount=-100)),
])
def test_cash_writes_require_login(monkeypatch, path, payload):
    monkeypatch.setattr(dependencies, "get_settings", lambda: SimpleNamespace(auth_disabled=False, auth_ready=True))
    with TestClient(make_app(authenticated=False)) as client:
        response = client.post(path, json=payload)
    assert response.status_code == 401


def test_adjustment_path_requires_uuid(client, monkeypatch):
    monkeypatch.setattr(manual, "adjust_cash", lambda *args: pytest.fail("Invalid ID must never reach the repository"))
    response = client.post("/api/manual/cash/not-an-id/adjustments", json=adjustment_payload())
    assert response.status_code == 422


@pytest.mark.parametrize("changes", [
    {"delta": 0}, {"delta": 0.001}, {"delta": -1.001},
    {"delta": "NaN"}, {"delta": "Infinity"}, {"delta": "-Infinity"},
    {"delta": 1e308}, {"delta": -1e308},
    {"reason": ""}, {"reason": "   "}, {"reason": "a" * 201},
    {"expected_updated_at": "2026-12-07T08:30:00"},
    {"expected_updated_at": "not-a-date"},
    {"operation_id": "not-a-uuid"},
])
def test_invalid_adjustments_never_write(client, monkeypatch, changes):
    monkeypatch.setattr(manual, "adjust_cash", lambda *args: pytest.fail("Invalid adjustment must never be written"))
    response = client.post(ADJUSTMENT_PATH, json=adjustment_payload(**changes))
    assert response.status_code == 422


@pytest.mark.parametrize("delta", [-100.5, 0.01, 250])
def test_signed_adjustment_passes_validated_payload_to_repository(client, monkeypatch, delta):
    captured = []

    def adjust(cash_id, payload):
        captured.append((cash_id, payload))
        return {"id": cash_id, "amount": delta}

    monkeypatch.setattr(manual, "adjust_cash", adjust)
    response = client.post(ADJUSTMENT_PATH, json=adjustment_payload(delta=delta, reason="  借款調整  "))
    assert response.status_code == 200
    assert response.json() == {"success": True, "cash": {"id": CASH_ID, "amount": delta}}
    assert captured == [(CASH_ID, adjustment_payload(delta=delta, reason="借款調整"))]


def test_adjustment_allows_omitted_balance_version():
    value = CashAdjustment(delta=-1, reason="補登欠款")
    assert value.expected_updated_at is None
    assert value.operation_id is not None


@pytest.mark.parametrize("category,amount", [("負債", -100), ("應收款", 100), ("自訂資產", -100), ("自訂資產", 100), ("負債", 0), ("應收款", 0)])
def test_custom_item_accepts_expected_sign(category, amount):
    value = CashCreate(name="  小明借款  ", category=category, amount=amount)
    assert value.name == "小明借款"
    assert value.amount == amount


@pytest.mark.parametrize("changes", [
    {"category": "負債", "amount": 1},
    {"category": "應收款", "amount": -1},
    {"amount": 1.001}, {"amount": -1.001},
    {"amount": float("nan")}, {"amount": float("inf")},
    {"amount": 1e308}, {"amount": -1e308},
    {"name": "a" * 81}, {"name": " "}, {"currency": "JPY"},
])
def test_invalid_custom_item_returns_validation_error(changes):
    with pytest.raises(ValidationError):
        CashCreate(**{"name": "自由項目", "category": "自訂資產", "amount": 10, **changes})


def test_custom_item_allows_eighty_character_name():
    assert CashCreate(name="借" * 80, category="負債", amount=-0.01).name == "借" * 80


def test_custom_item_creation_uses_existing_atomic_write(client, monkeypatch):
    captured = []

    def write(action, payload):
        captured.append((action, payload))
        return {"id": CASH_ID, **payload}

    monkeypatch.setattr(manual, "atomic_write", write)
    response = client.post("/api/manual/cash", json={
        "name": "欠小明", "category": "負債", "amount": -100,
        "operation_id": OPERATION_ID,
    })
    assert response.status_code == 200
    assert captured[0][0] == "cash.create"
    assert captured[0][1]["amount"] == -100
    assert captured[0][1]["operation_id"] == OPERATION_ID
    assert response.json()["cash"]["name"] == "欠小明"


class FakeDatabaseError(Exception):
    def __init__(self, code):
        super().__init__("database error")
        self.code = code
        self.message = "金額錯誤"


def fake_database(monkeypatch, *, error=None):
    captured = []

    def execute():
        if error is not None:
            raise error
        return SimpleNamespace(data={"id": CASH_ID, "amount": -150.25})

    def rpc(name, params):
        captured.append((name, params))
        return SimpleNamespace(execute=execute)

    monkeypatch.setattr(operations, "get_supabase", lambda: SimpleNamespace(rpc=rpc))
    return captured


def test_adjustment_rpc_keeps_signed_amount_and_operation_id(monkeypatch):
    captured = fake_database(monkeypatch)
    payload = CashAdjustment(**adjustment_payload()).model_dump(mode="json")
    original = dict(payload)
    result = operations.adjust_cash(CASH_ID, payload)
    assert result == {"id": CASH_ID, "amount": -150.25}
    assert payload == original
    assert captured == [("apply_cash_adjustment", {
        "p_record_id": CASH_ID,
        "p_operation_id": OPERATION_ID,
        "p_payload": {key: value for key, value in payload.items() if key != "operation_id"},
    })]


@pytest.mark.parametrize("code,status", [
    ("P0002", 404), ("PT409", 409), ("40001", 409), ("23505", 409),
    ("22023", 400), ("23514", 400),
    ("PGRST202", 503), ("42P01", 503), ("42703", 503),
])
def test_adjustment_maps_database_errors_to_http(monkeypatch, code, status):
    fake_database(monkeypatch, error=FakeDatabaseError(code))
    with pytest.raises(HTTPException) as error:
        operations.adjust_cash(CASH_ID, adjustment_payload())
    assert error.value.status_code == status


def test_unknown_rpc_error_is_preserved(monkeypatch):
    original = RuntimeError("database unavailable")
    fake_database(monkeypatch, error=original)
    with pytest.raises(RuntimeError) as error:
        operations.adjust_cash(CASH_ID, adjustment_payload())
    assert error.value is original
