# Supabase RPC 衝突重試事件修復

正式資料庫持續在 `apply_app_operation` 的投資項目時間戳檢查拋出 `40001`。修復前 06:25–06:31 UTC 的六分鐘內，同類錯誤共 360 筆，集中在兩個 PostgREST backend（136293、3917122）。前端投資編輯只在使用者送出時寫入，儲存佇列失敗後也會停止，沒有無限自動重試。

Supabase 官方 KB 記載，自訂 `40001` 可能在 PostgREST 內觸發無限交易重試。因此保留資料版本檢查、鎖定與操作識別碼，只將 `apply_app_operation` 六處及 `apply_cash_adjustment` 一處衝突改為 `PT409`。

正式 migration `20261223063353_rpc_conflicts_return_http409.sql` 已套用。它從現有函式定義只替換錯誤碼，保留權限及其餘行為；可重複執行。套用後原先兩個 backend 已消失；後續針對這兩條連線的終止查詢沒有匹配到連線，未終止其他服務。

後端加入 PT409 → HTTP 409 對應，並保留舊代碼相容性。投資編輯遇到 409 會保留草稿、重新讀取資料並阻止再次儲存，提供明確確認後放棄草稿／重新讀取的操作。

驗證：51 項 Python 錯誤映射／帳務測試、37 項前端測試、正式建置及完整 PGlite 帳務回歸；新增個別／批次投資過期版本返回 PT409、不覆寫數值測試。正式庫確認自訂 40001 為 0、原循環 backend 為 0、兩函式仍僅 postgres/service_role 可執行。測試使用假資料；未改寫實際投資或交易金額。

Disk I/O 用量／警告是否回落仍須以後續 Supabase 指標判讀；修復重試迴圈不能直接證明所有 I/O 都來自此問題。

參考：https://supabase.com/kb/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b
