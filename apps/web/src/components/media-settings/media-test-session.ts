/** Owns only settings-test resources. Never stop a meeting's tracks. */
export class MediaTestSession {
  private generation = 0;
  private cleanup: (() => void)[] = [];

  stop() {
    this.generation++;
    for (const dispose of this.cleanup.splice(0)) dispose();
  }

  begin(page: EventTarget & { hidden: boolean }, stop: () => void) {
    this.stop();
    const generation = this.generation;
    const onVisibility = () => {
      if (page.hidden) stop();
    };
    page.addEventListener("visibilitychange", onVisibility);
    this.cleanup.push(() => page.removeEventListener("visibilitychange", onVisibility));
    return {
      current: () => generation === this.generation,
      own: (dispose: () => void) => {
        if (generation === this.generation) this.cleanup.push(dispose);
        else dispose();
      },
    };
  }
}
