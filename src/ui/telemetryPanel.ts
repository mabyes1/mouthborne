import type { TelemetrySnapshot, VoiceCandidate } from '../types';

const ALL_CANDIDATES: { id: VoiceCandidate; label: string }[] = [
  { id: 'ATTACK', label: 'ATTACK 打' },
  { id: 'SHOOT', label: 'SHOOT  射' },
  { id: 'DODGE', label: 'DODGE  閃' },
  { id: 'JUMP', label: 'JUMP   跳' },
  { id: 'AUTO', label: 'AUTO SHIT' },
  { id: 'IDLE', label: 'IDLE 待機' },
];

const ACTION_DISPLAY: Record<string, string> = {
  ATTACK: 'ATTACK · 打',
  SHOOT: 'SHOOT · 射',
  DODGE: 'DODGE · 閃',
  JUMP: 'JUMP · 跳',
  AUTO: 'AUTO · SHIT',
  IDLE: 'IDLE · 無指令',
};

const STATUS_DISPLAY: Record<string, string> = {
  EXECUTED: '✓ 已執行動作',
  IDLE: '· 環境音/待機',
  ON_COOLDOWN: '⏳ 技能冷卻中',
  STALE_DROPPED: '✕ 過期決策已丟棄',
  MODE_SWITCH: '⚡ 切換自主模式',
};

export class TelemetryPanelView {
  private elFps = document.getElementById('fps-badge')!;
  private elMode = document.getElementById('tel-mode')!;
  private elMicStatus = document.getElementById('tel-mic-status')!;
  private elAudioDiag = document.getElementById('tel-audio-diag')!;
  private elVadVal = document.getElementById('tel-vad-val')!;
  private elMicFill = document.getElementById('tel-mic-fill')!;
  private elVadMarker = document.getElementById('tel-vad-marker')!;
  private elDecisionMeta = document.getElementById('tel-decision-meta')!;
  private elLastAction = document.getElementById('tel-last-action')!;
  private elConfidence = document.getElementById('tel-confidence')!;
  private elExecStatus = document.getElementById('tel-exec-status')!;
  private elProbSource = document.getElementById('tel-prob-source')!;
  private elProbBars = document.getElementById('prob-bars')!;
  private elApiLat = document.getElementById('tel-api-lat')!;
  private elApiAvg = document.getElementById('tel-api-avg')!;
  private elE2eLat = document.getElementById('tel-e2e-lat')!;
  private elE2eSub = document.getElementById('tel-e2e-sub')!;
  private elCallTotal = document.getElementById('tel-call-total')!;
  private elCallSub = document.getElementById('tel-call-sub')!;
  private elTokens = document.getElementById('tel-tokens')!;
  private elWindup = document.getElementById('tel-windup')!;
  private elApiError = document.getElementById('tel-api-error')!;
  private elStaleCount = document.getElementById('tel-stale-count')!;
  private elLogList = document.getElementById('tel-log-list')!;

  private rowEls = new Map<
    VoiceCandidate,
    { row: HTMLDivElement; fill: HTMLDivElement; pct: HTMLSpanElement }
  >();
  private lastLogTopId = -1;

  constructor() {
    this.initProbabilityRows();
  }

  private initProbabilityRows(): void {
    this.elProbBars.innerHTML = '';
    for (const item of ALL_CANDIDATES) {
      const row = document.createElement('div');
      row.className = 'prob-row';

      const name = document.createElement('span');
      name.className = 'prob-name';
      name.textContent = item.label;

      const barBg = document.createElement('div');
      barBg.className = 'prob-bar-bg';
      const fill = document.createElement('div');
      fill.className = 'prob-bar-fill';
      barBg.appendChild(fill);

      const pct = document.createElement('span');
      pct.className = 'prob-pct';
      pct.textContent = '—';

      row.append(name, barBg, pct);
      this.elProbBars.appendChild(row);
      this.rowEls.set(item.id, { row, fill, pct });
    }
  }

  public renderMeterOnly(micLevel: number, vadThreshold: number): void {
    // Map [0 .. 0.10] RMS into [0 .. 100%] so normal speech visibly lights up the bar
    const meterScale = 0.1;
    const fillPct = Math.min(100, (micLevel / meterScale) * 100);
    const markerPct = Math.min(100, (vadThreshold / meterScale) * 100);
    this.elMicFill.style.width = `${fillPct.toFixed(1)}%`;
    this.elVadMarker.style.left = `${markerPct.toFixed(1)}%`;
    this.elVadVal.textContent = `RMS ${micLevel.toFixed(3)} / THR ${vadThreshold.toFixed(3)}`;
  }

  public render(snap: TelemetrySnapshot): void {
    this.elFps.textContent = `${snap.fps} FPS`;
    document.body.classList.toggle('shit-mode', snap.mode === 'AUTO');

    // Mode badge
    if (snap.mode === 'AUTO') {
      this.elMode.className = 'mode-pill auto';
      this.elMode.textContent = 'AUTO (SHIT MODE)';
    } else {
      this.elMode.className = 'mode-pill voice';
      this.elMode.textContent = 'VOICE';
    }

    // Mic status & frame diagnostics
    this.updateMicBadge(snap);
    this.renderMeterOnly(snap.micLevel, snap.vadThreshold);

    if (snap.audioDiag.engineType === 'NONE') {
      this.elAudioDiag.textContent = '等待啟動音訊串流...';
    } else {
      this.elAudioDiag.textContent = `已讀 ${snap.audioDiag.framesRead} 幀 · 送出 ${snap.audioDiag.clipsDispatched} 段 · 峰值 ${snap.audioDiag.peakLevel.toFixed(3)}`;
    }

    // Last selected decision
    if (snap.lastDecision) {
      const d = snap.lastDecision;
      this.elDecisionMeta.textContent = `#${d.id} [${d.source}]`;
      this.elLastAction.textContent = ACTION_DISPLAY[d.choice] ?? d.choice;
      this.elConfidence.textContent = `Conf: ${(d.confidence * 100).toFixed(1)}%`;
      this.elExecStatus.textContent = STATUS_DISPLAY[d.status] ?? d.status;
    } else {
      this.elDecisionMeta.textContent = '尚無呼叫';
      this.elLastAction.textContent = '—';
      this.elConfidence.textContent = 'Conf: —';
      this.elExecStatus.textContent = '等待語音輸入';
    }

    // Candidate probability distribution (100% genuine API values)
    if (snap.latestProbabilities) {
      this.elProbSource.textContent =
        snap.latestSource === 'AUTO' ? '來源: AUTO 決策' : '來源: VOICE 音訊分類';
      const winner = snap.lastDecision?.choice ?? '';
      for (const item of ALL_CANDIDATES) {
        const refs = this.rowEls.get(item.id)!;
        const p = snap.latestProbabilities[item.id];
        if (typeof p === 'number') {
          const pct = Math.max(0, Math.min(100, p * 100));
          refs.fill.style.width = `${pct.toFixed(1)}%`;
          refs.pct.textContent = `${pct.toFixed(1)}%`;
          refs.row.classList.toggle('winner', item.id === winner);
        } else {
          refs.fill.style.width = '0%';
          refs.pct.textContent = 'N/A';
          refs.row.classList.remove('winner');
        }
      }
    }

    // API Decision Latency
    this.elApiLat.textContent =
      snap.lastApiLatencyMs !== null
        ? `${Math.round(snap.lastApiLatencyMs)} ms`
        : '— ms';
    this.elApiAvg.textContent =
      snap.avgApiLatencyMs !== null
        ? `平均: ${Math.round(snap.avgApiLatencyMs)} ms`
        : '平均: — ms';

    // End-to-End Voice -> Character Execution Latency
    this.elE2eLat.textContent =
      snap.lastVoiceE2eMs !== null
        ? `${Math.round(snap.lastVoiceE2eMs)} ms`
        : '— ms';
    if (snap.avgVoiceE2eMs !== null && snap.lastVoiceCaptureMs !== null) {
      this.elE2eSub.textContent = `平均 ${Math.round(snap.avgVoiceE2eMs)}ms (收音 ${snap.lastVoiceCaptureMs}ms)`;
    } else {
      this.elE2eSub.textContent = '語音起算至角色執行';
    }

    // Call counters & 0 output tokens proof
    this.elCallTotal.textContent = `${snap.totalApiCalls}`;
    this.elCallSub.textContent = `Voice: ${snap.voiceApiCalls} · Auto: ${snap.autoApiCalls}`;
    this.elTokens.textContent =
      snap.lastOutputTokens !== null
        ? `${snap.lastOutputTokens} out tok`
        : '0 out tok';
    this.elWindup.textContent = `Boss 前搖: ${snap.adaptiveWindupMs} ms`;
    this.elStaleCount.textContent = `過期丟棄: ${snap.droppedStaleCount}`;

    // Error banner
    if (snap.apiError) {
      this.elApiError.textContent = `⚠ API 訊息: ${snap.apiError}`;
      this.elApiError.classList.remove('hidden');
    } else {
      this.elApiError.classList.add('hidden');
    }

    // Decision log list
    const topId = snap.logs[0]?.id ?? 0;
    if (topId !== this.lastLogTopId) {
      this.lastLogTopId = topId;
      this.renderLogs(snap);
    }
  }

  private updateMicBadge(snap: TelemetrySnapshot): void {
    switch (snap.micStatus) {
      case 'IDLE':
        this.elMicStatus.className = 'mic-pill idle';
        this.elMicStatus.textContent = '未啟動';
        break;
      case 'REQUESTING':
        this.elMicStatus.className = 'mic-pill classifying';
        this.elMicStatus.textContent = '請求權限中...';
        break;
      case 'LISTENING':
        this.elMicStatus.className = 'mic-pill listening';
        this.elMicStatus.textContent = '● 收音監聽中';
        break;
      case 'SPEECH_DETECTED':
        this.elMicStatus.className = 'mic-pill speech';
        this.elMicStatus.textContent = '◉ 偵測語音中';
        break;
      case 'CLASSIFYING':
        this.elMicStatus.className = 'mic-pill classifying';
        this.elMicStatus.textContent = '⚡ 模型分類中';
        break;
      case 'ERROR':
        this.elMicStatus.className = 'mic-pill error';
        this.elMicStatus.textContent = '✕ 麥克風錯誤';
        break;
    }
  }

  private renderLogs(snap: TelemetrySnapshot): void {
    if (snap.logs.length === 0) return;
    this.elLogList.innerHTML = '';
    for (const entry of snap.logs) {
      const li = document.createElement('li');
      li.className = `log-item ${entry.source === 'AUTO' ? 'auto-src' : 'voice-src'}${
        entry.status === 'STALE_DROPPED' ? ' stale' : ''
      }`;
      const left = document.createElement('span');
      left.textContent = `#${entry.id} [${entry.source}] ${entry.choice} (${(
        entry.confidence * 100
      ).toFixed(0)}%)`;

      const right = document.createElement('span');
      if (entry.e2eLatencyMs !== null) {
        right.textContent = `API ${Math.round(entry.apiLatencyMs)}ms | E2E ${Math.round(entry.e2eLatencyMs)}ms`;
      } else {
        right.textContent = `API ${Math.round(entry.apiLatencyMs)}ms`;
      }

      li.append(left, right);
      this.elLogList.appendChild(li);
    }
  }
}
