import { GoogleGenAI } from '@google/genai';
import type {
  CombatAction,
  DecisionResult,
  StructuredGameState,
  VoiceCandidate,
} from '../types';

export const DECISION_MODEL_ID = 'gemini-decision-1';
export const DECISION_API_VERSION = 'v1beta';

const VOICE_CANDIDATES: readonly VoiceCandidate[] = [
  'ATTACK',
  'SHOOT',
  'DODGE',
  'JUMP',
  'AUTO',
  'IDLE',
];

const AUTO_CANDIDATES: readonly CombatAction[] = [
  'ATTACK',
  'SHOOT',
  'DODGE',
  'JUMP',
  'IDLE',
];

export class GeminiDecisionClient {
  private ai: GoogleGenAI | null = null;
  private currentKey = '';

  constructor(initialApiKey?: string) {
    if (initialApiKey && initialApiKey.trim()) {
      this.setApiKey(initialApiKey.trim());
    }
  }

  public setApiKey(apiKey: string): void {
    const trimmed = apiKey.trim();
    this.currentKey = trimmed;
    if (!trimmed) {
      this.ai = null;
      return;
    }
    this.ai = new GoogleGenAI({
      apiKey: trimmed,
      apiVersion: DECISION_API_VERSION,
    });
  }

  public hasApiKey(): boolean {
    return Boolean(this.ai && this.currentKey);
  }

  public getMaskedKey(): string {
    if (!this.currentKey) return '未設定';
    if (this.currentKey.length <= 8) return '••••••••';
    return `${this.currentKey.slice(0, 4)}••••${this.currentKey.slice(-4)}`;
  }

  /**
   * Direct Multimodal Audio -> Candidate Classification via `gemini-decision-1`.
   * Zero STT, zero generative output tokens.
   */
  public async classifyVoiceCommand(
    base64Wav: string,
    _sampleRate: number,
    signal?: AbortSignal
  ): Promise<DecisionResult<VoiceCandidate>> {
    if (!this.ai) {
      throw new Error('尚未設定 Gemini API Key');
    }

    const t0 = performance.now();
    const response = await this.ai.decisions.create(
      {
        api_version: DECISION_API_VERSION,
        model: DECISION_MODEL_ID,
        input: [
          {
            type: 'audio',
            data: base64Wav,
            mime_type: 'audio/wav',
          },
        ],
        questions: {
          voice_action: {
            type: 'choice',
            instructions:
              'Listen to this short microphone audio clip from a real-time action game player. ' +
              'Classify which single command the speaker uttered among the five game commands ' +
              '(Mandarin Chinese: 打, 射, 閃, 跳; or English: SHIT), or select IDLE if the clip ' +
              'contains only silence, breathing, ambient noise, or unrelated speech.',
            criteria: {
              ATTACK:
                'The speaker says Mandarin "打" (dǎ / da, meaning strike/hit/attack).',
              SHOOT:
                'The speaker says Mandarin "射" (shè / she, meaning shoot/fire).',
              DODGE:
                'The speaker says Mandarin "閃" (shǎn / shan, meaning dodge/evade).',
              JUMP:
                'The speaker says Mandarin "跳" (tiào / tiao, meaning jump/leap).',
              AUTO:
                'The speaker says English "SHIT" (trigger phrase to activate AI takeover mode).',
              IDLE:
                'Silence, background noise, breathing, microphone click, laughter, or speech that is not one of the five commands.',
            },
          },
        },
      },
      {
        maxRetries: 0,
        timeout: 5500,
        fetchOptions: signal ? { signal } : undefined,
      }
    );
    const apiLatencyMs = performance.now() - t0;

    const answer = response.answers?.voice_action;
    if (!answer || answer.type !== 'choice') {
      throw new Error('Decisions API 未回傳有效的 choice 分類結果');
    }

    const rawChoice = answer.choice as VoiceCandidate;
    const choice: VoiceCandidate = VOICE_CANDIDATES.includes(rawChoice)
      ? rawChoice
      : 'IDLE';

    const usageAny = response.usage as Record<string, unknown> | undefined;
    const inputTokens = extractInputTokens(usageAny);
    const outputTokens =
      typeof usageAny?.output_tokens === 'number' ? usageAny.output_tokens : 0;

    return {
      source: 'VOICE',
      choice,
      confidence: answer.confidence,
      probabilities: { ...answer.probabilities },
      apiLatencyMs,
      inputTokens,
      outputTokens,
      timestamp: performance.now(),
    };
  }

  /**
   * SHIT MODE Autonomous Combat Decision via `gemini-decision-1`.
   * Evaluates structured game state in a single discriminative pass (0 output tokens).
   */
  public async decideAutoAction(
    state: StructuredGameState,
    signal?: AbortSignal
  ): Promise<DecisionResult<CombatAction>> {
    if (!this.ai) {
      throw new Error('尚未設定 Gemini API Key');
    }

    const t0 = performance.now();
    const response = await this.ai.decisions.create(
      {
        api_version: DECISION_API_VERSION,
        model: DECISION_MODEL_ID,
        input: JSON.stringify(state),
        questions: {
          combat_action: {
            type: 'choice',
            instructions:
              'You are an elite AI fighter controlling the player in a real-time 2D boss battle. ' +
              'Select ONE legal action from available_actions.\n' +
              'RULE 1 — EVADE WHEN DANGER IS IMMINENT:\n' +
              'Check if enemy_attack_window is "IMPACT_IMMINENT" AND player_protected_until_impact is false:\n' +
              '- If enemy_attack_evade_hint is "JUMP_OR_DODGE": select JUMP if jump_ready is true; otherwise select DODGE if dodge_ready is true.\n' +
              '- If enemy_attack_evade_hint is "DODGE_ONLY": select DODGE if dodge_ready is true.\n' +
              'RULE 2 — ATTACK AGGRESSIVELY WHENEVER SAFE OR ALREADY PROTECTED:\n' +
              'Whenever enemy_attack_window is "NONE" or "WINDUP_FAR", OR player_protected_until_impact is true (or desired evade is on cooldown):\n' +
              '- NEVER waste DODGE or JUMP during "NONE" or "WINDUP_FAR"!\n' +
              '- Select ATTACK if in_melee_range is true AND attack_ready is true (30 DMG melee slash).\n' +
              '- Otherwise select SHOOT if shoot_ready is true (14 DMG ranged plasma shot).\n' +
              '- Select IDLE only if neither ATTACK nor SHOOT can be used right now.',
            criteria: {
              ATTACK:
                '30 DMG close-range slash. Choose when safe (enemy_attack_window != IMPACT_IMMINENT or player_protected_until_impact == true) AND in_melee_range == true AND attack_ready == true.',
              SHOOT:
                '14 DMG ranged plasma bolt. Choose when safe AND shoot_ready == true AND melee ATTACK is not ready or in_melee_range == false.',
              DODGE:
                '840ms invulnerability dash. Choose ONLY when enemy_attack_window == IMPACT_IMMINENT AND player_protected_until_impact == false AND dodge_ready == true (required for DODGE_ONLY; backup for JUMP_OR_DODGE).',
              JUMP:
                'High leap over floor shockwaves. Choose ONLY when enemy_attack_window == IMPACT_IMMINENT AND player_protected_until_impact == false AND enemy_attack_evade_hint == JUMP_OR_DODGE AND jump_ready == true.',
              IDLE:
                'Hold and advance only when no evasion is needed and neither ATTACK nor SHOOT is ready.',
            },
          },
        },
      },
      {
        maxRetries: 0,
        timeout: 4500,
        fetchOptions: signal ? { signal } : undefined,
      }
    );
    const apiLatencyMs = performance.now() - t0;

    const answer = response.answers?.combat_action;
    if (!answer || answer.type !== 'choice') {
      throw new Error('Decisions API 未回傳有效的自主決策結果');
    }

    const rawChoice = answer.choice as CombatAction;
    const choice: CombatAction = AUTO_CANDIDATES.includes(rawChoice)
      ? rawChoice
      : 'IDLE';

    const usageAny = response.usage as Record<string, unknown> | undefined;
    const inputTokens = extractInputTokens(usageAny);
    const outputTokens =
      typeof usageAny?.output_tokens === 'number' ? usageAny.output_tokens : 0;

    return {
      source: 'AUTO',
      choice,
      confidence: answer.confidence,
      probabilities: { ...answer.probabilities },
      apiLatencyMs,
      inputTokens,
      outputTokens,
      timestamp: performance.now(),
    };
  }
}

function extractInputTokens(usage: Record<string, unknown> | undefined): number {
  if (!usage) return 0;
  const raw = usage.input_tokens;
  if (typeof raw === 'number') return raw;
  if (raw && typeof raw === 'object') {
    let total = 0;
    for (const val of Object.values(raw as Record<string, unknown>)) {
      if (typeof val === 'number') total += val;
    }
    return total;
  }
  return 0;
}
