import {
  memo,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent,
  type Ref,
} from "react";

import { hashSeed } from "../config/generate.ts";
import {
  AMBIENT_LEVELS,
  MOODS,
  WORLDS,
  type AmbientLevel,
  type Gesture,
  type Mood,
  type World,
} from "../config/presets.ts";
import {
  resolveConfig,
  resolvePalette,
  type AvatarConfig,
  type Palette,
} from "../config/resolve.ts";
import { AvatarController, type ControllerInput, type Environment } from "../motion/controller.ts";
import { VIEW_BOX } from "../motion/frame/frame.ts";
import { acquirePageSignals, pageSignals } from "../runtime/page-signals.ts";
import {
  subscribeFrames,
  syncFrameSchedule,
  webFrameSchedule,
  type FrameTask,
} from "../runtime/ticker.ts";
import { observeVisibility, type Visibility } from "../runtime/visibility.ts";
import { collectNodes, FrameWriter } from "./frame-writer.ts";
import { hasLookTarget, readLook, type LookOptions, type LookTarget } from "./look.ts";

export interface AgentAvatarHandle {
  /** Plays a gesture once, on top of the mood. */
  play(gesture: Gesture): void;
  /** Reacts as if poked in the middle. */
  poke(): void;
}

export interface AgentAvatarProps extends Partial<AvatarConfig> {
  mood?: Mood;
  /** `floor` stands it on a surface with a shadow; `space` floats it in 3D. */
  world?: World;
  /** Unprompted actions: `lively` spins and flies, `subtle` only winks and glances, `off` none. */
  ambient?: AmbientLevel;
  /** Width and height in px. */
  size?: number;
  /** `false` holds a still pose. Reduced motion does the same. */
  animated?: boolean;
  /** Hovering gets its attention, a poke squashes it, and stroking makes it happy. */
  interactive?: boolean;
  /** While waiting, ms of page inactivity before it gets drowsy. 0 never sleeps. */
  sleepAfter?: number;
  /** Ms it stays drowsy before it falls asleep. */
  drowsyFor?: number;
  /** Follow the pointer within this many px (`true` is 240). */
  followPointer?: boolean | number;
  /** Look at whatever has keyboard focus until the pointer moves. */
  followFocus?: boolean;
  /** Look at an element or viewport point. Wins over the pointer and focus. */
  lookAt?: LookTarget | null;
  /** Chatter as if talking, for example while a reply streams in. */
  speaking?: boolean;
  /** Speech loudness from 0 to 1, for example from text-to-speech audio. */
  level?: number;
  /** A thin edge for dark backgrounds: `true` or any CSS colour. */
  outline?: boolean | string;
  /** Accessible name. Without it the avatar is decorative. */
  label?: string;
  /** Desynchronises blinks and glances. Defaults to a per-instance id. */
  seed?: string | number;
  className?: string;
  style?: CSSProperties;
  ref?: Ref<AgentAvatarHandle>;
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

let reducedMotionQuery: MediaQueryList | null = null;
const reducedMotionListeners = new Set<() => void>();
const reducedMotionList = () => (reducedMotionQuery ??= window.matchMedia(REDUCED_MOTION));

function notifyReducedMotion() {
  for (const listener of reducedMotionListeners) listener();
}

function subscribeReducedMotion(onChange: () => void) {
  if (reducedMotionListeners.size === 0) {
    reducedMotionList().addEventListener("change", notifyReducedMotion);
  }
  reducedMotionListeners.add(onChange);
  return () => {
    reducedMotionListeners.delete(onChange);
    if (reducedMotionListeners.size === 0 && reducedMotionQuery) {
      reducedMotionQuery.removeEventListener("change", notifyReducedMotion);
      reducedMotionQuery = null;
    }
  };
}

const prefersReducedMotion = () => reducedMotionList().matches;
const noReducedMotion = () => false;

const MOOD_SET: ReadonlySet<Mood> = new Set(MOODS);
const WORLD_SET: ReadonlySet<World> = new Set(WORLDS);
const AMBIENT_LEVEL_SET: ReadonlySet<AmbientLevel> = new Set(AMBIENT_LEVELS);
const OUTLINE_WIDTH = 1.2;

interface LiveOptions extends LookOptions {
  input: ControllerInput;
  palette: Palette;
  outline: string | null;
  live: boolean;
  size: number;
  seed: string | number;
}

function createRuntime(svg: SVGSVGElement, options: () => LiveOptions) {
  const seed = hashSeed(options().seed);
  const now = performance.now();
  let current = options().input;
  const controller = new AvatarController(seed, current, now);
  const writer = new FrameWriter(collectNodes(svg));
  const env: Environment = { lastActivity: now, look: null };
  const lookOut = { x: 0, y: 0 };
  let unsubscribe: (() => void) | undefined;
  let releaseSignals: (() => void) | undefined;
  let dirty = false;

  const read = (time: number) => {
    env.look = readLook(svg, options(), time, lookOut);
  };

  const task: FrameTask = {
    due: webFrameSchedule(seed, () => options().size),
    write: (time) => {
      if (releaseSignals) env.lastActivity = pageSignals().lastActivity;
      const { palette, outline, size } = options();
      writer.write(controller.frame(time, env, size), palette, outline);
      dirty = false;
    },
  };

  function dispose() {
    unsubscribe?.();
    unsubscribe = undefined;
    svg.removeAttribute("data-avatar-running");
    releaseSignals?.();
    releaseSignals = undefined;
  }

  function pause() {
    if (!unsubscribe) return;
    dispose();
    // Freeze animation time without rewriting the SVG on blur or minimize.
    controller.pause(performance.now());
    env.look = null;
  }

  function refresh(focused: boolean) {
    const o = options();
    const running = focused && o.live;
    const wasRunning = unsubscribe !== undefined;
    if (!running) pause();
    const time = performance.now();
    if (current !== o.input) {
      current = o.input;
      controller.update(current, time);
      dirty = true;
    }
    const tracksLook = hasLookTarget(o);
    task.read = tracksLook ? read : undefined;
    if (!tracksLook) env.look = null;
    if (running && (current.sleepAfter > 0 || tracksLook)) {
      releaseSignals ??= acquirePageSignals();
      env.lastActivity = pageSignals().lastActivity;
    } else {
      releaseSignals?.();
      releaseSignals = undefined;
    }
    if (!unsubscribe && (!wasRunning || dirty || !writer.matchesAppearance(o.palette, o.outline))) {
      writer.write(controller.still(time, env), o.palette, o.outline);
      dirty = false;
    }
    if (running) {
      if (!unsubscribe) {
        unsubscribe = subscribeFrames(task);
        // Script-driven SVG motion is invisible to document.getAnimations().
        svg.setAttribute("data-avatar-running", "");
      } else {
        syncFrameSchedule(task);
      }
    }
  }

  return { controller, refresh, pause, dispose };
}

function localPoint(event: PointerEvent<HTMLElement>) {
  const rect = event.currentTarget.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
    y: ((event.clientY - rect.top) / rect.height) * 2 - 1,
  };
}

const DEFAULT_OUTLINE = "var(--agent-avatar-outline, rgba(255, 255, 255, 0.32))";
const NO_POINTER_HANDLERS = {};

function AgentAvatarView(props: AgentAvatarProps) {
  const {
    body,
    color,
    eyes,
    eyeColor,
    mood = "waiting",
    world = "floor",
    ambient = "lively",
    size = 32,
    animated = true,
    interactive = false,
    sleepAfter = 0,
    drowsyFor = 8000,
    followPointer = false,
    followFocus = false,
    lookAt = null,
    speaking = false,
    level,
    outline = false,
    label,
    seed,
    className,
    style,
    ref,
  } = props;
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    prefersReducedMotion,
    noReducedMotion,
  );
  const config = useMemo(
    () => resolveConfig({ body, color, eyes, eyeColor }),
    [body, color, eyes, eyeColor],
  );
  const { color: resolvedColor, eyeColor: resolvedEyeColor } = config;
  const palette = useMemo(
    () => resolvePalette({ color: resolvedColor, eyeColor: resolvedEyeColor }),
    [resolvedColor, resolvedEyeColor],
  );
  const input = useMemo<ControllerInput>(
    () => ({
      mood: MOOD_SET.has(mood) ? mood : "waiting",
      body: config.body,
      eyes: config.eyes,
      world: WORLD_SET.has(world) ? world : "floor",
      ambient: AMBIENT_LEVEL_SET.has(ambient) ? ambient : "lively",
      sleepAfter,
      drowsyFor,
      speaking,
      level: level ?? null,
    }),
    [mood, config.body, config.eyes, world, ambient, sleepAfter, drowsyFor, speaking, level],
  );
  const defaultSeed = useId();
  const resolvedSeed = seed ?? `agent-avatar-${defaultSeed.replace(/[^\w-]/g, "")}`;
  const live = animated && !reducedMotion;
  const outlineColor = outline === true ? DEFAULT_OUTLINE : outline || null;
  const liveOptions = useMemo<LiveOptions>(
    () => ({
      input,
      palette,
      outline: outlineColor,
      live,
      size,
      seed: resolvedSeed,
      lookAt,
      followPointer,
      followFocus,
    }),
    [input, palette, outlineColor, live, size, resolvedSeed, lookAt, followPointer, followFocus],
  );

  const svgRef = useRef<SVGSVGElement>(null);
  const controllerRef = useRef<AvatarController | null>(null);
  const refreshRef = useRef<(() => void) | null>(null);
  const optionsRef = useRef(liveOptions);

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    let visibility: Visibility = "hidden";
    let runtime: ReturnType<typeof createRuntime> | undefined;
    const refresh = () => {
      if (visibility === "hidden") {
        runtime?.pause();
        return;
      }
      runtime ??= createRuntime(svg, () => optionsRef.current);
      controllerRef.current = runtime.controller;
      runtime.refresh(visibility === "live");
    };
    refreshRef.current = refresh;

    const unobserve = observeVisibility(svg, (next) => {
      if (visibility === next) return;
      visibility = next;
      refresh();
    });
    return () => {
      unobserve();
      runtime?.dispose();
      controllerRef.current = null;
      refreshRef.current = null;
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      play: (gesture) => controllerRef.current?.play(gesture, performance.now()),
      poke: () => controllerRef.current?.poke(0, 0, performance.now()),
    }),
    [],
  );

  useLayoutEffect(() => {
    optionsRef.current = liveOptions;
    refreshRef.current?.();
  }, [liveOptions]);

  const pointerHandlers = interactive
    ? {
        onPointerMove: (event: PointerEvent<HTMLSpanElement>) =>
          controllerRef.current?.setHover(localPoint(event), performance.now()),
        onPointerLeave: () => controllerRef.current?.setHover(null, performance.now()),
        onPointerDown: (event: PointerEvent<HTMLSpanElement>) => {
          const point = localPoint(event);
          controllerRef.current?.poke(point.x, point.y, performance.now());
        },
      }
    : NO_POINTER_HANDLERS;

  return (
    <span
      className={className}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{
        display: "inline-block",
        width: size,
        height: size,
        flexShrink: 0,
        lineHeight: 0,
        contain: "layout style",
        cursor: interactive ? "pointer" : undefined,
        touchAction: interactive ? "manipulation" : undefined,
        userSelect: "none",
        ...style,
      }}
      {...pointerHandlers}
    >
      <svg
        ref={svgRef}
        viewBox={VIEW_BOX}
        width={size}
        height={size}
        style={{ display: "block", overflow: "visible", width: size, height: size }}
      >
        <g data-part="group">
          <path
            data-part="body"
            fill={palette.body}
            strokeWidth={OUTLINE_WIDTH}
            vectorEffect="non-scaling-stroke"
          />
          <path data-part="eye" strokeLinecap="round" strokeLinejoin="round" />
          <path data-part="eye" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </svg>
    </span>
  );
}

export const AgentAvatar = memo(AgentAvatarView);
