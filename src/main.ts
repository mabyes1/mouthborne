import './style.css';
import { GeminiDecisionClient } from './api/geminiDecision';
import { ArcadeSfx } from './audio/sfx';
import { VoiceDecisionLoop } from './audio/voiceLoop';
import { AutoDecisionLoop } from './game/autoLoop';
import { MouthborneEngine } from './game/engine';
import { ArenaRenderer } from './game/renderer';
import type {
  CombatAction,
  DecisionLogEntry,
  MicStatus,
  TelemetrySnapshot,
} from './types';
import { TelemetryPanelView } from './ui/telemetryPanel';

const STORAGE_KEY = 'mouthborne_gemini_api_key';

function loadInitialApiKey(): string {
  const envKey = (import.meta.env.VITE_GEMINI_API_KEY as string | undefined)?.trim();
  if (envKey) return envKey;
  const params = new URLSearchParams(window.location.search);
  const urlKey = params.get('apiKey')?.trim();
  if (urlKey) return urlKey;
  return localStorage.getItem(STORAGE_KEY)?.trim() ?? '';
}

const sfx = new ArcadeSfx();
const engine = new MouthborneEngine(sfx);
const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const renderer = new ArenaRenderer(canvas);
const telemetryView = new TelemetryPanelView();

const initialKey = loadInitialApiKey();
const decisionClient = new GeminiDecisionClient(initialKey);

// Real-time telemetry state (zero fake numbers)
let nextLogId = 1;
let micStatus: MicStatus = 'IDLE';
let micError: string | null = null;
let micLevel = 0;
let lastDecision: DecisionLogEntry | null = null;
let latestProbabilities: Record<string, number> | null = null;
let latestConfidence: number | null = null;
let latestSource: 'VOICE' | 'AUTO' | null = null;

let lastApiLatencyMs: number | null = null;
let apiLatencySum = 0;
let apiLatencyCount = 0;

let lastVoiceE2eMs: number | null = null;
let voiceE2eSum = 0;
let voiceE2eCount = 0;
let lastVoiceCaptureMs: number | null = null;

let voiceApiCalls = 0;
let autoApiCalls = 0;
let droppedStaleCount = 0;
let lastOutputTokens: number | null = null;
let apiError: string | null = null;
const logs: DecisionLogEntry[] = [];

// FPS measurement
let currentFps = 60;
let fpsFrames = 0;
let fpsLastSampleMs = performance.now();

const micDeviceSelect = document.getElementById(
  'mic-device-select'
) as HTMLSelectElement;
const btnTestMic = document.getElementById('btn-test-mic')!;

const autoLoop = new AutoDecisionLoop(decisionClient, engine, {
  onDecision: ({ result, stale }) => {
    autoApiCalls++;
    recordApiLatency(result.apiLatencyMs);
    lastOutputTokens = result.outputTokens;
    latestProbabilities = result.probabilities;
    latestConfidence = result.confidence;
    latestSource = 'AUTO';
    apiError = null;

    if (stale) {
      droppedStaleCount++;
      pushDecisionLog({
        source: 'AUTO',
        choice: result.choice,
        confidence: result.confidence,
        probabilities: result.probabilities,
        apiLatencyMs: result.apiLatencyMs,
        e2eLatencyMs: null,
        captureDurationMs: null,
        status: 'STALE_DROPPED',
      });
      return;
    }

    if (result.choice === 'IDLE') {
      pushDecisionLog({
        source: 'AUTO',
        choice: 'IDLE',
        confidence: result.confidence,
        probabilities: result.probabilities,
        apiLatencyMs: result.apiLatencyMs,
        e2eLatencyMs: null,
        captureDurationMs: null,
        status: 'IDLE',
      });
      return;
    }

    const executed = engine.executeAction(result.choice, 'AUTO');
    pushDecisionLog({
      source: 'AUTO',
      choice: result.choice,
      confidence: result.confidence,
      probabilities: result.probabilities,
      apiLatencyMs: result.apiLatencyMs,
      e2eLatencyMs: null,
      captureDurationMs: null,
      status: executed ? 'EXECUTED' : 'ON_COOLDOWN',
    });
  },
  onApiError: (msg) => {
    apiError = msg;
  },
});

const voiceLoop = new VoiceDecisionLoop(decisionClient, {
  onStatusChange: (status, err) => {
    micStatus = status;
    if (err !== undefined) micError = err;
    if (err) apiError = err;
  },
  onLevelChange: (rms) => {
    micLevel = rms;
  },
  onDevicesUpdated: (devices, activeDeviceId) => {
    micDeviceSelect.innerHTML = '';
    devices.forEach((dev, idx) => {
      const opt = document.createElement('option');
      opt.value = dev.deviceId;
      opt.textContent = `🎙 ${dev.label || `麥克風 #${idx + 1}`}`;
      if (dev.deviceId === activeDeviceId) {
        opt.selected = true;
      }
      micDeviceSelect.appendChild(opt);
    });
  },
  onDecision: ({ result, speechStartPerfMs, captureDurationMs }) => {
    voiceApiCalls++;
    recordApiLatency(result.apiLatencyMs);
    lastOutputTokens = result.outputTokens;
    latestProbabilities = result.probabilities;
    latestConfidence = result.confidence;
    latestSource = 'VOICE';
    lastVoiceCaptureMs = captureDurationMs;
    apiError = null;

    const choice = result.choice;

    if (choice === 'IDLE') {
      pushDecisionLog({
        source: 'VOICE',
        choice: 'IDLE',
        confidence: result.confidence,
        probabilities: result.probabilities,
        apiLatencyMs: result.apiLatencyMs,
        e2eLatencyMs: null,
        captureDurationMs,
        status: 'IDLE',
      });
      return;
    }

    if (choice === 'AUTO') {
      if (engine.phase === 'PLAYING') {
        engine.setMode('AUTO', true);
        autoLoop.start();
      }
      const e2eMs = performance.now() - speechStartPerfMs;
      recordVoiceE2e(e2eMs);
      pushDecisionLog({
        source: 'VOICE',
        choice: 'AUTO',
        confidence: result.confidence,
        probabilities: result.probabilities,
        apiLatencyMs: result.apiLatencyMs,
        e2eLatencyMs: e2eMs,
        captureDurationMs,
        status: 'MODE_SWITCH',
      });
      return;
    }

    if (engine.mode === 'AUTO') {
      autoLoop.stopAndAbort();
      engine.setMode('VOICE', true);
    }

    const combatChoice: CombatAction = choice;
    const executed = engine.executeAction(combatChoice, 'VOICE');
    const e2eMs = performance.now() - speechStartPerfMs;
    recordVoiceE2e(e2eMs);

    pushDecisionLog({
      source: 'VOICE',
      choice: combatChoice,
      confidence: result.confidence,
      probabilities: result.probabilities,
      apiLatencyMs: result.apiLatencyMs,
      e2eLatencyMs: e2eMs,
      captureDurationMs,
      status: executed ? 'EXECUTED' : 'ON_COOLDOWN',
    });
  },
  onApiError: (msg) => {
    apiError = msg;
  },
});

function recordApiLatency(ms: number): void {
  lastApiLatencyMs = ms;
  apiLatencySum += ms;
  apiLatencyCount++;
  const avg = apiLatencySum / apiLatencyCount;
  engine.updateMeasuredLatency(avg);
}

function recordVoiceE2e(ms: number): void {
  lastVoiceE2eMs = ms;
  voiceE2eSum += ms;
  voiceE2eCount++;
}

function pushDecisionLog(
  partial: Omit<DecisionLogEntry, 'id' | 'timestamp'>
): void {
  const entry: DecisionLogEntry = {
    ...partial,
    id: nextLogId++,
    timestamp: performance.now(),
  };
  lastDecision = entry;
  logs.unshift(entry);
  if (logs.length > 12) {
    logs.pop();
  }
}

function buildSnapshot(): TelemetrySnapshot {
  return {
    mode: engine.mode,
    phase: engine.phase,
    micStatus,
    micError,
    micLevel,
    vadThreshold: voiceLoop.getVadThreshold(),
    audioDiag: voiceLoop.getDiagnostics(),
    lastDecision,
    latestProbabilities,
    latestConfidence,
    latestSource,
    lastApiLatencyMs,
    avgApiLatencyMs:
      apiLatencyCount > 0 ? apiLatencySum / apiLatencyCount : null,
    lastVoiceE2eMs,
    avgVoiceE2eMs: voiceE2eCount > 0 ? voiceE2eSum / voiceE2eCount : null,
    lastVoiceCaptureMs,
    voiceApiCalls,
    autoApiCalls,
    totalApiCalls: voiceApiCalls + autoApiCalls,
    droppedStaleCount,
    lastOutputTokens,
    fps: currentFps,
    adaptiveWindupMs: engine.adaptiveWindupMs,
    apiError,
    logs,
  };
}

// UI Wiring
const startOverlay = document.getElementById('start-overlay')!;
const endOverlay = document.getElementById('end-overlay')!;
const apiKeyInput = document.getElementById('api-key-input') as HTMLInputElement;
const startErrorMsg = document.getElementById('start-error-msg')!;
const btnStartGame = document.getElementById('btn-start-game')!;
const btnClearKey = document.getElementById('btn-clear-key')!;
const btnRestart = document.getElementById('btn-restart')!;
const btnPlayAgain = document.getElementById('btn-play-again')!;
const btnApiKeyModal = document.getElementById('btn-apikey-modal')!;
const apiKeyStatusText = document.getElementById('apikey-status-text')!;
const btnSfxToggle = document.getElementById('btn-sfx-toggle')!;
const vadSlider = document.getElementById('vad-slider') as HTMLInputElement;

if (initialKey) {
  apiKeyInput.value = initialKey;
}
refreshKeyBadge();

function refreshKeyBadge(): void {
  apiKeyStatusText.textContent = decisionClient.hasApiKey()
    ? decisionClient.getMaskedKey()
    : '設定 API Key';
}

btnClearKey.addEventListener('click', () => {
  apiKeyInput.value = '';
  localStorage.removeItem(STORAGE_KEY);
  decisionClient.setApiKey('');
  refreshKeyBadge();
});

btnStartGame.addEventListener('click', async () => {
  startErrorMsg.classList.add('hidden');
  const enteredKey = apiKeyInput.value.trim();
  if (!enteredKey) {
    startErrorMsg.textContent = '請先輸入有效的 Gemini API Key（Google AI Studio）';
    startErrorMsg.classList.remove('hidden');
    apiKeyInput.focus();
    return;
  }

  decisionClient.setApiKey(enteredKey);
  localStorage.setItem(STORAGE_KEY, enteredKey);
  refreshKeyBadge();

  try {
    await voiceLoop.start(micDeviceSelect.value || undefined);
    startOverlay.classList.add('hidden');
    endOverlay.classList.add('hidden');
    autoLoop.stopAndAbort();
    engine.startBattle();
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : '無法開啟麥克風，請確認瀏覽器麥克風權限';
    startErrorMsg.textContent = `麥克風啟動失敗：${msg}`;
    startErrorMsg.classList.remove('hidden');
  }
});

micDeviceSelect.addEventListener('change', async () => {
  if (!voiceLoop.isRunning()) return;
  try {
    await voiceLoop.start(micDeviceSelect.value);
  } catch (err) {
    apiError = err instanceof Error ? err.message : '切換麥克風失敗';
  }
});

btnTestMic.addEventListener('click', () => {
  if (!voiceLoop.isRunning()) {
    apiError = '請先點擊開始戰鬥以授權麥克風';
    return;
  }
  voiceLoop.triggerManualTestCapture();
});

function restartMatch(): void {
  if (!decisionClient.hasApiKey() || !voiceLoop.isRunning()) {
    startOverlay.classList.remove('hidden');
    return;
  }
  autoLoop.stopAndAbort();
  endOverlay.classList.add('hidden');
  engine.startBattle();
}

btnRestart.addEventListener('click', restartMatch);
btnPlayAgain.addEventListener('click', restartMatch);

btnApiKeyModal.addEventListener('click', () => {
  autoLoop.stopAndAbort();
  startOverlay.classList.remove('hidden');
});

btnSfxToggle.addEventListener('click', () => {
  const muted = sfx.toggleMute();
  btnSfxToggle.textContent = muted ? '🔇 音效: 關' : '🔊 音效: 開';
});

vadSlider.addEventListener('input', () => {
  voiceLoop.setVadThreshold(parseFloat(vadSlider.value));
});

// Decoupled 60 FPS Game & Render Loop (never awaits API)
let prevFrameMs = performance.now();
let lastTelemetryDomMs = 0;

function gameFrame(nowMs: number): void {
  const rawDt = (nowMs - prevFrameMs) / 1000;
  prevFrameMs = nowMs;
  const dt = Math.min(0.05, Math.max(0, rawDt));

  const prevPhase = engine.phase;
  engine.update(dt);

  if (
    prevPhase === 'PLAYING' &&
    (engine.phase === 'VICTORY' || engine.phase === 'GAME_OVER')
  ) {
    autoLoop.stopAndAbort();
    endOverlay.classList.remove('hidden');
  }

  renderer.render(engine, nowMs);

  fpsFrames++;
  if (nowMs - fpsLastSampleMs >= 500) {
    currentFps = Math.round((fpsFrames * 1000) / (nowMs - fpsLastSampleMs));
    fpsFrames = 0;
    fpsLastSampleMs = nowMs;
  }

  telemetryView.renderMeterOnly(micLevel, voiceLoop.getVadThreshold());
  if (nowMs - lastTelemetryDomMs >= 65) {
    lastTelemetryDomMs = nowMs;
    telemetryView.render(buildSnapshot());
  }

  requestAnimationFrame(gameFrame);
}

requestAnimationFrame(gameFrame);
