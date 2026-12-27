export interface FrameTask {
  due(now: number, running: number): boolean;
  read?(now: number): void;
  write(now: number): void;
}

const CROWD = 40;
const CROWD_SIZE = 64;

export function webFrameSchedule(seed: number, size: () => number): FrameTask["due"] {
  // Pace by elapsed time rather than monitor refresh rate. Spread crowds across two
  // paint slots, and skip missed slots instead of replaying them after a stall.
  const phase = seed % 2 ? 0.75 : 0.25;
  let last = 0;
  return (now, running) => {
    const crowd = running > CROWD;
    const smallFps = crowd ? 15 : 30;
    const fps = size() > CROWD_SIZE ? 60 : smallFps;
    const slot = Math.floor((now * fps) / 1000 + (crowd ? phase : 0.5));
    if (slot === last) return false;
    last = slot;
    return true;
  };
}

const tasks = new Set<FrameTask>();
const due: FrameTask[] = [];
let handle = 0;
let averageCost = 0;

function loop(now: number) {
  const current = handle;
  const start = performance.now();
  const errors: unknown[] = [];
  for (const task of tasks) {
    try {
      if (task.due(now, tasks.size)) due.push(task);
    } catch (error) {
      errors.push(error);
    }
  }
  let ready = 0;
  for (const task of due) {
    try {
      task.read?.(now);
      due[ready++] = task;
    } catch (error) {
      errors.push(error);
    }
  }
  due.length = ready;
  for (const task of due) {
    try {
      task.write(now);
    } catch (error) {
      errors.push(error);
    }
  }
  // The loop may stop here. Don't retain the last frame's controllers and SVG nodes.
  due.length = 0;
  averageCost += (performance.now() - start - averageCost) * 0.05;
  if (handle === current) handle = tasks.size > 0 ? requestAnimationFrame(loop) : 0;
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, "Frame tasks failed");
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
