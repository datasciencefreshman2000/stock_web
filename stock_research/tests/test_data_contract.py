from pathlib import Path
import sys
import json
import time
import pandas as pd
import pytest
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from research.core import data


def test_adjusted_open_and_close_use_same_basis():
    source=pd.DataFrame({'open':[100.], 'high':[110.], 'low':[90.], 'close':[100.], 'adj_close':[50.]})
    result=data.adjust_ohlc(source)
    assert result.iloc[0]['open']==50
    assert result.iloc[0]['close']==50
    assert result.iloc[0]['high']==55


def test_subset_cache_is_not_reused_as_full_universe(tmp_path,monkeypatch):
    cache=tmp_path/'prices.parquet'; meta=tmp_path/'prices.meta.json'
    cache.write_text('placeholder')
    monkeypatch.setattr(data,'CACHE',cache);monkeypatch.setattr(data,'CACHE_META',meta)
    meta.write_text(json.dumps({'saved_at':time.time(),'scope':'subset','symbols':['TW:2330'],'price_basis':'adjusted_ohlc_v1'}))
    assert data.load_from_cache() is None
    assert data.load_from_cache(['TW:9999']) is None


@pytest.mark.parametrize("adjusted", [None, float("inf"), float("-inf"), 0, -1])
def test_invalid_adjusted_price_cannot_enter_backtest(adjusted):
    with pytest.raises(ValueError): data.adjust_ohlc(pd.DataFrame({'open':[10],'close':[10],'adj_close':[adjusted]}))


def test_raw_backfill_cannot_reuse_legacy_adjusted_cache_metadata(tmp_path, monkeypatch):
    monkeypatch.setattr(data, "DATA_DIR", tmp_path)
    monkeypatch.setattr(data, "CACHE", tmp_path / "price_history_adjusted.parquet")
    monkeypatch.setattr(data, "CACHE_META", tmp_path / "price_history_adjusted.meta.json")
    raw = pd.DataFrame({"symbol": ["TW:2330"], "date": ["2026-12-01"],
                        "open": [100.], "high": [110.], "low": [90.],
                        "close": [100.], "adj_close": [50.], "volume": [1000.]})
    raw_path = tmp_path / "price_history.parquet"
    raw.to_parquet(raw_path, index=False)
    (tmp_path / "price_history.meta.json").write_text(json.dumps({
        "saved_at": time.time(), "scope": "all", "symbols": ["TW:2330"],
        "price_basis": "adjusted_ohlc_v1",
    }))
    assert data.load_from_cache() is None
    monkeypatch.setattr(data, "load_from_supabase", lambda symbols=None: data._normalize(data.adjust_ohlc(raw)))
    first, _ = data.load_prices(allow_synthetic=False)
    assert first.iloc[0]["open"] == 50
    assert first.iloc[0]["close"] == 50
    assert pd.read_parquet(raw_path).iloc[0]["close"] == 100
    # A later raw backfill must leave the adjusted research cache untouched.
    raw.assign(close=200.).to_parquet(raw_path, index=False)
    cached = data.load_from_cache()
    assert cached.iloc[0]["open"] == 50
    assert cached.iloc[0]["close"] == 50
