# MOUTHBORNE 嘴砲戰神

> **真正的高手，動口不動手。**  
> 基於 **Gemini Decision (`gemini-decision-1`)** 判別式模型的純語音指揮 2D 即時橫向動作遊戲與 AI 自主接管技術展示。

---

## 1. 官方 Gemini Decision API 驗證結果

本專案使用官方最新 **`@google/genai` (`^3.11.1`)** SDK 的 **Decisions API**，不使用生成式 LLM 模擬，亦不經過傳統 STT 轉文字流程：

| 項目 | 官方規格與本專案設定 |
| :--- | :--- |
| **SDK 套件** | `@google/genai` (`v3.11.1`) — `new GoogleGenAI({ apiKey, apiVersion: 'v1beta' })` |
| **API 端點** | `ai.decisions.create(...)` → `POST https://generativelanguage.googleapis.com/v1beta/decisions` |
| **模型 ID** | `gemini-decision-1`（System-1 單次前向判別式模型，**0 Output Tokens**） |
| **音訊直接輸入** | 原生支援多模態 `input: [{ type: 'audio', data: base64Wav, mime_type: 'audio/wav', sample_rate: 16000, channels: 1 }]` |
| **候選分類與機率** | `type: 'choice'` 問題直接回傳最高機率選項 `choice`、閉集正規化候選機率 `probabilities` 及信心分數 `confidence` |

---

## 2. 快速啟動方式

### 環境需求
- Node.js `v18+`（建議 `v20+` / `v22+`）
- 具備麥克風的現代瀏覽器（Chrome / Edge / Safari）
- Google AI Studio API Key（支援 Gemini `v1beta/decisions`）

### 安裝與啟動

```bash
cd mouthborne
npm install

# （選用）設定環境變數自動載入 API Key，不提交至 Git
cp .env.example .env
# 編輯 .env 填入 VITE_GEMINI_API_KEY=你的金鑰

# 啟動開發伺服器
npm run dev
```

開啟瀏覽器前往 **`http://localhost:5173`**：
1. 若已在 `.env` 設定 `VITE_GEMINI_API_KEY`，開啟網頁會自動帶入；否則可直接在啟動畫面輸入 API Key（僅儲存於本機瀏覽器 `localStorage`）。
2. 點擊 **「🎙 授權麥克風並開始戰鬥 START」** 並允許麥克風權限即可直接開戰。

---

## 3. 語音指令與 SHIT MODE 自主接管

遊戲中角色會自動向右推進接近 Boss，玩家**完全不需要鍵盤或滑鼠操作角色**：

| 語音指令 | 候選 Action | 戰鬥行為 |
| :---: | :---: | :--- |
| **「打」** | `ATTACK` | 近距離電漿重劈（高傷害 `28 DMG`） |
| **「射」** | `SHOOT` | 遠距離電漿射擊（中低傷害 `12 DMG`，全距離有效） |
| **「閃」** | `DODGE` | 相位後撤閃避（賦予無敵幀 i-frames，可躲避 **巨刃重劈** 與 **毀滅雷射**） |
| **「跳」** | `JUMP` | 高空躍起（可躍過 Boss 的地面攻擊 **裂地震波**） |
| **「SHIT」** | `AUTO` | 啟動 **SHIT MODE** — 由 `gemini-decision-1` 即時讀取結構化戰況自主戰鬥 |
| *(環境音/靜音)* | `IDLE` | 內部無效音訊候選，不中斷當前動作亦不誤退自主模式 |

### SHIT MODE 運作機制
- 喊出 **「SHIT」** 時畫面切換為黃色警示風格，顯示：
  - `SHIT MODE ACTIVATED`
  - `HUMAN COMPETENCE NOT FOUND`
  - `AI IS TAKING OVER.`
- Auto Decision Loop 以每秒約 3～4 次頻率（依實測 API 延遲動態調節，單一時刻最多 1 個 in-flight 請求）將精簡 JSON 遊戲狀態送入 `gemini-decision-1`，由模型直接從 `ATTACK / SHOOT / DODGE / JUMP / IDLE` 選出最佳戰術動作。
- 自主戰鬥期間麥克風持續監聽；玩家隨時喊出任一普通動作指令（**打 / 射 / 閃 / 跳**），立即透過 `AbortController` 中斷進行中的自主決策、切回 `VOICE` 模式並執行該語音動作。

---

## 4. 三迴圈分離架構

- **Game Loop (`src/game/engine.ts`, `src/game/renderer.ts`)**：`requestAnimationFrame` 60 FPS 獨立運行物理、碰撞、預警動畫與渲染，絕不等待任何網路回應；並根據實測平均 API 延遲動態微調 Boss 攻擊前搖（`1050ms～1550ms`）。
- **Voice Decision Loop (`src/audio/voiceLoop.ts`, `src/audio/wavEncoder.ts`)**：Web Audio `AudioWorklet` 即時收音 + 180ms 預錄環形緩衝（避免單音節字首被截斷）+ VAD 音量閾值端點偵測 + 16kHz Mono PCM WAV 編碼直入 `gemini-decision-1`。
- **Auto Decision Loop (`src/game/autoLoop.ts`)**：單飛請求鎖（Max 1 in-flight）、過期決策自動丟棄（`>850ms` 或狀態切換即標記 `STALE_DROPPED`）、零動作佇列堆積。
