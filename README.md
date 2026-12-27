# 說說芽 🌱 復述練習網站

讀一段文章，蓋住原文、用自己的話錄音說一次，AI 從五個面向評分並給建議。

## 功能
- 貼上文字，或上傳 Word（.docx）/ PDF / txt
- 瀏覽器錄音（最長 3 分鐘），沒有麥克風可改打字
- 評分報告：抓重點、講完整、有順序、說清楚、自己的話
- 打卡日曆、平均分與最佳分、能力畫像（3 次後解鎖）、最近分數

## 執行方式
需要 Python 3.10 以上。

```bash
python -m venv .venv
source .venv/bin/activate          # Windows：.venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env               # Windows：copy .env.example .env
# 打開 .env，填入 GEMINI_API_KEY（https://aistudio.google.com/apikey）
python app.py
```

用瀏覽器開啟 http://127.0.0.1:5000 。沒有填金鑰時會進入**示範模式**，分數是固定範例。

## 部署到 Render
1. 在 https://render.com 用 GitHub 登入，New → Web Service，選這個 repository。
2. Language：Python 3；Build Command：`pip install -r requirements.txt`
3. Start Command：`gunicorn "app:create_app()" --timeout 120`
4. Instance Type：Free
5. Environment Variables：`GEMINI_API_KEY`、`TRUST_PROXY=1`、`TZ=Asia/Taipei`；想擋陌生人就加 `APP_PASSWORD`

免費方案閒置 15 分鐘會休眠，喚醒約需 1 分鐘；主機重啟或重新部署後，練習紀錄會消失。

## 架構

```
瀏覽器（HTML / CSS / JS）
   │  錄音 → 轉成 WAV
   ▼
Flask（app.py）──► extract.py  讀取 Word / PDF
   ├──► ai.py  ──► Gemini API  回傳 JSON 格式的評分
   └──► db.py  ──► SQLite（records.db）
```

| 檔案 | 內容 |
|---|---|
| `app.py` | 網站路由與輸入檢查 |
| `ai.py` | 評分提示詞、JSON 結構、備用模型、示範模式 |
| `extract.py` | 從檔案取出文字 |
| `db.py` | 練習紀錄 |
| `templates/`、`static/` | 介面 |

## 測試
```bash
python -m unittest discover tests
```

## 注意事項
- 不要把 `.env` 上傳到 GitHub（已列在 `.gitignore`）。
- 免費方案送出的內容可能被 Google 用來改善服務，請不要放機密資料。
- 沒有會員系統：紀錄依瀏覽器 cookie 區分。公開部署時請設定 `APP_PASSWORD`。
- 每天 AI 評分次數有上限（每個瀏覽器 30 次、全站 150 次，可用 `MAX_PER_VISITOR`、`MAX_TOTAL` 調整），用完要等隔天或重新啟動。
- GitHub Pages 只能放靜態網頁，無法執行本專案的 Python。
