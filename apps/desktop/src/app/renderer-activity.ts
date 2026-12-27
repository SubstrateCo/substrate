type FrameType = "long-animation-frame" | "longtask";

function inputAge(now: number, lastInput?: number) {
  if (lastInput === undefined) return "none";
  const age = now - lastInput;
  if (age < 10_000) return "<10s";
  return age < 60_000 ? "<1m" : "1m+";
}

// Page-lifetime counters: no frame loop, input contents, or script attribution.
export function trackRendererActivity(options: {
  window: Pick<Window, "addEventListener">;
  document: Pick<Document, "addEventListener" | "visibilityState" | "hasFocus">;
  now: () => number;
  observe: (type: FrameType, record: (duration: number) => void) => boolean;
}) {
  let lastInput: number | undefined;
  function input(event: Event) {
    if (event.isTrusted) lastInput = options.now();
  }
  for (const event of ["keydown", "pointerdown", "wheel"])
    options.window.addEventListener(event, input, { capture: true, passive: true });

  let documentChanges = 0;
  const changed = () => {
    documentChanges++;
  };
  options.window.addEventListener("focus", changed);
  options.window.addEventListener("blur", changed);
  options.document.addEventListener("visibilitychange", changed);

  let longFrames = 0;
  let longFrameMs = 0;
  const framesSupported = options.observe("long-animation-frame", (duration) => {
    longFrames++;
    longFrameMs += duration;
  });
  let longTasks = 0;
  let longTaskMs = 0;
  const tasksSupported = options.observe("longtask", (duration) => {
    longTasks++;
    longTaskMs += duration;
  });
  return () => {
    const now = options.now();
    return {
      pageAgeMs: Math.round(now),
      inputAge: inputAge(now, lastInput),
      documentVisible: options.document.visibilityState === "visible",
      documentFocused: options.document.hasFocus(),
      documentChanges,
      longFrames: framesSupported ? longFrames : undefined,
      longFrameMs: framesSupported ? Math.round(longFrameMs) : undefined,
      longTasks: tasksSupported ? longTasks : undefined,
      longTaskMs: tasksSupported ? Math.round(longTaskMs) : undefined,
    };
  };
}
