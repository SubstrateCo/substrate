/** Safari shrinks the visual viewport for its keyboard, but leaves 100dvh unchanged. */
export function phoneViewport(shell: HTMLElement | null) {
  if (!shell) return;
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement.style;
  const reset = () => {
    shell.style.removeProperty("--app-height");
    shell.style.removeProperty("padding-top");
    root.removeProperty("--phone-keyboard");
    root.removeProperty("--phone-dialog-height");
  };
  const sync = () => {
    // Do not counteract pinch zoom or browsers that resize the layout themselves.
    const gap = window.innerHeight - viewport.height;
    if (viewport.scale !== 1 || gap < 100) {
      reset();
      return;
    }
    const top = Math.max(0, viewport.offsetTop);
    shell.style.setProperty("--app-height", `${viewport.height + top}px`);
    shell.style.paddingTop = `${top}px`;
    root.setProperty("--phone-keyboard", `${Math.max(0, gap - top)}px`);
    root.setProperty("--phone-dialog-height", `${viewport.height}px`);
  };
  sync();
  viewport.addEventListener("resize", sync);
  viewport.addEventListener("scroll", sync);
  window.addEventListener("resize", sync);
  window.addEventListener("pageshow", sync);
  document.addEventListener("visibilitychange", sync);
  return () => {
    viewport.removeEventListener("resize", sync);
    viewport.removeEventListener("scroll", sync);
    window.removeEventListener("resize", sync);
    window.removeEventListener("pageshow", sync);
    document.removeEventListener("visibilitychange", sync);
    reset();
  };
}
