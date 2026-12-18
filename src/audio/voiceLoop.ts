import type { GeminiDecisionClient } from '../api/geminiDecision';
import type {
  AudioDiagnosticInfo,
  DecisionResult,
  MicStatus,
  VoiceCandidate,
} from '../types';
import { encodeFloat32ToWavBase64 } from './wavEncoder';

export interface VoiceDecisionEvent {
  result: DecisionResult<VoiceCandidate>;
  speechStartPerfMs: number;
  captureDurationMs: number;
}

export interface VoiceLoopCallbacks {
  onStatusChange: (status: MicStatus, error?: string | null) => void;
  onLevelChange: (rms: number) => void;
  onDevicesUpdated: (
    devices: MediaDeviceInfo[],
    activeDeviceId: string
  ) => void;
  onDecision: (event: VoiceDecisionEvent) => void;
  onApiError: (message: string) => void;
}

interface PendingUtterance {
  base64Wav: string;
  sampleRate: number;
  speechStartPerfMs: number;
  captureDurationMs: number;
}

/**
 * Crucial Web Audio rule:
 * AudioWorkletProcessor MUST pass/touch outputs AND be connected through a 0-gain node
 * to `audioCtx.destination`, otherwise Chrome/Safari pull-graph skips pulling `process()`!
 */
const WORKLET_CODE = `
class MouthbornePcmProcessor extends AudioWorkletProcessor {
  process(inputs, outputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const chan = input[0];
      this.port.postMessage(chan.slice(0));
      const out = outputs[0];
      if (out && out[0]) {
        out[0].set(chan);
      }
    }
    return true;
  }
}
registerProcessor('mouthborne-pcm-processor', MouthbornePcmProcessor);
`;

const PRE_ROLL_MS = 200;
const ONSET_HOLD_MS = 14;
const MIN_SPEECH_MS = 40;
const SILENCE_HANGOVER_MS = 150;
const MAX_UTTERANCE_MS = 800;
const POST_DISPATCH_COOLDOWN_MS = 200;

export class VoiceDecisionLoop {
  private client: GeminiDecisionClient;
  private callbacks: VoiceLoopCallbacks;

  private stream: MediaStream | null = null;
  private hiddenSinkAudio: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private fallbackNode: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;
  private watchdogTimer: number | null = null;

  private selectedDeviceId = '';
  private activeDeviceLabel = '尚未連接麥克風';
  private engineType: 'NONE' | 'WORKLET' | 'SCRIPT_PROCESSOR' = 'NONE';
  private framesRead = 0;
  private clipsDispatched = 0;
  private recentPeak = 0;
  private peakDecayTime = 0;

  private status: MicStatus = 'IDLE';
  // Tuned default threshold (0.014) so normal indoor speaking volume triggers reliably on macOS mics
  private vadThreshold = 0.014;
  private smoothedRms = 0;

  // Ring buffer for pre-roll samples
  private preRollChunks: Float32Array[] = [];
  private preRollSamples = 0;

  // Active utterance capture state
  private isSpeaking = false;
  private forceCaptureMsRemaining = 0;
  private onsetAccumMs = 0;
  private onsetCandidateTime = 0;
  private speechStartPerfMs = 0;
  private activeSpeechMs = 0;
  private voicedFrameMs = 0;
  private trailingSilenceMs = 0;
  private activeChunks: Float32Array[] = [];
  private maxPeakInClip = 0;

  // Anti-duplicate trigger state ("避免重複觸發同一段語音")
  private waitForEnergyDrop = false;
  private cooldownUntilMs = 0;

  // Concurrency control (max 1 in-flight + max 1 latest pending clip)
  private inFlight = false;
  private pendingUtterance: PendingUtterance | null = null;

  constructor(client: GeminiDecisionClient, callbacks: VoiceLoopCallbacks) {
    this.client = client;
    this.callbacks = callbacks;
  }

  public getVadThreshold(): number {
    return this.vadThreshold;
  }

  public setVadThreshold(val: number): void {
    this.vadThreshold = Math.max(0.004, Math.min(0.12, val));
  }

  public getStatus(): MicStatus {
    return this.status;
  }

  public getDiagnostics(): AudioDiagnosticInfo {
    return {
      deviceLabel: this.activeDeviceLabel,
      framesRead: this.framesRead,
      clipsDispatched: this.clipsDispatched,
      peakLevel: this.recentPeak,
      engineType: this.engineType,
    };
  }

  public isRunning(): boolean {
    return Boolean(this.stream && this.audioCtx);
  }

  public async start(preferredDeviceId?: string): Promise<void> {
    if (preferredDeviceId !== undefined) {
      this.selectedDeviceId = preferredDeviceId;
    }

    // If switching devices or restarting, tear down previous graph cleanly
    this.cleanupAudioNodes();
    this.updateStatus('REQUESTING', null);

    try {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      };
      if (this.selectedDeviceId) {
        audioConstraints.deviceId = { exact: this.selectedDeviceId };
      }

      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false,
      });

      const track = this.stream.getAudioTracks()[0];
      if (track) {
        this.activeDeviceLabel = track.label || '預設麥克風';
        const settings = track.getSettings();
        if (settings.deviceId) {
          this.selectedDeviceId = settings.deviceId;
        }
      }

      // Refresh available audio input devices now that permission is granted
      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = allDevices.filter((d) => d.kind === 'audioinput');
      this.callbacks.onDevicesUpdated(audioInputs, this.selectedDeviceId);

      // Workaround for Chromium macOS MediaStreamAudioSourceNode silence quirk (#933677):
      // Keep a muted HTMLAudioElement attached to the stream so WebRTC audio pump stays active.
      this.hiddenSinkAudio = new Audio();
      this.hiddenSinkAudio.muted = true;
      this.hiddenSinkAudio.srcObject = this.stream;
      void this.hiddenSinkAudio.play().catch(() => {
        // Safe to ignore autoplay rejection on muted sink
      });

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.audioCtx = new AudioCtx();
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }

      this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);
      this.silentGainNode = this.audioCtx.createGain();
      this.silentGainNode.gain.value = 0; // Mute monitor output so speakers don't feedback!
      this.silentGainNode.connect(this.audioCtx.destination);

      let workletLoaded = false;
      if (this.audioCtx.audioWorklet) {
        try {
          const blob = new Blob([WORKLET_CODE], {
            type: 'application/javascript',
          });
          const url = URL.createObjectURL(blob);
          await this.audioCtx.audioWorklet.addModule(url);
          URL.revokeObjectURL(url);

          this.workletNode = new AudioWorkletNode(
            this.audioCtx,
            'mouthborne-pcm-processor',
            {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              outputChannelCount: [1],
            }
          );
          this.workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
            this.processPcmFrame(ev.data);
          };

          // Connect all the way to destination via 0-gain node so WebAudio pulls frames!
          this.sourceNode.connect(this.workletNode);
          this.workletNode.connect(this.silentGainNode);
          this.engineType = 'WORKLET';
          workletLoaded = true;
        } catch {
          workletLoaded = false;
        }
      }

      if (!workletLoaded) {
        this.attachScriptProcessorFallback();
      } else {
        // Watchdog: if AudioWorklet hasn't delivered any PCM frame within 350ms,
        // automatically switch to ScriptProcessorNode so audio capture never stalls.
        const initialFrames = this.framesRead;
        this.watchdogTimer = window.setTimeout(() => {
          if (this.isRunning() && this.framesRead === initialFrames) {
            this.workletNode?.disconnect();
            this.workletNode = null;
            this.attachScriptProcessorFallback();
          }
        }, 350);
      }

      this.updateStatus('LISTENING', null);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '無法取得麥克風權限';
      this.updateStatus('ERROR', msg);
      throw err;
    }
  }

  private attachScriptProcessorFallback(): void {
    if (!this.audioCtx || !this.sourceNode || !this.silentGainNode) return;
    this.fallbackNode = this.audioCtx.createScriptProcessor(1024, 1, 1);
    this.fallbackNode.onaudioprocess = (ev: AudioProcessingEvent) => {
      const chan = ev.inputBuffer.getChannelData(0);
      this.processPcmFrame(new Float32Array(chan));
    };
    this.sourceNode.connect(this.fallbackNode);
    this.fallbackNode.connect(this.silentGainNode);
    this.engineType = 'SCRIPT_PROCESSOR';
  }

  /**
   * Diagnostic helper: forces an immediate 650ms audio capture and sends it to Gemini Decision
   * regardless of VAD threshold, so the user can test mic + API anytime with 1 click.
   */
  public triggerManualTestCapture(): void {
    if (!this.audioCtx || !this.stream) return;
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    const now = performance.now();
    this.isSpeaking = true;
    this.forceCaptureMsRemaining = 650;
    this.speechStartPerfMs = now;
    this.activeSpeechMs = 0;
    this.voicedFrameMs = 650;
    this.trailingSilenceMs = 0;
    this.maxPeakInClip = 1;
    this.activeChunks = [...this.preRollChunks];
    this.updateStatus('SPEECH_DETECTED');
  }

  public stop(): void {
    this.cleanupAudioNodes();
    this.updateStatus('IDLE', null);
  }

  private cleanupAudioNodes(): void {
    if (this.watchdogTimer !== null) {
      window.clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    this.workletNode?.disconnect();
    this.fallbackNode?.disconnect();
    this.sourceNode?.disconnect();
    this.silentGainNode?.disconnect();
    if (this.hiddenSinkAudio) {
      this.hiddenSinkAudio.pause();
      this.hiddenSinkAudio.srcObject = null;
      this.hiddenSinkAudio = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
    }
    this.workletNode = null;
    this.fallbackNode = null;
    this.sourceNode = null;
    this.silentGainNode = null;
    this.stream = null;
    this.audioCtx = null;
    this.engineType = 'NONE';
    this.isSpeaking = false;
    this.forceCaptureMsRemaining = 0;
    this.inFlight = false;
    this.pendingUtterance = null;
  }

  private processPcmFrame(samples: Float32Array): void {
    if (!this.audioCtx) return;
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }

    this.framesRead++;
    const sampleRate = this.audioCtx.sampleRate;
    const frameMs = (samples.length / sampleRate) * 1000;
    const now = performance.now();

    // Compute RMS & peak
    let sumSq = 0;
    let framePeak = 0;
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i];
      sumSq += v * v;
      const abs = Math.abs(v);
      if (abs > framePeak) framePeak = abs;
    }
    const rms = Math.sqrt(sumSq / samples.length);
    this.smoothedRms = this.smoothedRms * 0.55 + rms * 0.45;
    if (framePeak >= this.recentPeak || now - this.peakDecayTime > 1200) {
      this.recentPeak = framePeak;
      this.peakDecayTime = now;
    }
    this.callbacks.onLevelChange(this.smoothedRms);

    const releaseThreshold = this.vadThreshold * 0.6;

    // Manual forced test capture mode
    if (this.forceCaptureMsRemaining > 0) {
      this.activeChunks.push(samples);
      this.forceCaptureMsRemaining -= frameMs;
      if (this.forceCaptureMsRemaining <= 0) {
        this.finalizeAndDispatch(now, sampleRate, false);
      }
      return;
    }

    // Require energy drop after forced max-length cut so one long shout doesn't fire twice
    if (this.waitForEnergyDrop) {
      if (rms < releaseThreshold) {
        this.waitForEnergyDrop = false;
      } else {
        this.pushPreRoll(samples, sampleRate);
        return;
      }
    }

    if (!this.isSpeaking) {
      this.pushPreRoll(samples, sampleRate);

      if (now < this.cooldownUntilMs) {
        this.onsetAccumMs = 0;
        return;
      }

      if (rms >= this.vadThreshold) {
        if (this.onsetAccumMs === 0) {
          this.onsetCandidateTime = now;
        }
        this.onsetAccumMs += frameMs;
        if (this.onsetAccumMs >= ONSET_HOLD_MS) {
          // Speech onset confirmed!
          this.isSpeaking = true;
          this.speechStartPerfMs = this.onsetCandidateTime;
          this.activeSpeechMs = this.onsetAccumMs;
          this.voicedFrameMs = this.onsetAccumMs;
          this.trailingSilenceMs = 0;
          this.maxPeakInClip = framePeak;
          this.activeChunks = [...this.preRollChunks];
          this.onsetAccumMs = 0;
          if (!this.inFlight) {
            this.updateStatus('SPEECH_DETECTED');
          }
        }
      } else {
        this.onsetAccumMs = 0;
      }
      return;
    }

    // Currently capturing speech
    this.activeChunks.push(samples);
    this.activeSpeechMs += frameMs;
    if (framePeak > this.maxPeakInClip) {
      this.maxPeakInClip = framePeak;
    }

    if (rms < releaseThreshold) {
      this.trailingSilenceMs += frameMs;
    } else {
      this.voicedFrameMs += frameMs;
      this.trailingSilenceMs = 0;
    }

    const hitSilenceEnd =
      this.activeSpeechMs >= MIN_SPEECH_MS &&
      this.trailingSilenceMs >= SILENCE_HANGOVER_MS;
    const hitMaxLength = this.activeSpeechMs >= MAX_UTTERANCE_MS;

    if (hitSilenceEnd || hitMaxLength) {
      // Filter only ultra-brief (<22ms) electrical clicks
      if (this.voicedFrameMs < 22) {
        this.isSpeaking = false;
        this.activeChunks = [];
        if (!this.inFlight) {
          this.updateStatus('LISTENING');
        }
        return;
      }
      this.finalizeAndDispatch(now, sampleRate, hitMaxLength);
    }
  }

  private finalizeAndDispatch(
    now: number,
    sampleRate: number,
    hitMaxLength: boolean
  ): void {
    const capturedChunks = this.activeChunks;
    const speechStart = this.speechStartPerfMs;

    this.isSpeaking = false;
    this.activeChunks = [];
    this.preRollChunks = [];
    this.preRollSamples = 0;
    this.cooldownUntilMs = now + POST_DISPATCH_COOLDOWN_MS;
    if (hitMaxLength) {
      this.waitForEnergyDrop = true;
    }

    const captureDurationMs = Math.max(1, Math.round(now - speechStart));
    const encoded = encodeFloat32ToWavBase64(capturedChunks, sampleRate);
    this.clipsDispatched++;

    this.enqueueUtterance({
      base64Wav: encoded.base64,
      sampleRate: encoded.sampleRate,
      speechStartPerfMs: speechStart,
      captureDurationMs,
    });
  }

  private pushPreRoll(samples: Float32Array, sampleRate: number): void {
    const maxSamples = Math.ceil((PRE_ROLL_MS / 1000) * sampleRate);
    this.preRollChunks.push(samples);
    this.preRollSamples += samples.length;
    while (this.preRollSamples > maxSamples && this.preRollChunks.length > 1) {
      const removed = this.preRollChunks.shift()!;
      this.preRollSamples -= removed.length;
    }
  }

  private enqueueUtterance(utterance: PendingUtterance): void {
    if (!this.client.hasApiKey()) {
      this.callbacks.onApiError('請先輸入 Gemini API Key 以啟用語音分類');
      this.updateStatus('LISTENING');
      return;
    }

    if (this.inFlight) {
      // Keep only the freshest utterance — never pile up a queue
      this.pendingUtterance = utterance;
      return;
    }

    void this.dispatchUtterance(utterance);
  }

  private async dispatchUtterance(utterance: PendingUtterance): Promise<void> {
    this.inFlight = true;
    this.updateStatus('CLASSIFYING');

    try {
      const result = await this.client.classifyVoiceCommand(
        utterance.base64Wav,
        utterance.sampleRate
      );
      this.callbacks.onDecision({
        result,
        speechStartPerfMs: utterance.speechStartPerfMs,
        captureDurationMs: utterance.captureDurationMs,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gemini Decisions API 呼叫失敗';
      this.callbacks.onApiError(msg);
    } finally {
      this.inFlight = false;
      if (this.pendingUtterance) {
        const next = this.pendingUtterance;
        this.pendingUtterance = null;
        void this.dispatchUtterance(next);
      } else if (this.stream) {
        this.updateStatus(this.isSpeaking ? 'SPEECH_DETECTED' : 'LISTENING');
      }
    }
  }

  private updateStatus(status: MicStatus, error?: string | null): void {
    this.status = status;
    this.callbacks.onStatusChange(status, error);
  }
}
