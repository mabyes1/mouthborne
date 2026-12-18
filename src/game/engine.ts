import type { ArcadeSfx } from '../audio/sfx';
import type {
  BossAttackType,
  BossStateKind,
  CombatAction,
  ControlMode,
  GamePhase,
  PlayerActionState,
  StructuredGameState,
} from '../types';

export const ARENA_WIDTH = 960;
export const ARENA_HEIGHT = 540;
export const GROUND_Y = 440;

export const PLAYER_MAX_HP = 120;
export const BOSS_MAX_HP = 360;
export const MELEE_RANGE = 135;
export const MELEE_DAMAGE = 30;
export const SHOOT_DAMAGE = 14;
const BOSS_CLEAVE_REACH = 156;

const GRAVITY = 1240; // px/s^2
const JUMP_VELOCITY = -600; // px/s -> ~145px apex, ~960ms airtime

export interface Projectile {
  id: number;
  owner: 'PLAYER' | 'BOSS';
  kind: 'PLAYER_BOLT' | 'BOSS_LASER' | 'BOSS_GROUND_WAVE';
  x: number;
  y: number;
  vx: number;
  width: number;
  height: number;
  damage: number;
  active: boolean;
  evaded: boolean;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  lifeMs: number;
  maxLifeMs: number;
  scale: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  lifeMs: number;
  maxLifeMs: number;
}

export interface AfterImage {
  x: number;
  y: number;
  lifeMs: number;
  maxLifeMs: number;
}

export interface PlayerEntity {
  x: number;
  y: number;
  vy: number;
  hp: number;
  maxHp: number;
  actionState: PlayerActionState;
  attackCooldownMs: number;
  shootCooldownMs: number;
  dodgeCooldownMs: number;
  attackAnimMs: number;
  shootAnimMs: number;
  dodgeAnimMs: number;
  hurtAnimMs: number;
  invulnerableMs: number;
  walkCycle: number;
}

export interface BossEntity {
  x: number;
  y: number;
  vx: number;
  hp: number;
  maxHp: number;
  state: BossStateKind;
  currentAttack: BossAttackType | null;
  stateTimerMs: number;
  stateDurationMs: number;
  hurtFlashMs: number;
  cleaveFlashMs: number;
  pulseCycle: number;
  attackIndex: number;
}

export class MouthborneEngine {
  public phase: GamePhase = 'READY';
  public mode: ControlMode = 'VOICE';
  public shitModeBannerMs = 0;
  public screenShakeMs = 0;
  public screenShakeIntensity = 0;
  public adaptiveWindupMs = 1260; // Initial 1000-1500ms, adapted from real API latency

  public player!: PlayerEntity;
  public boss!: BossEntity;
  public projectiles: Projectile[] = [];
  public floatingTexts: FloatingText[] = [];
  public particles: Particle[] = [];
  public afterImages: AfterImage[] = [];

  private nextProjId = 1;
  private sfx: ArcadeSfx;

  constructor(sfx: ArcadeSfx) {
    this.sfx = sfx;
    this.resetEntities();
  }

  public resetEntities(): void {
    this.player = {
      x: 170,
      y: GROUND_Y,
      vy: 0,
      hp: PLAYER_MAX_HP,
      maxHp: PLAYER_MAX_HP,
      actionState: 'MOVE',
      attackCooldownMs: 0,
      shootCooldownMs: 0,
      dodgeCooldownMs: 0,
      attackAnimMs: 0,
      shootAnimMs: 0,
      dodgeAnimMs: 0,
      hurtAnimMs: 0,
      invulnerableMs: 0,
      walkCycle: 0,
    };

    this.boss = {
      x: 760,
      y: GROUND_Y,
      vx: -38,
      hp: BOSS_MAX_HP,
      maxHp: BOSS_MAX_HP,
      state: 'PATROL',
      currentAttack: null,
      stateTimerMs: 1100,
      stateDurationMs: 1100,
      hurtFlashMs: 0,
      cleaveFlashMs: 0,
      pulseCycle: 0,
      attackIndex: 0,
    };

    this.projectiles = [];
    this.floatingTexts = [];
    this.particles = [];
    this.afterImages = [];
    this.screenShakeMs = 0;
    this.shitModeBannerMs = 0;
  }

  public startBattle(): void {
    this.resetEntities();
    this.mode = 'VOICE';
    this.phase = 'PLAYING';
    this.spawnFloatingText(
      ARENA_WIDTH / 2,
      190,
      'VOICE COMBAT ENGAGED!',
      '#00e5ff',
      1.35
    );
  }

  public setMode(newMode: ControlMode, announce = true): void {
    if (this.mode === newMode && newMode !== 'AUTO') return;
    this.mode = newMode;
    if (newMode === 'AUTO') {
      this.shitModeBannerMs = 2800;
      if (announce) {
        this.sfx.playShitModeAlert();
        this.triggerShake(220, 7);
      }
    } else if (announce) {
      this.shitModeBannerMs = 0;
      this.spawnFloatingText(
        this.player.x,
        this.player.y - 105,
        'MANUAL VOICE OVERRIDE!',
        '#00e5ff',
        1.15
      );
    }
  }

  /**
   * Adjust Boss attack telegraph windup (1050ms - 1550ms) based on real measured API latency.
   */
  public updateMeasuredLatency(avgApiLatencyMs: number): void {
    const target = Math.round(1060 + avgApiLatencyMs * 0.95);
    this.adaptiveWindupMs = Math.max(1050, Math.min(1550, target));
  }

  /**
   * Executes a combat action strictly respecting physical legality and cooldowns.
   * Returns true if the action physically executed (or IDLE), false if blocked by cooldown/airborne.
   */
  public executeAction(
    action: CombatAction,
    sourceLabel: 'VOICE' | 'AUTO'
  ): boolean {
    if (this.phase !== 'PLAYING') return false;
    const p = this.player;
    if (p.hp <= 0) return false;

    if (action === 'IDLE') {
      return true;
    }

    const accent = sourceLabel === 'AUTO' ? '#ffd600' : '#00e5ff';

    if (action === 'ATTACK') {
      if (p.attackCooldownMs > 0) return false;
      p.attackCooldownMs = 490;
      p.attackAnimMs = 250;
      p.actionState = 'ATTACK';
      this.sfx.playSlash();

      // Lunge slightly forward unless currently phasing backward
      if (p.dodgeAnimMs <= 0) {
        const maxX = this.boss.x - 64;
        p.x = Math.min(maxX, p.x + 24);
      }

      const dist = Math.abs(this.boss.x - p.x);
      if (dist <= MELEE_RANGE && this.boss.hp > 0) {
        this.damageBoss(MELEE_DAMAGE, this.boss.x - 24, this.boss.y - 72);
        this.spawnFloatingText(p.x + 25, p.y - 95, '打! SLASH', accent, 1.15);
      } else {
        this.spawnFloatingText(
          p.x + 20,
          p.y - 92,
          '打! (距離過遠)',
          '#90a4ae',
          0.92
        );
      }
      return true;
    }

    if (action === 'SHOOT') {
      if (p.shootCooldownMs > 0) return false;
      p.shootCooldownMs = 390;
      p.shootAnimMs = 180;
      p.actionState = 'SHOOT';
      this.sfx.playShoot();

      this.projectiles.push({
        id: this.nextProjId++,
        owner: 'PLAYER',
        kind: 'PLAYER_BOLT',
        x: p.x + 34,
        y: p.y - 42,
        vx: 860,
        width: 28,
        height: 10,
        damage: SHOOT_DAMAGE,
        active: true,
        evaded: false,
      });

      this.spawnBurst(p.x + 36, p.y - 42, accent, 6);
      this.spawnFloatingText(p.x, p.y - 95, '射! FIRE', accent, 1.05);
      return true;
    }

    if (action === 'DODGE') {
      if (p.dodgeCooldownMs > 0) return false;
      p.dodgeCooldownMs = 860;
      p.dodgeAnimMs = 430;
      p.invulnerableMs = 840;
      p.actionState = 'DODGE';
      this.sfx.playDodge();

      const startX = p.x;
      // Backstep far enough to also clear melee cleave zone physically
      p.x = Math.max(70, p.x - 92);
      for (let i = 0; i < 4; i++) {
        const ratio = i / 3;
        this.afterImages.push({
          x: startX + (p.x - startX) * ratio,
          y: p.y,
          lifeMs: 280 - i * 35,
          maxLifeMs: 280,
        });
      }
      this.spawnBurst(p.x, p.y - 40, '#80d8ff', 10);
      this.spawnFloatingText(p.x, p.y - 102, '閃! I-FRAME', '#80d8ff', 1.15);
      return true;
    }

    if (action === 'JUMP') {
      const isAirborne = p.y < GROUND_Y - 2;
      if (isAirborne) return false;
      p.vy = JUMP_VELOCITY;
      p.y = GROUND_Y - 3;
      p.actionState = 'JUMP';
      this.sfx.playJump();
      this.spawnBurst(p.x, GROUND_Y, accent, 8);
      this.spawnFloatingText(p.x, p.y - 95, '跳! LEAP', accent, 1.12);
      return true;
    }

    return false;
  }

  /**
   * Main 60 FPS decoupled update step. Never awaits network I/O.
   */
  public update(dtSec: number): void {
    const dtMs = dtSec * 1000;

    if (this.shitModeBannerMs > 0) {
      this.shitModeBannerMs = Math.max(0, this.shitModeBannerMs - dtMs);
    }
    if (this.screenShakeMs > 0) {
      this.screenShakeMs = Math.max(0, this.screenShakeMs - dtMs);
    }

    this.updateEffects(dtSec, dtMs);

    if (this.phase !== 'PLAYING') {
      this.boss.pulseCycle += dtSec * 2.5;
      return;
    }

    this.updatePlayer(dtSec, dtMs);
    this.updateBoss(dtSec, dtMs);
    this.updateProjectiles(dtSec);
  }

  private updatePlayer(dtSec: number, dtMs: number): void {
    const p = this.player;

    p.attackCooldownMs = Math.max(0, p.attackCooldownMs - dtMs);
    p.shootCooldownMs = Math.max(0, p.shootCooldownMs - dtMs);
    p.dodgeCooldownMs = Math.max(0, p.dodgeCooldownMs - dtMs);
    p.attackAnimMs = Math.max(0, p.attackAnimMs - dtMs);
    p.shootAnimMs = Math.max(0, p.shootAnimMs - dtMs);
    p.dodgeAnimMs = Math.max(0, p.dodgeAnimMs - dtMs);
    p.hurtAnimMs = Math.max(0, p.hurtAnimMs - dtMs);
    p.invulnerableMs = Math.max(0, p.invulnerableMs - dtMs);

    // Vertical jump physics
    if (p.y < GROUND_Y || p.vy < 0) {
      p.vy += GRAVITY * dtSec;
      p.y += p.vy * dtSec;
      if (p.y >= GROUND_Y) {
        p.y = GROUND_Y;
        p.vy = 0;
      }
    }

    // Automatic rightward advance toward Boss
    const desiredStopX = this.boss.x - 84;
    if (p.dodgeAnimMs <= 0 && p.hurtAnimMs <= 0) {
      if (p.x < desiredStopX) {
        const speed = p.y < GROUND_Y ? 92 : 122;
        p.x = Math.min(desiredStopX, p.x + speed * dtSec);
        p.walkCycle += dtSec * 9.5;
      } else if (p.x > this.boss.x - 56) {
        p.x = Math.max(60, this.boss.x - 56);
      }
    }

    // Determine visual action state
    if (p.hp <= 0) {
      p.actionState = 'DEAD';
    } else if (p.hurtAnimMs > 0) {
      p.actionState = 'HURT';
    } else if (p.dodgeAnimMs > 0) {
      p.actionState = 'DODGE';
    } else if (p.attackAnimMs > 0) {
      p.actionState = 'ATTACK';
    } else if (p.shootAnimMs > 0) {
      p.actionState = 'SHOOT';
    } else if (p.y < GROUND_Y - 2) {
      p.actionState = 'JUMP';
    } else {
      p.actionState = 'MOVE';
    }
  }

  private updateBoss(dtSec: number, dtMs: number): void {
    const b = this.boss;
    b.pulseCycle += dtSec * 4;
    b.hurtFlashMs = Math.max(0, b.hurtFlashMs - dtMs);
    b.cleaveFlashMs = Math.max(0, b.cleaveFlashMs - dtMs);

    if (b.hp <= 0) {
      b.state = 'DEAD';
      return;
    }

    b.stateTimerMs -= dtMs;

    if (b.state === 'PATROL') {
      // Subtle tactical pacing on the right side of the arena
      b.x += b.vx * dtSec;
      if (b.x < 560) {
        b.x = 560;
        b.vx = 44;
      } else if (b.x > 835) {
        b.x = 835;
        b.vx = -44;
      }

      if (b.stateTimerMs <= 0) {
        this.beginNextBossTelegraph();
      }
      return;
    }

    if (
      b.state === 'TELEGRAPH_MELEE_CLEAVE' ||
      b.state === 'TELEGRAPH_LASER_SHOT' ||
      b.state === 'TELEGRAPH_GROUND_WAVE'
    ) {
      if (b.stateTimerMs <= 0) {
        this.executeBossAttack();
      }
      return;
    }

    if (b.state === 'EXECUTING_ATTACK') {
      if (b.stateTimerMs <= 0) {
        b.state = 'RECOVERY';
        b.stateDurationMs = 520;
        b.stateTimerMs = 520;
      }
      return;
    }

    if (b.state === 'RECOVERY') {
      if (b.stateTimerMs <= 0) {
        b.state = 'PATROL';
        b.currentAttack = null;
        const patrolMs = 960 + Math.random() * 360;
        b.stateDurationMs = patrolMs;
        b.stateTimerMs = patrolMs;
        // Pick patrol drift direction based on spacing
        const dist = b.x - this.player.x;
        b.vx = dist < 135 ? 55 : -46;
      }
    }
  }

  private beginNextBossTelegraph(): void {
    const b = this.boss;
    const dist = Math.abs(b.x - this.player.x);
    b.attackIndex++;

    let chosen: BossAttackType;
    if (dist <= 165) {
      // Close range: rotate melee cleave, ground wave, and laser
      const roll = b.attackIndex % 3;
      if (roll === 1) chosen = 'MELEE_CLEAVE';
      else if (roll === 2) chosen = 'GROUND_WAVE';
      else chosen = Math.random() < 0.55 ? 'MELEE_CLEAVE' : 'LASER_SHOT';
    } else {
      // Mid/long range: alternate ground wave and laser shot
      chosen = b.attackIndex % 2 === 0 ? 'GROUND_WAVE' : 'LASER_SHOT';
    }

    b.currentAttack = chosen;
    const windup =
      chosen === 'MELEE_CLEAVE'
        ? this.adaptiveWindupMs - 40
        : chosen === 'LASER_SHOT'
          ? this.adaptiveWindupMs
          : this.adaptiveWindupMs + 60;

    b.stateDurationMs = windup;
    b.stateTimerMs = windup;

    if (chosen === 'MELEE_CLEAVE') {
      b.state = 'TELEGRAPH_MELEE_CLEAVE';
    } else if (chosen === 'LASER_SHOT') {
      b.state = 'TELEGRAPH_LASER_SHOT';
    } else {
      b.state = 'TELEGRAPH_GROUND_WAVE';
    }
  }

  private executeBossAttack(): void {
    const b = this.boss;
    const p = this.player;
    const attack = b.currentAttack;
    b.state = 'EXECUTING_ATTACK';
    b.stateDurationMs = 280;
    b.stateTimerMs = 280;

    if (attack === 'MELEE_CLEAVE') {
      b.cleaveFlashMs = 300;
      this.triggerShake(180, 6);
      const dist = b.x - p.x;
      const inHorizontal = dist >= -30 && dist <= BOSS_CLEAVE_REACH;
      const inVertical = GROUND_Y - p.y < 125;
      if (inHorizontal && inVertical) {
        if (p.invulnerableMs > 0) {
          this.spawnFloatingText(
            p.x,
            p.y - 110,
            '閃避成功! EVADED',
            '#80d8ff',
            1.2
          );
          this.spawnBurst(p.x, p.y - 45, '#80d8ff', 12);
        } else {
          this.damagePlayer(18, '巨刃重劈 -18');
        }
      }
      return;
    }

    if (attack === 'LASER_SHOT') {
      this.triggerShake(120, 4);
      this.projectiles.push({
        id: this.nextProjId++,
        owner: 'BOSS',
        kind: 'BOSS_LASER',
        x: b.x - 45,
        y: GROUND_Y - 72,
        vx: -780,
        width: 54,
        height: 118, // Covers standing and jumping height -> requires DODGE!
        damage: 15,
        active: true,
        evaded: false,
      });
      this.spawnBurst(b.x - 45, GROUND_Y - 64, '#ff1744', 10);
      return;
    }

    if (attack === 'GROUND_WAVE') {
      this.triggerShake(200, 6);
      this.projectiles.push({
        id: this.nextProjId++,
        owner: 'BOSS',
        kind: 'BOSS_GROUND_WAVE',
        x: b.x - 36,
        y: GROUND_Y - 22,
        vx: -600,
        width: 44,
        height: 42, // Hugs ground -> JUMP clears cleanly!
        damage: 16,
        active: true,
        evaded: false,
      });
      this.spawnBurst(b.x - 36, GROUND_Y - 8, '#ff6d00', 14);
    }
  }

  private updateProjectiles(dtSec: number): void {
    const p = this.player;
    const b = this.boss;

    for (const proj of this.projectiles) {
      if (!proj.active) continue;
      proj.x += proj.vx * dtSec;

      if (proj.x < -80 || proj.x > ARENA_WIDTH + 80) {
        proj.active = false;
        continue;
      }

      if (proj.owner === 'PLAYER') {
        if (
          b.hp > 0 &&
          Math.abs(proj.x - b.x) < 42 &&
          proj.y > b.y - 125 &&
          proj.y < b.y
        ) {
          proj.active = false;
          this.damageBoss(proj.damage, proj.x, proj.y);
        }
      } else {
        // Boss projectile vs Player
        const horizOverlap = Math.abs(proj.x - p.x) < proj.width / 2 + 18;
        if (!horizOverlap) continue;

        if (proj.kind === 'BOSS_GROUND_WAVE') {
          const playerClearHeight = GROUND_Y - p.y;
          if (playerClearHeight > 44) {
            if (!proj.evaded) {
              proj.evaded = true;
              this.spawnFloatingText(
                p.x,
                p.y - 95,
                '跳躍閃過! CLEAR',
                '#69f0ae',
                1.15
              );
            }
            continue;
          }
        }

        if (p.invulnerableMs > 0) {
          if (!proj.evaded) {
            proj.evaded = true;
            this.spawnFloatingText(
              p.x,
              p.y - 108,
              '相位閃避! EVADED',
              '#80d8ff',
              1.18
            );
            this.spawnBurst(p.x, p.y - 45, '#80d8ff', 10);
          }
          continue;
        }

        proj.active = false;
        this.damagePlayer(
          proj.damage,
          proj.kind === 'BOSS_GROUND_WAVE'
            ? `震波命中 -${proj.damage}`
            : `雷射命中 -${proj.damage}`
        );
      }
    }

    this.projectiles = this.projectiles.filter((pr) => pr.active);
  }

  private damageBoss(amount: number, hitX: number, hitY: number): void {
    const b = this.boss;
    b.hp = Math.max(0, b.hp - amount);
    b.hurtFlashMs = 150;
    this.sfx.playHit(false);
    this.triggerShake(amount >= 20 ? 150 : 80, amount >= 20 ? 5 : 2.5);
    this.spawnBurst(hitX, hitY, '#ff5252', amount >= 20 ? 16 : 9);
    this.spawnFloatingText(
      hitX,
      hitY - 18,
      `-${amount}`,
      amount >= 20 ? '#ffeb3b' : '#40c4ff',
      amount >= 20 ? 1.3 : 1.05
    );

    if (b.hp <= 0) {
      b.state = 'DEAD';
      this.phase = 'VICTORY';
      this.projectiles = [];
      this.triggerShake(420, 10);
      this.spawnBurst(b.x, b.y - 60, '#ff1744', 40);
      this.spawnBurst(b.x, b.y - 60, '#ffd600', 28);
    }
  }

  private damagePlayer(amount: number, label: string): void {
    const p = this.player;
    p.hp = Math.max(0, p.hp - amount);
    p.hurtAnimMs = 240;
    p.invulnerableMs = 420; // Brief post-hit mercy i-frames
    this.sfx.playHit(true);
    this.triggerShake(240, 7.5);
    this.spawnBurst(p.x, p.y - 44, '#ff1744', 18);
    this.spawnFloatingText(p.x, p.y - 108, label, '#ff5252', 1.22);

    if (p.hp <= 0) {
      p.actionState = 'DEAD';
      this.phase = 'GAME_OVER';
      this.projectiles = [];
      this.triggerShake(450, 11);
      this.spawnBurst(p.x, p.y - 40, '#00e5ff', 36);
    }
  }

  private updateEffects(dtSec: number, dtMs: number): void {
    for (const ft of this.floatingTexts) {
      ft.y += ft.vy * dtSec;
      ft.lifeMs -= dtMs;
    }
    this.floatingTexts = this.floatingTexts.filter((ft) => ft.lifeMs > 0);

    for (const pt of this.particles) {
      pt.x += pt.vx * dtSec;
      pt.y += pt.vy * dtSec;
      pt.vy += 420 * dtSec;
      pt.lifeMs -= dtMs;
    }
    this.particles = this.particles.filter((pt) => pt.lifeMs > 0);

    for (const ai of this.afterImages) {
      ai.lifeMs -= dtMs;
    }
    this.afterImages = this.afterImages.filter((ai) => ai.lifeMs > 0);
  }

  private spawnFloatingText(
    x: number,
    y: number,
    text: string,
    color: string,
    scale = 1
  ): void {
    this.floatingTexts.push({
      x,
      y,
      vy: -52,
      text,
      color,
      lifeMs: 850,
      maxLifeMs: 850,
      scale,
    });
  }

  private spawnBurst(
    x: number,
    y: number,
    color: string,
    count: number
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 70 + Math.random() * 240;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        size: 2.5 + Math.random() * 4,
        color,
        lifeMs: 280 + Math.random() * 260,
        maxLifeMs: 540,
      });
    }
  }

  private triggerShake(durationMs: number, intensity: number): void {
    this.screenShakeMs = Math.max(this.screenShakeMs, durationMs);
    this.screenShakeIntensity = Math.max(this.screenShakeIntensity, intensity);
    if (this.screenShakeMs <= 0) {
      this.screenShakeIntensity = 0;
    }
  }

  /**
   * Builds the concise structured combat state passed to `gemini-decision-1` in SHIT MODE.
   * `enemy_attack_remaining_ms` continuously tracks exact ms until an active boss telegraph
   * OR in-flight boss projectile reaches the player's position.
   */
  public getStructuredState(): StructuredGameState {
    const p = this.player;
    const b = this.boss;
    const distance = Math.max(0, Math.round(b.x - p.x));
    const inMeleeRange = distance <= MELEE_RANGE;
    const isAirborne = p.y < GROUND_Y - 2;
    const attackReady = p.attackCooldownMs <= 0;
    const shootReady = p.shootCooldownMs <= 0;
    const dodgeReady = p.dodgeCooldownMs <= 0;
    const jumpReady = !isAirborne;

    const available: CombatAction[] = ['IDLE'];
    if (attackReady) available.push('ATTACK');
    if (shootReady) available.push('SHOOT');
    if (dodgeReady) available.push('DODGE');
    if (jumpReady) available.push('JUMP');

    let enemyAttackType: BossAttackType | 'NONE' = 'NONE';
    let evadeHint: 'DODGE_ONLY' | 'JUMP_OR_DODGE' | 'NONE' = 'NONE';
    let remainingMs: number | null = null;

    // 1. Check Boss telegraph windups
    if (b.state === 'TELEGRAPH_MELEE_CLEAVE') {
      if (distance <= BOSS_CLEAVE_REACH + 16) {
        enemyAttackType = 'MELEE_CLEAVE';
        evadeHint = 'DODGE_ONLY';
        remainingMs = Math.max(0, Math.round(b.stateTimerMs));
      }
    } else if (b.state === 'TELEGRAPH_LASER_SHOT') {
      enemyAttackType = 'LASER_SHOT';
      evadeHint = 'DODGE_ONLY';
      const travelMs = Math.round((Math.max(0, distance - 45) / 780) * 1000);
      remainingMs = Math.max(0, Math.round(b.stateTimerMs) + travelMs);
    } else if (b.state === 'TELEGRAPH_GROUND_WAVE') {
      enemyAttackType = 'GROUND_WAVE';
      evadeHint = 'JUMP_OR_DODGE';
      const travelMs = Math.round((Math.max(0, distance - 36) / 600) * 1000);
      remainingMs = Math.max(0, Math.round(b.stateTimerMs) + travelMs);
    }

    // 2. Check active incoming Boss projectiles (unified into remainingMs so there is zero gap!)
    for (const proj of this.projectiles) {
      if (proj.owner !== 'BOSS' || !proj.active || proj.evaded) continue;
      const rightEdgeToPlayer = proj.x + proj.width / 2 - p.x;
      if (rightEdgeToPlayer >= -12) {
        const leadingEdgeDist = Math.max(0, proj.x - proj.width / 2 - p.x);
        const impactMs = Math.round(
          (leadingEdgeDist / Math.abs(proj.vx)) * 1000
        );
        if (remainingMs === null || impactMs < remainingMs) {
          remainingMs = impactMs;
          enemyAttackType =
            proj.kind === 'BOSS_GROUND_WAVE' ? 'GROUND_WAVE' : 'LASER_SHOT';
          evadeHint =
            proj.kind === 'BOSS_GROUND_WAVE' ? 'JUMP_OR_DODGE' : 'DODGE_ONLY';
        }
      }
    }

    const enemyAttackWindow: 'NONE' | 'WINDUP_FAR' | 'IMPACT_IMMINENT' =
      remainingMs === null
        ? 'NONE'
        : remainingMs <= 860
          ? 'IMPACT_IMMINENT'
          : 'WINDUP_FAR';

    // Physics check: will current active invulnerability or current jump arc still cover the impact moment?
    let protectedUntilImpact = false;
    if (remainingMs !== null) {
      if (p.invulnerableMs > remainingMs + 50) {
        protectedUntilImpact = true;
      } else if (enemyAttackType === 'GROUND_WAVE' && isAirborne) {
        // Remaining time before falling below y = GROUND_Y - 42
        // Solve p.y(t) = p.y + p.vy*t + 0.5*GRAVITY*t^2 <= GROUND_Y - 42
        const c = p.y - (GROUND_Y - 42);
        const disc = p.vy * p.vy - 2 * GRAVITY * c;
        if (disc > 0) {
          const safeAirRemainingMs = ((-p.vy + Math.sqrt(disc)) / GRAVITY) * 1000;
          if (safeAirRemainingMs > remainingMs + 45) {
            protectedUntilImpact = true;
          }
        }
      }
    }

    return {
      player_hp: p.hp,
      player_max_hp: p.maxHp,
      boss_hp: b.hp,
      boss_max_hp: b.maxHp,
      enemy_distance: distance,
      melee_range: MELEE_RANGE,
      in_melee_range: inMeleeRange,
      enemy_action: b.state,
      enemy_attack_type: enemyAttackType,
      enemy_attack_evade_hint: evadeHint,
      enemy_attack_remaining_ms: remainingMs,
      enemy_attack_window: enemyAttackWindow,
      player_is_airborne: isAirborne,
      player_is_invulnerable: p.invulnerableMs > 0,
      player_invulnerable_remaining_ms: Math.max(0, Math.round(p.invulnerableMs)),
      player_protected_until_impact: protectedUntilImpact,
      player_current_action: p.actionState,
      attack_ready: attackReady,
      shoot_ready: shootReady,
      dodge_ready: dodgeReady,
      jump_ready: jumpReady,
      available_actions: available,
    };
  }
}
