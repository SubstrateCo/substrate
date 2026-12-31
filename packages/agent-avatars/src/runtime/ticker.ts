export interface FrameTask {
  due: (now: number, running: number) => boolean;
  read?(now: number): void;
  write(now: number): void;
}

const CROWD = 40;
const CROWD_SIZE = 64;

const resets = new WeakMap<FrameTask["due"], () => void>();

export function webFrameSchedule(seed: number, size: () => number): FrameTask["due"] {
  // Pace by elapsed time rather than monitor refresh rate. Spread crowds across two
  // paint slots, and skip missed slots instead of replaying them after a stall.
  const phase = seed % 2 ? 0.75 : 0.25;
  let last = 0;
  let large: boolean | undefined;
  const due: FrameTask["due"] = (now, running) => {
    large ??= size() > CROWD_SIZE;
    const crowd = running > CROWD;
    const smallFps = crowd ? 15 : 30;
    const fps = large ? 60 : smallFps;
    const slot = Math.floor((now * fps) / 1000 + (crowd ? phase : 0.5));
    if (slot === last) return false;
    last = slot;
    return true;
  };
  resets.set(due, () => {
    large = undefined;
  });
  return due;
}

const tasks = new Set<FrameTask>();
const due: FrameTask[] = [];
let handle = 0;
let averageCost = 0;

function loop(now: number) {
  const current = handle;
  const start = performance.now();
  const running = tasks.size;
  let errors: unknown[] | undefined;

  for (const task of tasks) {
    try {
      if (task.due(now, running)) due.push(task);
    } catch (error) {
      (errors ??= []).push(error);
    }
  }

  let ready = 0;
  for (let i = 0; i < due.length; i++) {
    const task = due[i]!;
    try {
      task.read?.(now);
      due[ready++] = task;
    } catch (error) {
      (errors ??= []).push(error);
    }
  }
  for (let i = 0; i < ready; i++) {
    try {
      due[i]!.write(now);
    } catch (error) {
      (errors ??= []).push(error);
    }
  }
  // The loop may stop here. Don't retain the last frame's controllers and SVG nodes.
  due.length = 0;

  averageCost += (performance.now() - start - averageCost) * 0.05;
  if (handle === current) handle = tasks.size > 0 ? requestAnimationFrame(loop) : 0;
  if (errors) {
    throw errors.length === 1 ? errors[0] : new AggregateError(errors, "Frame tasks failed");
  }
}

export function syncFrameSchedule(task: FrameTask): void {
  resets.get(task.due)?.();
}

export function subscribeFrames(task: FrameTask): () => void {
  tasks.add(task);
  if (!handle) handle = requestAnimationFrame(loop);
  return () => {
    tasks.delete(task);
    if (tasks.size === 0 && handle) {
      cancelAnimationFrame(handle);
      handle = 0;
    }
  };
}

export function frameStats() {
  return { cost: averageCost, running: tasks.size };
}
