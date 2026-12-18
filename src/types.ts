export type VoiceCandidate =
  | 'ATTACK'
  | 'SHOOT'
  | 'DODGE'
  | 'JUMP'
  | 'AUTO'
  | 'IDLE';

export type CombatAction = 'ATTACK' | 'SHOOT' | 'DODGE' | 'JUMP' | 'IDLE';

export type ControlMode = 'VOICE' | 'AUTO';

export type GamePhase = 'READY' | 'PLAYING' | 'VICTORY' | 'GAME_OVER';

export type MicStatus =
  | 'IDLE'
  | 'REQUESTING'
  | 'LISTENING'
  | 'SPEECH_DETECTED'
  | 'CLASSIFYING'
  | 'ERROR';

export type BossAttackType = 'MELEE_CLEAVE' | 'LASER_SHOT' | 'GROUND_WAVE';

export type BossStateKind =
  | 'PATROL'
  | 'TELEGRAPH_MELEE_CLEAVE'
  | 'TELEGRAPH_LASER_SHOT'
  | 'TELEGRAPH_GROUND_WAVE'
  | 'EXECUTING_ATTACK'
  | 'RECOVERY'
  | 'DEAD';

export type PlayerActionState =
  | 'MOVE'
  | 'ATTACK'
  | 'SHOOT'
  | 'DODGE'
  | 'JUMP'
  | 'HURT'
  | 'DEAD';

export interface StructuredGameState {
  player_hp: number;
  player_max_hp: number;
  boss_hp: number;
  boss_max_hp: number;
  enemy_distance: number;
  melee_range: number;
  in_melee_range: boolean;
  enemy_action: BossStateKind;
  enemy_attack_type: BossAttackType | 'NONE';
  enemy_attack_evade_hint: 'DODGE_ONLY' | 'JUMP_OR_DODGE' | 'NONE';
  enemy_attack_remaining_ms: number | null;
  enemy_attack_window: 'NONE' | 'WINDUP_FAR' | 'IMPACT_IMMINENT';
  player_is_airborne: boolean;
  player_is_invulnerable: boolean;
  player_invulnerable_remaining_ms: number;
  player_protected_until_impact: boolean;
  player_current_action: PlayerActionState;
  attack_ready: boolean;
  shoot_ready: boolean;
  dodge_ready: boolean;
  jump_ready: boolean;
  available_actions: CombatAction[];
}

export interface DecisionResult<T extends string = string> {
  source: 'VOICE' | 'AUTO';
  choice: T;
  confidence: number;
  probabilities: Record<string, number>;
  apiLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  timestamp: number;
}

export interface DecisionLogEntry {
  id: number;
  source: 'VOICE' | 'AUTO';
  choice: string;
  confidence: number;
  probabilities: Record<string, number>;
  apiLatencyMs: number;
  e2eLatencyMs: number | null;
  captureDurationMs: number | null;
  status: 'EXECUTED' | 'IDLE' | 'ON_COOLDOWN' | 'STALE_DROPPED' | 'MODE_SWITCH';
  timestamp: number;
}

export interface AudioDiagnosticInfo {
  deviceLabel: string;
  framesRead: number;
  clipsDispatched: number;
  peakLevel: number;
  engineType: 'NONE' | 'WORKLET' | 'SCRIPT_PROCESSOR';
}

export interface TelemetrySnapshot {
  mode: ControlMode;
  phase: GamePhase;
  micStatus: MicStatus;
  micError: string | null;
  micLevel: number;
  vadThreshold: number;
  audioDiag: AudioDiagnosticInfo;
  lastDecision: DecisionLogEntry | null;
  latestProbabilities: Record<string, number> | null;
  latestConfidence: number | null;
  latestSource: 'VOICE' | 'AUTO' | null;
  lastApiLatencyMs: number | null;
  avgApiLatencyMs: number | null;
  lastVoiceE2eMs: number | null;
  avgVoiceE2eMs: number | null;
  lastVoiceCaptureMs: number | null;
  voiceApiCalls: number;
  autoApiCalls: number;
  totalApiCalls: number;
  droppedStaleCount: number;
  lastOutputTokens: number | null;
  fps: number;
  adaptiveWindupMs: number;
  apiError: string | null;
  logs: DecisionLogEntry[];
}
