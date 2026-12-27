# 節慶主題管理
總管理員登入後台，左側「節慶主題」。兩站分別設定，或一次套用。
預設為 2026-12-24 00:00 至 2026-12-26 23:59 台灣時間的聖誕設定；已過期會自動顯示原始品牌。
使用既有 DATABASE_URL；自動建立獨立 scarab_seasonal_theme 表，不更動原有表。
先部署 ScarabHeart2，再部署 GatePulse。天眼中央來源預設 https://scarabheart2.onrender.com，可用 SCARAB_THEME_ORIGIN 調整。
兩端每 30 秒刷新，暫時斷線最多保留上次成功結果 90 秒（下次輪詢清除），排程到期本機額外清除。公告為中性佳節提醒，每天關閉後不再顯示。動態效果尊重 reduced-motion。
測試：node --test test-seasonal-theme.cjs。正式部署需驗證真實 PostgreSQL、總管理員登入、手機與桌面。
