from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Query
from dependencies import require_auth
from repositories.operations import call_money_rpc

router = APIRouter(dependencies=[Depends(require_auth)])


@router.get('/history')
def history(account: Literal['__overall__', '台股', '美股', '爸媽美股'] = '__overall__',
            days: int = Query(default=90, ge=7, le=3660)) -> dict:
    today = datetime.now(timezone(timedelta(hours=8))).date()
    rows = call_money_rpc('dashboard_history', {
        'p_account': account, 'p_start': (today - timedelta(days=days - 1)).isoformat(),
    }) or []
    for row in rows:
        row['pnl'] = float(row['realized_pnl']) + float(row['unrealized_pnl'])
        invested = float(row['invested'])
        row['roi'] = row['pnl'] / invested if invested > 0 else None
    return {'account': account, 'points': rows, 'frequency': 'daily',
            'return_method': '累計投資損益 ÷ 當時淨投入；非時間加權或年化報酬率。'}
