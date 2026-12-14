export interface SpringConfig {
  stiffness: number;
  damping: number;
}

const MAX_STEP = 1 / 120;

export class Spring {
  value: number;
  velocity = 0;
  private config: SpringConfig;

  constructor(value: number, config: SpringConfig) {
    this.value = value;
    this.config = config;
  }

  /** Changes how the spring moves from now on. Its value and velocity carry over. */
  configure(config: SpringConfig): void {
    this.config = config;
  }

  advance(target: number, dt: number): number {
    if (this.value === target && this.velocity === 0) return this.value;
    return this.step(target, dt);
  }

  step(target: number, dt: number): number {
    const { stiffness, damping } = this.config;
    let left = dt;
    while (left > 0) {
      const h = Math.min(left, MAX_STEP);
      this.velocity += (-stiffness * (this.value - target) - damping * this.velocity) * h;
      this.value += this.velocity * h;
      left -= h;
    }
    return this.value;
  }

  settle(target: number): void {
    this.value = target;
    this.velocity = 0;
  }
}
