# 多人海戰防衛戰 - Multiplayer Naval Strike

這是一款基於 **WebSockets (Socket.io)** 的多人回合制軍事海戰大逃殺網格遊戲。玩家在個人的 $10 \times 10$ 海域秘密部署 5 個海防設施，並與多名玩家同時展開回合制盲測轟炸，直到最後一位生存者出爐！

---

## 🚀 特色與亮點

1. **單一埠號部署 (Single Web Service)**:
   - 前端 Vite React 靜態資源由後端 Express 伺服器統一託管，Socket.io WebSocket 連線與 HTTP 服務共用同一個埠口 (`3000`)。
   - **在 Render.com 部署時，只需建立一個免費的 Web Service，無須任何 CORS 跨域設定，完美避免免費方案的多重喚醒延遲。**
2. **多目標轟炸與大逃殺模式**:
   - 支援 2 至 8 人對戰。在多人局中，每回合可指定 1 至 2 名不同對手同時發射飛彈，加快遊戲節奏。
3. **即時連帶暴露機制**:
   - 只要擊中敵方設施的**任何一部分**，該設施的所有座標都會直接在雷達上暴露出來並標註為擊中 (💥)，降低盲測難度並增加對戰張力。
4. **Web Audio API 音效合成器**:
   - 不加載任何外部 MP3/WAV 檔案，純瀏覽器即時合成導彈飛越、低音爆炸、落水、雷達聲納掃描及警報等高品質音效，載入速度極快。
5. **科技感 UI 設計**:
   - 磨砂玻璃 (Glassmorphism) 特效面板、雷達網格背景掃描線、對手狀態面板與即時戰報系統。

---

## 💻 本地開發與部署步驟

在開始之前，請確保您的系統已安裝 [Node.js](https://nodejs.org/) (建議 v18 以上)。

### 1. 安裝專案依賴
由於專案使用 React 19 與 Lucide-react，請使用 `--legacy-peer-deps` 參數來忽略 Peer 依賴衝突：
```bash
npm install --legacy-peer-deps
```
*(Windows PowerShell 若因執行原則限制無法執行 npm，請使用 `npm.cmd install --legacy-peer-deps`)*

### 2. 本地開發偵錯
若要啟動 Vite 的前端開發伺服器（已配置自動代理 Socket.io 連線至後端）：
```bash
# 啟動後端 Express 服務 (預設埠口 3000)
node server.js

# 在另一個終端機啟動前端 Vite 開發服務 (埠口 5173)
npm run dev
```
啟動後打開瀏覽器至 `http://localhost:5173`。

### 3. 本地編譯與正式啟動
若要在本地以生產環境模式運行：
```bash
# 1. 編譯前端 React，成果將輸出至 dist 目錄
npm run build

# 2. 啟動 Express 伺服器
npm run start
```
伺服器將在 `http://localhost:3000` 運行，開啟瀏覽器即可直接遊玩。

---

## ☁️ Render.com 部署指引

本專案經過特殊優化，在 Render.com 上的部署極其簡單：

1. **上傳程式碼**：將 `multiplayer-naval-strike` 專案推送至您的 GitHub / GitLab 儲存庫。
2. **建立 Web Service**：
   - 登入 [Render Dashboard](https://dashboard.render.com/)，點擊 **New +** 選擇 **Web Service**。
   - 連結您的專案 GitHub 儲存庫。
3. **設定服務屬性**：
   - **Name**：`multiplayer-naval-strike` (可自訂)
   - **Region**：選擇距離您的玩家最近的區域 (例如 `Singapore`)
   - **Branch**：`main` (您的預設分支)
   - **Runtime**：`Node`
   - **Build Command**：`npm install --legacy-peer-deps && npm run build`
   - **Start Command**：`node server.js`
   - **Instance Type**：`Free` (免費方案)
4. **完成部署**：
   - 點擊 **Create Web Service**。
   - 部署完成後，Render 會提供一個專屬的 HTTPS 網址（例如 `https://xxx.onrender.com`），點擊即可進行跨網遊玩。

---

## 🎮 遊戲規則簡介

1. **大廳階段**：
   - 輸入指揮官名稱後，可選擇建立房間或輸入 5 位代碼加入。
   - 當所有玩家準備就緒後，由房主啟動遊戲。
2. **佈署階段**：
   - 秘密擺放 5 種設施：防衛總部 (4格)、驅逐艦 (3格)、潛水艇 (2格)、直升機平台 (2格)、雷達站 (1格)。
   - 可在畫面上點擊旋轉按鈕，或使用鍵盤 **[ R ]** 鍵來切換擺放方向（水平/垂直）。
   - 點擊 **「確認佈署並送出鎖定」**。
3. **戰鬥階段**：
   - 系統採取隨機先手回合制。輪到自己時，可以在「敵軍戰術雷達」上點擊切換分頁查看不同的對手，並選擇座標進行鎖定。
   - 2 人對戰時，每回合可轟炸 1 次；3 人以上時，每回合最多可轟炸 2 次（可分散炸不同人，亦可集中炸同一人）。
   - 點擊 **「發射導彈轟炸」**。如果擊中設施，該設施會立刻在所有人的雷達上完整顯露，並自動標註為已被轟炸。
4. **淘汰與獲勝**：
   - 設施被完全擊中顯露即算摧毀，當某位玩家的 5 個設施全部被毀時，該玩家即被淘汰並自動切換為旁觀者。
   - 生存到最後的唯一一位指揮官獲得最終勝利！
