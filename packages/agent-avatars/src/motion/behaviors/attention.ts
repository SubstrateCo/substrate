import type { MotionParams } from "../gestures/gestures.ts";

interface AttentionInput {
  point: MotionParams | null;
  now: number;
  hover: boolean;
  lastActivity: number;
  still?: boolean;
}

export class Attention {
  private fixation: MotionParams | null = null;
  private head: MotionParams = { x: 0, y: 0 };
  private headDue: number | null = null;
  private nextAversion = Infinity;
  private aversion: { start: number; duration: number; x: number; y: number } | null = null;
  private lastActivity = -Infinity;
  private hovered = false;

  constructor(private readonly random: () => number) {}

  get active(): boolean {
    return this.fixation !== null;
  }

  interact(now: number): void {
    this.aversion = null;
    this.nextAversion = now + 3000 + this.random() * 4000;
  }

  update({ point, now, hover, lastActivity, still }: AttentionInput): {
    eyes: MotionParams;
    head: MotionParams;
  } | null {
    const interaction = lastActivity > this.lastActivity || hover !== this.hovered;
    this.lastActivity = lastActivity;
    this.hovered = hover;
    if (!point) {
      this.fixation = null;
      this.head = { x: 0, y: 0 };
      this.headDue = null;
      this.aversion = null;
      this.nextAversion = Infinity;
      return null;
    }

    const distance = this.fixation
      ? Math.hypot(point.x - this.fixation.x, point.y - this.fixation.y)
      : Infinity;
    if (distance > 0.035) {
      this.fixation = { ...point };
      // A pending acquisition follows the latest target, without restarting its clock.
      if (distance > 0.25 && this.headDue === null) this.headDue = now + 110;
      this.interact(now);
    } else if (interaction) {
      this.interact(now);
    }

    const fixation = this.fixation!;
    if (still) {
      this.headDue = null;
      this.interact(now);
    }
    if (this.headDue !== null && now >= this.headDue) this.headDue = null;
    if (this.headDue === null) this.head = { ...fixation };

    if (this.aversion && now >= this.aversion.start + this.aversion.duration) this.interact(now);
    if (!hover && !still && now >= this.nextAversion) {
      this.aversion = {
        start: now,
        duration: 150 + this.random() * 200,
        x: (0.12 + this.random() * 0.06) * (this.random() < 0.5 ? -1 : 1),
        y: (this.random() - 0.5) * 0.12,
      };
      this.nextAversion = Infinity;
    }
    const aversion = this.aversion;
    const envelope = aversion
      ? Math.sin((Math.PI * (now - aversion.start)) / aversion.duration)
      : 0;
    return {
      eyes: {
        x: fixation.x + (aversion?.x ?? 0) * envelope,
        y: fixation.y + (aversion?.y ?? 0) * envelope,
      },
      head: { ...this.head },
    };
  }
}
