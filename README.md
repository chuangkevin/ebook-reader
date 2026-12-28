# ebook-reader

跨裝置同步的電子書閱讀平台。多人共用一台伺服器，各自選擇使用者後即可繼續閱讀，像 Netflix 的使用者切換體驗。

![readflix intro](docs/media/ebook-reader-intro.gif)

**介紹影片（有聲，35 秒）／Intro video with sound (35 s):** [MP4](docs/media/ebook-reader-intro.mp4)　／直式 9:16 版 Vertical 9:16: [MP4](docs/media/ebook-reader-intro-vertical.mp4)

- 全家共用的電子書閱讀器：點自己的名字就進書庫，每個人的閱讀進度分開保存。
  A reader shared by the whole family: tap your name to open your library, and
  each reader keeps their own progress.
- 功能：直排由右往左翻頁、直排／橫排與暖紙色／深色即時切換、手機與 Surface Duo 都能讀。
  Features: right-to-left vertical reading, instant switching between vertical and
  horizontal layout and between warm-paper and dark themes, and phone and Surface Duo support.
- 影片是本機實際執行的畫面；書是公版古文，讀者名稱是虛構的。
  The video shows the app running locally; the books are public-domain classical texts
  and the reader names are fictional.

## 技術棧

- **前端**：React 19 + MUI 7 + Vite + TypeScript
  - EPUB rendering：foliate-js + fflate（解壓縮）
  - PDF rendering：react-pdf（pdfjs-dist）
  - 簡繁轉換：opencc-js
  - E2E：Playwright
- **後端**：Express + TypeScript + SQLite（better-sqlite3）
- **部署**：Docker Compose（dev / prod）

## 部署

### 開發

```bash
# 前端 (port 5173)
cd frontend && npm run dev

# 後端 (port 3000)
cd backend && npm run dev
```

### Production（Docker Compose）

```bash
docker compose -f docker-compose.prod.yml up -d
```

### Android App

`android/` 是一個很薄的外殼，全螢幕開 <https://readflix.sisihome.org/>。畫面都在 `frontend/`，改網站不用重裝 App。

- 安裝：用 Android 手機的瀏覽器開網站，書庫最下面有「下載 Android App」。
- 更新：App 打開或回到前景時讀 `/android/latest.json`，有新版就在畫面下方顯示「更新」；按下去才下載，核對 sha256 後交給系統安裝。看書時不顯示。
- 發布新版（只有改到 `android/` 才需要）：
  1. `android/app/build.gradle` 的 `versionCode`、`versionName` 加上去。
  2. 跑 `android/release.sh`，會更新 `frontend/public/android/` 的 APK 和 `latest.json`。
  3. commit 並推上 `main`，網站部署完就生效。
- 簽章在 `~/.config/readflix/`，不在 repo 裡。不可弄丟：換了簽章，已經裝的人要先移除再裝。
- 本機測試：編 debug 版，`adb reverse tcp:4173 tcp:4173` 後用
  `adb shell am start -n org.sisihome.readflix/.MainActivity --es base http://localhost:4173/` 開電腦上的網站。

## URL

- Repo：<https://github.com/chuangkevin/ebook-reader>

---

## 核心需求

### 使用者管理
- 首頁列出所有使用者，點選後進入書庫（不需密碼）
- 每位使用者各自擁有閱讀進度、書籤、閱讀設定
- 支援新增 / 刪除使用者

### 書庫
- 上傳電子書（EPUB、PDF、TXT）
- 書庫列表顯示書封、書名、作者、閱讀進度百分比
- 繼續閱讀：自動跳回上次離開的位置

### 閱讀器核心行為

#### 翻頁
- 點擊螢幕右側 → 下一頁；左側 → 上一頁
- 滑動手勢（行動裝置）
- 鍵盤：方向鍵、PageUp/PageDown、Space
- 硬體按鈕：Boox 實體鍵、音量鍵（Android/Boox）
- 翻到章節最後一頁再往前 → 自動跳下一章；第一頁往後 → 跳上一章

#### 進度儲存與恢復
- 每次翻頁自動儲存目前位置
- 下次開書從同一位置繼續（精確到頁內捲動位置）
- 底部常駐顯示進度條與百分比

#### 目錄（TOC）
- 顯示章節列表，點選直接跳章

### 排版模式

#### 橫排（horizontal）
- 標準左→右閱讀，由上至下
- 每次翻頁移動一個螢幕寬度（分頁式，非捲動）
- 頁面兩側留適當邊距

#### 直排（vertical-rl）
- 傳統中文直排：右→左閱讀，由上至下
- 每次翻頁移動一個螢幕高度（分頁式，非捲動）
- 頁面兩側留適當邊距

### 閱讀設定（可即時套用，不需重新開書）
- 顯示頁數：單頁／雙頁；Surface Duo 單頁使用左螢幕，雙頁左右各一頁；窄畫面自動使用單頁
- 排版切換：橫排 ↔ 直排
- 字體大小調整
- 行距調整
- 主題：亮色 / 護眼（暖黃）/ 暗色
- 簡體轉繁體
- 翻頁區域配置：預設 / 左手模式(分為上下半部，可上下頁) / 右手模式(分為上下半部，可上下頁)
- 可以交換上下頁按鈕對調
- 每個裝置、每個使用者的設定獨立儲存

### 文字選取
- 閱讀模式下禁用文字選取，防止誤觸

---

## 目標裝置

| 優先級 | 裝置 / 瀏覽器 |
|--------|--------------|
| 最高   | iPhone（iOS Safari）|
| 高     | Android（Chrome）|
| 高     | Boox Go Color 7（Android WebView）|
| 高     | Surface Duo（Android Chrome，雙螢幕閱讀）|
| 中     | 桌面瀏覽器（Chrome、Firefox、Safari）|

---

## 非功能需求

- 自架伺服器部署（Docker Compose）
- 書籍檔案與進度儲存於本地，不依賴第三方服務
- 多人同時使用同一伺服器，進度互相獨立
- 無網路時書庫仍可瀏覽（已快取章節）

---

## 已知難點（給重建參考）

- **直排 + iOS WebKit**：WebKit 的 CSS columns 在 `vertical-rl` 模式下佈局時序不穩定，需特別處理
- **進度精確度**：EPUB 的位置標記在不同排版模式下需要對應到正確的捲動位置
- **模式切換**：橫排 ↔ 直排切換時，需正確清除前一模式的樣式殘留，再套用新模式
- **章節邊界翻頁**：跨章節時需區分「章節內最後一頁」與「已到達章節末尾」兩種狀態

---

## 參考影片

`reference/` 目錄下有實機操作錄影，可用於確認預期行為。

## 測試
- 需要進行前後端的單元測試
- 需要使用playwright進行開發人員可視的整合測試，模擬實際使用情境

## 1.1.0：網址與裝置外觀

- `/`、`/readers`：選擇讀者；`/readers/new`：新增讀者。
- `/library`：全部書庫；`?view=reading`、`?view=saved`、`?collection=分類名稱`：書架篩選。
- `/settings`：個人設定；`/upload`：選取上傳檔案。檔案不存入 URL，刷新後需重新選取。
- `/reader/:bookId`：EPUB／PDF／TXT；`?panel=settings|contents|bookmarks`：閱讀面板。
- 舊 `/library`、`/reader/:bookId` 網址保持相容。未選讀者時先選擇，再回到原網址。選擇讀者沿用共用書庫模式，不是身份驗證。
- 全站深色／淺色／跟隨系統只存於目前瀏覽器；讀者 API 的主題不覆蓋本機選擇。閱讀位置與排版設定仍透過 API 保存。
- 本機 QA 與證據：`frontend/tests/qa/README.md`、`openspec/changes/routes-device-theme/verification.md`。
