export interface FrameTask {
  due: (now: number, running: number) => boolean;
  read?(now: number): void;
  write(now: number): void;
}

const CROWD = 40;
const CROWD_SIZE = 64;

interface WebSchedule {
  readonly parity: 0 | 1;
  readonly size: () => number;
  last: number;
}

const webSchedules = new WeakMap<FrameTask["due"], WebSchedule>();

function bucketSlot(now: number, crowd: boolean, bucket: number): number {
  const smallFps = crowd ? 15 : 30;
  const fps = bucket >= 2 ? 60 : smallFps;
  const phase = bucket & 1 ? 0.75 : 0.25;
  const offset = crowd ? phase : 0.5;
  return Math.floor((now * fps) / 1000 + offset);
}

function scheduleBucket(schedule: WebSchedule): number {
  return (schedule.size() > CROWD_SIZE ? 2 : 0) | schedule.parity;
}

function moveToPending(
  task: FrameTask,
  bucketIndex: number,
  schedule: WebSchedule,
  lastSlot: number,
): void {
  buckets[bucketIndex]!.delete(task);
  taskBucket.delete(task);
  schedule.last = lastSlot;
  pending.add(task);
}

export function webFrameSchedule(seed: number, size: () => number): FrameTask["due"] {
  // Pace by elapsed time rather than monitor refresh rate. Spread crowds across two
  // paint slots, and skip missed slots instead of replaying them after a stall.
  const schedule: WebSchedule = {
    parity: seed % 2 ? 1 : 0,
    size,
    last: 0,
  };
  const due: FrameTask["due"] = (now, running) => {
    const crowd = running > CROWD;
    const bucket = scheduleBucket(schedule);
    const slot = bucketSlot(now, crowd, bucket);
    if (slot === schedule.last) return false;
    schedule.last = slot;
    return true;
  };
  webSchedules.set(due, schedule);
  return due;
}

const tasks = new Set<FrameTask>();
const buckets: [Set<FrameTask>, Set<FrameTask>, Set<FrameTask>, Set<FrameTask>] = [
  new Set(),
  new Set(),
  new Set(),
  new Set(),
];
const bucketLastSlot: [number, number, number, number] = [0, 0, 0, 0];
const taskBucket = new Map<FrameTask, number>();
const pending = new Set<FrameTask>();
const customTasks = new Set<FrameTask>();
const due: FrameTask[] = [];
let handle = 0;
let averageCost = 0;

function loop(now: number) {
  const current = handle;
  const start = performance.now();
  const running = tasks.size;
  const crowd = running > CROWD;
  let errors: unknown[] | undefined;

  for (let b = 0; b < 4; b++) {
    const bucket = buckets[b]!;
    if (bucket.size === 0) continue;
    const slot = bucketSlot(now, crowd, b);
    const prevSlot = bucketLastSlot[b]!;
    if (slot === prevSlot) continue;
    bucketLastSlot[b] = slot;
    for (const task of bucket) {
      const schedule = webSchedules.get(task.due)!;
      let actual: number;
      try {
        actual = scheduleBucket(schedule);
      } catch (error) {
        moveToPending(task, b, schedule, prevSlot);
        (errors ??= []).push(error);
        continue;
      }
      if (actual === b) {
        due.push(task);
      } else {
        moveToPending(task, b, schedule, prevSlot);
      }
    }
  }

  if (pending.size > 0) {
    const items = Array.from(pending);
    pending.clear();
    for (let i = 0; i < items.length; i++) {
      const task = items[i]!;
      const schedule = webSchedules.get(task.due)!;
      let b: number;
      try {
        b = scheduleBucket(schedule);
      } catch (error) {
        pending.add(task);
        (errors ??= []).push(error);
        continue;
      }
      const slot = bucketSlot(now, crowd, b);
      if (slot !== schedule.last) {
        schedule.last = slot;
        due.push(task);
      }
      const bucket = buckets[b]!;
      if (bucket.size === 0) bucketLastSlot[b] = slot;
      bucket.add(task);
      taskBucket.set(task, b);
    }
  }

  if (customTasks.size > 0) {
    for (const task of customTasks) {
      try {
        if (task.due(now, running)) due.push(task);
      } catch (error) {
        (errors ??= []).push(error);
      }
    }
  }

  if (due.length > 0) {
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
    due.length = ready;
    for (let i = 0; i < due.length; i++) {
      try {
        due[i]!.write(now);
      } catch (error) {
        (errors ??= []).push(error);
      }
    }
    // The loop may stop here. Don't retain the last frame's controllers and SVG nodes.
    due.length = 0;
  }

  averageCost += (performance.now() - start - averageCost) * 0.05;
  if (handle === current) handle = tasks.size > 0 ? requestAnimationFrame(loop) : 0;
  if (errors) {
    if (errors.length === 1) throw errors[0];
    throw new AggregateError(errors, "Frame tasks failed");
  }
}

export function syncFrameSchedule(task: FrameTask): void {
  const current = taskBucket.get(task);
  if (current === undefined) return;
  const schedule = webSchedules.get(task.due);
  if (!schedule) return;
  const next = scheduleBucket(schedule);
  if (next === current) return;
  moveToPending(task, current, schedule, bucketLastSlot[current]!);
}

export function subscribeFrames(task: FrameTask): () => void {
  tasks.add(task);
  if (webSchedules.has(task.due)) {
    pending.add(task);
  } else {
    customTasks.add(task);
  }
  if (!handle) handle = requestAnimationFrame(loop);
  return () => {
    tasks.delete(task);
    pending.delete(task);
    const bucket = taskBucket.get(task);
    if (bucket !== undefined) {
      buckets[bucket]!.delete(task);
      taskBucket.delete(task);
      const schedule = webSchedules.get(task.due);
      if (schedule) schedule.last = bucketLastSlot[bucket]!;
    } else {
      customTasks.delete(task);
    }
    if (tasks.size === 0 && handle) {
      cancelAnimationFrame(handle);
      handle = 0;
    }
  };
}

export function frameStats() {
  return { cost: averageCost, running: tasks.size };
}
