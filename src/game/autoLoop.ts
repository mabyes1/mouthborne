import type { GeminiDecisionClient } from '../api/geminiDecision';
import type { CombatAction, DecisionResult } from '../types';
import type { MouthborneEngine } from './engine';

export interface AutoDecisionEvent {
  result: DecisionResult<CombatAction>;
  stale: boolean;
}

export interface AutoLoopCallbacks {
  onDecision: (event: AutoDecisionEvent) => void;
  onApiError: (message: string) => void;
}

// Target ~4 decisions/sec (~215ms interval), dynamically adapting to real API latency
const TARGET_MIN_INTERVAL_MS = 215;
// Reject decisions older than 850ms so stale tactics never execute
const MAX_DECISION_AGE_MS = 850;

export class AutoDecisionLoop {
  private client: GeminiDecisionClient;
  private engine: MouthborneEngine;
  private callbacks: AutoLoopCallbacks;

  private active = false;
  private inFlight = false;
  private epoch = 0;
  private timerId: number | null = null;
  private abortController: AbortController | null = null;

  constructor(
    client: GeminiDecisionClient,
    engine: MouthborneEngine,
    callbacks: AutoLoopCallbacks
  ) {
    this.client = client;
    this.engine = engine;
    this.callbacks = callbacks;
  }

  public isActive(): boolean {
    return this.active;
  }

  public start(): void {
    if (this.active) return;
    this.active = true;
    this.epoch++;
    this.scheduleNext(0);
  }

  /**
   * Immediately halts Auto Decision Loop and aborts any in-flight request.
   * Called when manual voice command overrides SHIT MODE or battle ends.
   */
  public stopAndAbort(): void {
    this.active = false;
    this.epoch++;
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.inFlight = false;
  }

  private scheduleNext(delayMs: number): void {
    if (!this.active) return;
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
    }
    this.timerId = window.setTimeout(() => {
      this.timerId = null;
      void this.tick();
    }, Math.max(0, delayMs));
  }

  private async tick(): Promise<void> {
    if (!this.active) return;

    if (this.engine.phase !== 'PLAYING' || this.engine.mode !== 'AUTO') {
      this.stopAndAbort();
      return;
    }

    // Strictly at most 1 in-flight request at any time
    if (this.inFlight) return;

    if (!this.client.hasApiKey()) {
      this.callbacks.onApiError('尚未設定 Gemini API Key，無法執行 SHIT MODE');
      this.stopAndAbort();
      return;
    }

    const requestEpoch = this.epoch;
    const startedAt = performance.now();
    const stateSnapshot = this.engine.getStructuredState();
    const controller = new AbortController();
    this.abortController = controller;
    this.inFlight = true;

    try {
      const result = await this.client.decideAutoAction(
        stateSnapshot,
        controller.signal
      );

      const ageMs = performance.now() - startedAt;
      const isValidEpoch =
        this.active &&
        requestEpoch === this.epoch &&
        this.engine.mode === 'AUTO' &&
        this.engine.phase === 'PLAYING';
      const isStale = !isValidEpoch || ageMs > MAX_DECISION_AGE_MS;

      this.callbacks.onDecision({
        result,
        stale: isStale,
      });
    } catch (err) {
      // Ignore intentional aborts caused by manual voice override
      if (controller.signal.aborted || requestEpoch !== this.epoch) {
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'SHIT MODE 決策呼叫失敗';
      this.callbacks.onApiError(msg);
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
      this.inFlight = false;

      if (
        this.active &&
        requestEpoch === this.epoch &&
        this.engine.phase === 'PLAYING' &&
        this.engine.mode === 'AUTO'
      ) {
        const elapsed = performance.now() - startedAt;
        const nextDelay = Math.max(25, TARGET_MIN_INTERVAL_MS - elapsed);
        this.scheduleNext(nextDelay);
      }
    }
  }
}
