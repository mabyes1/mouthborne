import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  GROUND_Y,
  MELEE_RANGE,
  type MouthborneEngine,
} from './engine';

export class ArenaRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('無法初始化 HTML5 2D Canvas');
    }
    this.ctx = ctx;
    this.resizeCanvas();
    window.addEventListener('resize', () => this.resizeCanvas());
  }

  public resizeCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = ARENA_WIDTH * dpr;
    this.canvas.height = ARENA_HEIGHT * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public render(engine: MouthborneEngine, nowMs: number): void {
    const ctx = this.ctx;
    const isAuto = engine.mode === 'AUTO';

    ctx.save();

    // Screen shake offset
    if (engine.screenShakeMs > 0) {
      const mag = engine.screenShakeIntensity * (engine.screenShakeMs / 250);
      const ox = (Math.random() - 0.5) * mag * 2;
      const oy = (Math.random() - 0.5) * mag * 2;
      ctx.translate(ox, oy);
    }

    this.drawBackground(ctx, isAuto, nowMs);
    this.drawBossTelegraphs(ctx, engine, nowMs);
    this.drawAfterImages(ctx, engine);
    this.drawPlayer(ctx, engine, isAuto, nowMs);
    this.drawBoss(ctx, engine, nowMs);
    this.drawProjectiles(ctx, engine, nowMs);
    this.drawParticles(ctx, engine);
    this.drawFloatingTexts(ctx, engine);
    this.drawArenaHud(ctx, engine, isAuto, nowMs);

    if (isAuto) {
      this.drawShitModeOverlay(ctx, engine, nowMs);
    }

    if (engine.phase === 'VICTORY' || engine.phase === 'GAME_OVER') {
      this.drawEndScreen(ctx, engine, nowMs);
    }

    ctx.restore();
  }

  private drawBackground(
    ctx: CanvasRenderingContext2D,
    isAuto: boolean,
    nowMs: number
  ): void {
    // Deep cyber-arcade gradient sky
    const bgGrad = ctx.createLinearGradient(0, 0, 0, ARENA_HEIGHT);
    if (isAuto) {
      bgGrad.addColorStop(0, '#191304');
      bgGrad.addColorStop(0.68, '#1f1706');
      bgGrad.addColorStop(1, '#120d03');
    } else {
      bgGrad.addColorStop(0, '#070913');
      bgGrad.addColorStop(0.68, '#0c1224');
      bgGrad.addColorStop(1, '#060811');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    // Subtle background watermark title
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '900 54px "Orbitron", "Noto Sans TC", system-ui, sans-serif';
    ctx.fillStyle = isAuto
      ? 'rgba(255, 214, 0, 0.055)'
      : 'rgba(0, 229, 255, 0.045)';
    ctx.fillText('MOUTHBORNE', ARENA_WIDTH / 2, 138);
    ctx.font = '900 22px "Noto Sans TC", system-ui, sans-serif';
    ctx.fillText('嘴砲戰神 ‧ 動口不動手', ARENA_WIDTH / 2, 172);
    ctx.restore();

    // Distant neon skyline pillars
    const gridColor = isAuto
      ? 'rgba(255, 214, 0, 0.16)'
      : 'rgba(0, 229, 255, 0.14)';
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;

    // Perspective floor grid
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y);
    ctx.lineTo(ARENA_WIDTH, GROUND_Y);
    ctx.stroke();

    for (let y = GROUND_Y + 18; y < ARENA_HEIGHT; y += 22) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(ARENA_WIDTH, y);
      ctx.stroke();
    }

    const scrollOffset = ((nowMs * 0.03) % 60) - 30;
    for (let x = -120; x <= ARENA_WIDTH + 120; x += 60) {
      const gx = x - scrollOffset;
      ctx.beginPath();
      ctx.moveTo(gx, GROUND_Y);
      const spread = (gx - ARENA_WIDTH / 2) * 1.45 + ARENA_WIDTH / 2;
      ctx.lineTo(spread, ARENA_HEIGHT);
      ctx.stroke();
    }

    // Glowing horizon baseline
    ctx.save();
    ctx.shadowBlur = 14;
    ctx.shadowColor = isAuto ? '#ffd600' : '#00e5ff';
    ctx.strokeStyle = isAuto ? '#ffd600' : '#00e5ff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y);
    ctx.lineTo(ARENA_WIDTH, GROUND_Y);
    ctx.stroke();
    ctx.restore();
  }

  private drawBossTelegraphs(
    ctx: CanvasRenderingContext2D,
    engine: MouthborneEngine,
    nowMs: number
  ): void {
    const b = engine.boss;
    if (b.hp <= 0) return;

    const progress =
      b.stateDurationMs > 0
        ? Math.max(0, Math.min(1, 1 - b.stateTimerMs / b.stateDurationMs))
        : 0;
    const pulse = 0.45 + 0.35 * Math.sin(nowMs * 0.025);

    if (b.state === 'TELEGRAPH_MELEE_CLEAVE') {
      const leftX = b.x - 168;
      const width = 188;
      ctx.save();
      ctx.fillStyle = `rgba(255, 23, 68, ${0.14 + progress * 0.28})`;
      ctx.fillRect(leftX, GROUND_Y - 125, width, 125);

      ctx.strokeStyle = `rgba(255, 82, 82, ${0.65 + pulse * 0.35})`;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(leftX, GROUND_Y - 125, width, 125);
      ctx.setLineDash([]);

      // Fill charge bar on ground
      ctx.fillStyle = '#ff1744';
      ctx.fillRect(leftX, GROUND_Y - 5, width * progress, 5);

      this.drawWarningTag(
        ctx,
        b.x - 85,
        GROUND_Y - 146,
        `⚠ 巨刃重劈 ${Math.ceil(b.stateTimerMs)}ms [喊：閃!]`,
        '#ff1744'
      );
      ctx.restore();
    } else if (b.state === 'TELEGRAPH_LASER_SHOT') {
      ctx.save();
      const beamY = GROUND_Y - 68;
      ctx.fillStyle = `rgba(255, 23, 68, ${0.08 + progress * 0.22})`;
      ctx.fillRect(0, beamY - 48, b.x - 40, 96);

      ctx.strokeStyle = `rgba(255, 23, 68, ${0.55 + pulse * 0.4})`;
      ctx.lineWidth = 2 + progress * 3;
      ctx.setLineDash([14, 8]);
      ctx.beginPath();
      ctx.moveTo(b.x - 45, beamY);
      ctx.lineTo(0, beamY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Charging muzzle core
      ctx.shadowBlur = 22;
      ctx.shadowColor = '#ff1744';
      ctx.fillStyle = '#ff5252';
      ctx.beginPath();
      ctx.arc(b.x - 46, beamY, 8 + progress * 16, 0, Math.PI * 2);
      ctx.fill();

      this.drawWarningTag(
        ctx,
        b.x - 190,
        beamY - 64,
        `⚠ 毀滅雷射 ${Math.ceil(b.stateTimerMs)}ms [喊：閃!]`,
        '#ff1744'
      );
      ctx.restore();
    } else if (b.state === 'TELEGRAPH_GROUND_WAVE') {
      ctx.save();
      ctx.fillStyle = `rgba(255, 109, 0, ${0.15 + progress * 0.3})`;
      ctx.fillRect(0, GROUND_Y - 40, b.x, 40);

      // Scrolling hazard chevrons along floor
      ctx.strokeStyle = `rgba(255, 171, 0, ${0.7 + pulse * 0.3})`;
      ctx.lineWidth = 3;
      const shift = (nowMs * 0.18) % 36;
      for (let x = b.x - shift; x > 0; x -= 36) {
        ctx.beginPath();
        ctx.moveTo(x, GROUND_Y - 34);
        ctx.lineTo(x - 14, GROUND_Y - 18);
        ctx.lineTo(x, GROUND_Y - 3);
        ctx.stroke();
      }

      this.drawWarningTag(
        ctx,
        b.x - 190,
        GROUND_Y - 62,
        `⚠ 裂地震波 ${Math.ceil(b.stateTimerMs)}ms [喊：跳!]`,
        '#ff9100'
      );
      ctx.restore();
    }

    // Cleave impact arc flash
    if (b.cleaveFlashMs > 0) {
      const alpha = b.cleaveFlashMs / 300;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 23, 68, ${alpha})`;
      ctx.fillStyle = `rgba(255, 82, 82, ${alpha * 0.45})`;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(b.x, GROUND_Y - 52, 162, Math.PI * 0.55, Math.PI * 1.38);
      ctx.lineTo(b.x, GROUND_Y - 52);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawWarningTag(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    text: string,
    color: string
  ): void {
    ctx.save();
    ctx.font = '700 13px "Noto Sans TC", monospace';
    const padX = 10;
    const w = ctx.measureText(text).width + padX * 2;
    const clampedX = Math.max(16, Math.min(ARENA_WIDTH - w - 16, x - w / 2));
    ctx.fillStyle = 'rgba(10, 10, 18, 0.88)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.fillRect(clampedX, y - 20, w, 26);
    ctx.strokeRect(clampedX, y - 20, w, 26);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.fillText(text, clampedX + padX, y - 2);
    ctx.restore();
  }

  private drawAfterImages(
    ctx: CanvasRenderingContext2D,
    engine: MouthborneEngine
  ): void {
    for (const img of engine.afterImages) {
      const alpha = (img.lifeMs / img.maxLifeMs) * 0.45;
      ctx.save();
      ctx.fillStyle = `rgba(0, 229, 255, ${alpha})`;
      ctx.fillRect(img.x - 16, img.y - 74, 32, 74);
      ctx.restore();
    }
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    engine: MouthborneEngine,
    isAuto: boolean,
    nowMs: number
  ): void {
    const p = engine.player;
    if (p.hp <= 0) return;

    ctx.save();
    ctx.translate(p.x, p.y);

    // Subtle melee range indicator tick on floor
    const inMelee = Math.abs(engine.boss.x - p.x) <= MELEE_RANGE;
    ctx.fillStyle = inMelee
      ? 'rgba(0, 230, 118, 0.55)'
      : 'rgba(0, 229, 255, 0.22)';
    ctx.fillRect(-18, -2, 36, 4);

    // Invulnerability phase shield ring
    if (p.invulnerableMs > 0) {
      ctx.save();
      ctx.strokeStyle =
        Math.floor(nowMs / 45) % 2 === 0 ? '#80d8ff' : '#e0f7fa';
      ctx.lineWidth = 3;
      ctx.shadowBlur = 16;
      ctx.shadowColor = '#00e5ff';
      ctx.beginPath();
      ctx.arc(0, -40, 44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const primaryBlue = p.hurtAnimMs > 0 ? '#ffffff' : '#00b0ff';
    const neonCyan = isAuto ? '#00e5ff' : '#18ffff';
    const bob = p.y >= GROUND_Y - 1 ? Math.sin(p.walkCycle) * 3 : 0;

    ctx.shadowBlur = 16;
    ctx.shadowColor = '#00e5ff';

    // Legs
    const legSpread = p.y < GROUND_Y - 2 ? 9 : Math.sin(p.walkCycle) * 8;
    ctx.strokeStyle = '#0288d1';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-5, -26 + bob);
    ctx.lineTo(-5 - legSpread, -3);
    ctx.moveTo(5, -26 + bob);
    ctx.lineTo(5 + legSpread, -3);
    ctx.stroke();

    // Cyber Torso (Blue)
    ctx.fillStyle = primaryBlue;
    ctx.fillRect(-15, -60 + bob, 30, 36);

    // Neon chest core
    ctx.fillStyle = isAuto ? '#ffd600' : neonCyan;
    ctx.fillRect(-6, -52 + bob, 12, 12);

    // Helmet & Visor
    ctx.fillStyle = '#01579b';
    ctx.fillRect(-13, -80 + bob, 26, 20);
    ctx.fillStyle = isAuto ? '#ffd600' : '#00e5ff';
    ctx.fillRect(-2, -75 + bob, 16, 7);

    // Cyber scarf / cape trail
    ctx.fillStyle = isAuto ? 'rgba(255, 214, 0, 0.8)' : 'rgba(0, 229, 255, 0.75)';
    ctx.beginPath();
    ctx.moveTo(-13, -58 + bob);
    ctx.lineTo(-34 - Math.sin(nowMs * 0.015) * 5, -50 + bob);
    ctx.lineTo(-28, -40 + bob);
    ctx.closePath();
    ctx.fill();

    // Melee slash arc animation
    if (p.attackAnimMs > 0) {
      const ratio = p.attackAnimMs / 260;
      ctx.save();
      ctx.strokeStyle = isAuto ? '#ffd600' : '#00e5ff';
      ctx.fillStyle = isAuto
        ? `rgba(255, 214, 0, ${ratio * 0.42})`
        : `rgba(0, 229, 255, ${ratio * 0.42})`;
      ctx.lineWidth = 5;
      ctx.shadowBlur = 24;
      ctx.shadowColor = isAuto ? '#ffd600' : '#00e5ff';
      ctx.beginPath();
      ctx.arc(10, -44, MELEE_RANGE - 16, -Math.PI * 0.42, Math.PI * 0.35);
      ctx.lineTo(10, -44);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Ranged muzzle flash
    if (p.shootAnimMs > 0) {
      ctx.fillStyle = '#e0f7fa';
      ctx.fillRect(14, -48 + bob, 16, 8);
    }

    ctx.restore();
  }

  private drawBoss(
    ctx: CanvasRenderingContext2D,
    engine: MouthborneEngine,
    nowMs: number
  ): void {
    const b = engine.boss;
    if (b.hp <= 0) return;

    ctx.save();
    ctx.translate(b.x, b.y);

    const hover = Math.sin(b.pulseCycle) * 4;
    const bodyRed = b.hurtFlashMs > 0 ? '#ffffff' : '#d50000';
    const glowRed = '#ff1744';

    ctx.shadowBlur = 22;
    ctx.shadowColor = glowRed;

    // Armored Dreadnought Legs
    ctx.fillStyle = '#7f0000';
    ctx.fillRect(-26, -34, 18, 34);
    ctx.fillRect(10, -34, 18, 34);

    // Massive Red Armored Chassis
    ctx.fillStyle = bodyRed;
    ctx.beginPath();
    ctx.moveTo(-38, -32 + hover);
    ctx.lineTo(-46, -98 + hover);
    ctx.lineTo(-18, -122 + hover);
    ctx.lineTo(26, -122 + hover);
    ctx.lineTo(42, -92 + hover);
    ctx.lineTo(34, -32 + hover);
    ctx.closePath();
    ctx.fill();

    // Shoulder Spikes
    ctx.fillStyle = '#ff5252';
    ctx.beginPath();
    ctx.moveTo(-42, -96 + hover);
    ctx.lineTo(-62, -118 + hover);
    ctx.lineTo(-28, -112 + hover);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(38, -96 + hover);
    ctx.lineTo(58, -118 + hover);
    ctx.lineTo(24, -112 + hover);
    ctx.closePath();
    ctx.fill();

    // Glowing Crimson Core & Visor
    ctx.fillStyle = '#ffeb3b';
    ctx.fillRect(-28, -102 + hover, 26, 9);
    ctx.fillStyle =
      Math.floor(nowMs / 120) % 2 === 0 ? '#ff1744' : '#ff8a80';
    ctx.beginPath();
    ctx.arc(-6, -68 + hover, 13, 0, Math.PI * 2);
    ctx.fill();

    // Weapon pose during melee windup
    if (b.state === 'TELEGRAPH_MELEE_CLEAVE') {
      ctx.strokeStyle = '#ff5252';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(-10, -95 + hover);
      ctx.lineTo(32, -162 + hover);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawProjectiles(
    ctx: CanvasRenderingContext2D,
    engine: MouthborneEngine,
    nowMs: number
  ): void {
    for (const proj of engine.projectiles) {
      ctx.save();
      if (proj.kind === 'PLAYER_BOLT') {
        ctx.shadowBlur = 16;
        ctx.shadowColor = '#00e5ff';
        ctx.fillStyle = '#00e5ff';
        ctx.fillRect(
          proj.x - proj.width / 2,
          proj.y - proj.height / 2,
          proj.width,
          proj.height
        );
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(proj.x - 8, proj.y - 2, 16, 4);
      } else if (proj.kind === 'BOSS_LASER') {
        ctx.shadowBlur = 20;
        ctx.shadowColor = '#ff1744';
        ctx.fillStyle = 'rgba(255, 23, 68, 0.88)';
        ctx.fillRect(
          proj.x - proj.width / 2,
          GROUND_Y - proj.height - 6,
          proj.width,
          proj.height
        );
        ctx.fillStyle = '#ffcdd2';
        ctx.fillRect(
          proj.x - 8,
          GROUND_Y - proj.height + 4,
          16,
          proj.height - 20
        );
      } else if (proj.kind === 'BOSS_GROUND_WAVE') {
        ctx.shadowBlur = 18;
        ctx.shadowColor = '#ff6d00';
        ctx.fillStyle =
          Math.floor(nowMs / 50) % 2 === 0 ? '#ff3d00' : '#ffab00';
        ctx.beginPath();
        ctx.moveTo(proj.x - proj.width / 2, GROUND_Y);
        ctx.lineTo(proj.x - 6, GROUND_Y - proj.height);
        ctx.lineTo(proj.x + proj.width / 2, GROUND_Y);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawParticles(
    ctx: CanvasRenderingContext2D,
    engine: MouthborneEngine
  ): void {
    for (const pt of engine.particles) {
      const alpha = Math.max(0, pt.lifeMs / pt.maxLifeMs);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
      ctx.restore();
    }
  }

  private drawFloatingTexts(
    ctx: CanvasRenderingContext2D,
    engine: MouthborneEngine
  ): void {
    for (const ft of engine.floatingTexts) {
      const alpha = Math.max(0, Math.min(1, (ft.lifeMs / ft.maxLifeMs) * 1.3));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${Math.round(15 * ft.scale)}px "Noto Sans TC", "Orbitron", sans-serif`;
      ctx.textAlign = 'center';
      ctx.shadowBlur = 8;
      ctx.shadowColor = '#000000';
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }
  }

  private drawArenaHud(
    ctx: CanvasRenderingContext2D,
    engine: MouthborneEngine,
    isAuto: boolean,
    _nowMs: number
  ): void {
    const p = engine.player;
    const b = engine.boss;

    // Player HP Bar (Top-Left, Blue)
    this.drawHealthBar(
      ctx,
      26,
      24,
      310,
      18,
      p.hp,
      p.maxHp,
      '#00b0ff',
      '#00e5ff',
      `PLAYER 嘴砲勇者`,
      false
    );

    // Cooldown Pips under Player HP
    this.drawCooldownPill(ctx, 26, 60, '打 ATK', p.attackCooldownMs, 490);
    this.drawCooldownPill(ctx, 104, 60, '射 SHT', p.shootCooldownMs, 390);
    this.drawCooldownPill(ctx, 182, 60, '閃 DGE', p.dodgeCooldownMs, 860);
    this.drawCooldownPill(
      ctx,
      260,
      60,
      '跳 JMP',
      p.y < GROUND_Y - 2 ? 1 : 0,
      1
    );

    // Boss HP Bar (Top-Right, Red)
    this.drawHealthBar(
      ctx,
      ARENA_WIDTH - 336,
      24,
      310,
      18,
      b.hp,
      b.maxHp,
      '#d50000',
      '#ff5252',
      `CRIMSON DREADNOUGHT`,
      true
    );

    // Center Mode Pill
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '800 13px "Orbitron", "Noto Sans TC", monospace';
    ctx.fillStyle = isAuto
      ? 'rgba(255, 214, 0, 0.92)'
      : 'rgba(0, 229, 255, 0.2)';
    ctx.strokeStyle = isAuto ? '#ffd600' : '#00e5ff';
    ctx.lineWidth = 1.6;
    ctx.fillRect(ARENA_WIDTH / 2 - 86, 20, 172, 28);
    ctx.strokeRect(ARENA_WIDTH / 2 - 86, 20, 172, 28);
    ctx.fillStyle = isAuto ? '#111111' : '#e0f7fa';
    ctx.fillText(
      isAuto ? '⚡ SHIT MODE: AUTO' : '🎙 VOICE CONTROL',
      ARENA_WIDTH / 2,
      39
    );
    ctx.restore();

    // Bottom Quick Voice Command Legend Bar
    ctx.save();
    ctx.fillStyle = 'rgba(6, 10, 20, 0.78)';
    ctx.fillRect(0, ARENA_HEIGHT - 36, ARENA_WIDTH, 36);
    ctx.font = '600 13px "Noto Sans TC", monospace';
    ctx.fillStyle = isAuto ? '#ffe57f' : '#b2ebf2';
    ctx.textAlign = 'center';
    ctx.fillText(
      isAuto
        ? '⚡ AI 自主接管戰鬥中 — 隨時喊出「打 / 射 / 閃 / 跳」即可立即奪回控制權！'
        : '語音指令：喊「打」近戰高傷 ｜「射」遠程射擊 ｜「閃」無敵閃避 ｜「跳」躲地面震波 ｜「SHIT」AI 自主接管',
      ARENA_WIDTH / 2,
      ARENA_HEIGHT - 13
    );
    ctx.restore();
  }

  private drawHealthBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    hp: number,
    maxHp: number,
    fillStart: string,
    fillEnd: string,
    label: string,
    alignRight: boolean
  ): void {
    ctx.save();
    ctx.fillStyle = 'rgba(10, 14, 26, 0.85)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.fillRect(x, y, w, h);

    const ratio = Math.max(0, Math.min(1, hp / maxHp));
    const fillW = w * ratio;
    const grad = ctx.createLinearGradient(x, y, x + w, y);
    grad.addColorStop(0, fillStart);
    grad.addColorStop(1, fillEnd);
    ctx.fillStyle = grad;
    if (alignRight) {
      ctx.fillRect(x + (w - fillW), y, fillW, h);
    } else {
      ctx.fillRect(x, y, fillW, h);
    }
    ctx.strokeRect(x, y, w, h);

    ctx.font = '700 12px "Orbitron", "Noto Sans TC", monospace';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = alignRight ? 'right' : 'left';
    ctx.fillText(
      `${label}  ${hp}/${maxHp}`,
      alignRight ? x + w : x,
      y - 6
    );
    ctx.restore();
  }

  private drawCooldownPill(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    label: string,
    cdMs: number,
    maxCdMs: number
  ): void {
    const w = 70;
    const h = 18;
    const ready = cdMs <= 0;
    ctx.save();
    ctx.fillStyle = ready
      ? 'rgba(0, 229, 255, 0.18)'
      : 'rgba(255, 255, 255, 0.06)';
    ctx.strokeStyle = ready ? '#00e5ff' : 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = 1;
    ctx.fillRect(x, y, w, h);
    if (!ready && maxCdMs > 0) {
      const ratio = 1 - Math.min(1, cdMs / maxCdMs);
      ctx.fillStyle = 'rgba(0, 229, 255, 0.25)';
      ctx.fillRect(x, y, w * ratio, h);
    }
    ctx.strokeRect(x, y, w, h);
    ctx.font = '700 10.5px "Noto Sans TC", monospace';
    ctx.fillStyle = ready ? '#e0f7fa' : '#78909c';
    ctx.textAlign = 'center';
    ctx.fillText(label, x + w / 2, y + 13);
    ctx.restore();
  }

  private drawShitModeOverlay(
    ctx: CanvasRenderingContext2D,
    engine: MouthborneEngine,
    nowMs: number
  ): void {
    ctx.save();

    // Pulsing yellow hazard border around the whole arena
    const pulse = 0.55 + 0.45 * Math.sin(nowMs * 0.012);
    ctx.strokeStyle = `rgba(255, 214, 0, ${pulse})`;
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, ARENA_WIDTH - 6, ARENA_HEIGHT - 6);

    // Hazard banner displaying the exact required takeover message
    const isInitialFlash = engine.shitModeBannerMs > 0;
    const bannerY = isInitialFlash ? 102 : 84;
    const bannerH = isInitialFlash ? 98 : 68;
    const bannerW = isInitialFlash ? 540 : 420;
    const bannerX = (ARENA_WIDTH - bannerW) / 2;

    ctx.fillStyle = isInitialFlash
      ? 'rgba(24, 18, 0, 0.9)'
      : 'rgba(24, 18, 0, 0.72)';
    ctx.strokeStyle = '#ffd600';
    ctx.lineWidth = isInitialFlash ? 2.5 : 1.5;
    ctx.fillRect(bannerX, bannerY, bannerW, bannerH);
    ctx.strokeRect(bannerX, bannerY, bannerW, bannerH);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd600';
    ctx.font = isInitialFlash
      ? '900 24px "Orbitron", monospace'
      : '900 15px "Orbitron", monospace';
    ctx.fillText(
      'SHIT MODE ACTIVATED',
      ARENA_WIDTH / 2,
      bannerY + (isInitialFlash ? 32 : 22)
    );

    ctx.fillStyle = '#ff5252';
    ctx.font = isInitialFlash
      ? '800 15px "Orbitron", monospace'
      : '700 12px "Orbitron", monospace';
    ctx.fillText(
      'HUMAN COMPETENCE NOT FOUND',
      ARENA_WIDTH / 2,
      bannerY + (isInitialFlash ? 58 : 42)
    );

    ctx.fillStyle = '#fff59d';
    ctx.font = isInitialFlash
      ? '800 16px "Orbitron", monospace'
      : '700 12px "Orbitron", monospace';
    ctx.fillText(
      'AI IS TAKING OVER.',
      ARENA_WIDTH / 2,
      bannerY + (isInitialFlash ? 83 : 59)
    );

    ctx.restore();
  }

  private drawEndScreen(
    ctx: CanvasRenderingContext2D,
    engine: MouthborneEngine,
    _nowMs: number
  ): void {
    const isVictory = engine.phase === 'VICTORY';
    ctx.save();
    ctx.fillStyle = 'rgba(4, 7, 15, 0.76)';
    ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    ctx.textAlign = 'center';
    ctx.shadowBlur = 28;
    ctx.shadowColor = isVictory ? '#00e676' : '#ff1744';
    ctx.fillStyle = isVictory ? '#00e676' : '#ff1744';
    ctx.font = '900 68px "Orbitron", sans-serif';
    ctx.fillText(
      isVictory ? 'VICTORY' : 'GAME OVER',
      ARENA_WIDTH / 2,
      ARENA_HEIGHT / 2 - 22
    );

    ctx.shadowBlur = 0;
    ctx.fillStyle = '#e0f7fa';
    ctx.font = '700 20px "Noto Sans TC", sans-serif';
    ctx.fillText(
      isVictory
        ? '真正的高手，動口不動手！Boss 已擊破！'
        : '嘴砲能量耗盡 — 再來一局雪恥！',
      ARENA_WIDTH / 2,
      ARENA_HEIGHT / 2 + 24
    );
    ctx.restore();
  }
}
