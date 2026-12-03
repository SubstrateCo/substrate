/** Owns only settings-test resources. Never stop a meeting's tracks. */
export class MediaTestSession {
  private generation = 0;
  private cleanup: (() => void)[] = [];

  stop() {
    this.generation++;
    for (const dispose of this.cleanup.splice(0)) dispose();
  }

  begin() {
    this.stop();
    const generation = this.generation;
    return {
      current: () => generation === this.generation,
      own: (dispose: () => void) => {
        if (generation === this.generation) this.cleanup.push(dispose);
        else dispose();
      },
    };
  }
}
