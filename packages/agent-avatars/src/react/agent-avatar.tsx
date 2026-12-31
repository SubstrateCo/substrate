import {
  memo,
  useId,
  useImperativeHandle,
  useLayoutEffect,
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
import { VIEW_BOX } from "../motion/frame.ts";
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

let reducedMotionQuery: MediaQueryList | null = null;
const reducedMotionListeners = new Set<() => void>();
const notifyReducedMotion = () => reducedMotionListeners.forEach((fn) => fn());
const reducedMotionList = () =>
  (reducedMotionQuery ??= window.matchMedia("(prefers-reduced-motion: reduce)"));

function subscribeReducedMotion(onChange: () => void) {
  if (!reducedMotionListeners.size)
    reducedMotionList().addEventListener("change", notifyReducedMotion);
  reducedMotionListeners.add(onChange);
  return () => {
    reducedMotionListeners.delete(onChange);
    if (!reducedMotionListeners.size && reducedMotionQuery) {
      reducedMotionQuery.removeEventListener("change", notifyReducedMotion);
      reducedMotionQuery = null;
    }
  };
}

const DEFAULT_OUTLINE = "var(--agent-avatar-outline, rgba(255, 255, 255, 0.32))";
const pick = <T,>(value: T | undefined, valid: readonly T[], fallback: T) =>
  value !== undefined && valid.includes(value) ? value : fallback;
const inputKey = (i: ControllerInput) =>
  `${i.mood}|${i.body}|${i.eyes}|${i.world}|${i.ambient}|${i.sleepAfter}|${i.drowsyFor}|${i.speaking}|${i.level}`;

interface LiveOptions extends LookOptions {
  input: ControllerInput;
  palette: Palette;
  outline: string | null;
  live: boolean;
  size: number;
  seed: string | number;
}

function mountAvatar(svg: SVGSVGElement, options: () => LiveOptions) {
  let visibility: Visibility = "hidden";
  let controller: AvatarController | undefined;
  let writer: FrameWriter | undefined;
  let env: Environment;
  let current: ControllerInput;
  let currentKey = "";
  let task: FrameTask;
  const lookOut = { x: 0, y: 0 };
  const read = (t: number) => {
    env.look = readLook(svg, options(), t, lookOut);
  };
  let unsubscribe: (() => void) | undefined;
  let releaseSignals: (() => void) | undefined;
  let dirty = false;

  const stop = (freeze: boolean) => {
    if (freeze && !unsubscribe) return;
    unsubscribe?.();
    unsubscribe = undefined;
    svg.removeAttribute("data-avatar-running");
    releaseSignals?.();
    releaseSignals = undefined;
    if (freeze && controller) {
      // Freeze animation time without rewriting the SVG on blur or minimize.
      controller.pause(performance.now());
      env.look = null;
    }
  };

  const refresh = () => {
    if (visibility === "hidden") return stop(true);
    const o = options();
    const time = performance.now();
    if (!controller) {
      const seed = hashSeed(o.seed);
      current = o.input;
      currentKey = inputKey(current);
      const ctrl = (controller = new AvatarController(seed, current, time));
      const draw = (writer = new FrameWriter(collectNodes(svg)));
      env = { lastActivity: time, look: null };
      task = {
        due: webFrameSchedule(seed, () => options().size),
        write: (t) => {
          if (releaseSignals) env.lastActivity = pageSignals().lastActivity;
          const { palette, outline, size } = options();
          draw.write(ctrl.frame(t, env, size), palette, outline);
          dirty = false;
        },
      };
    }
    const running = visibility === "live" && o.live;
    if (!running) stop(true);
    if (o.input !== current) {
      current = o.input;
      const nextKey = inputKey(current);
      if (nextKey !== currentKey) {
        currentKey = nextKey;
        controller.update(current, time);
        dirty = true;
      }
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
    if (!unsubscribe && (dirty || !writer!.matchesAppearance(o.palette, o.outline))) {
      writer!.write(controller.still(time, env), o.palette, o.outline);
      dirty = false;
    }
    if (running && !unsubscribe) {
      unsubscribe = subscribeFrames(task);
      // Script-driven SVG motion is invisible to document.getAnimations().
      svg.setAttribute("data-avatar-running", "");
    } else if (running) {
      syncFrameSchedule(task);
    }
  };

  const unobserve = observeVisibility(svg, (next) => {
    if (visibility === next) return;
    visibility = next;
    refresh();
  });

  return {
    get controller() {
      return controller;
    },
    refresh,
    dispose: () => {
      unobserve();
      stop(false);
    },
  };
}

function AgentAvatarView(props: AgentAvatarProps) {
  const { size = 32, interactive = false, label, className, style, ref } = props;
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    () => reducedMotionList().matches,
    () => false,
  );
  const config = resolveConfig(props);
  const palette = resolvePalette(config);
  const defaultSeed = useId();
  const liveOptions: LiveOptions = {
    input: {
      mood: pick(props.mood, MOODS, "waiting"),
      body: config.body,
      eyes: config.eyes,
      world: pick(props.world, WORLDS, "floor"),
      ambient: pick(props.ambient, AMBIENT_LEVELS, "lively"),
      sleepAfter: props.sleepAfter ?? 0,
      drowsyFor: props.drowsyFor ?? 8000,
      speaking: props.speaking ?? false,
      level: props.level ?? null,
    },
    palette,
    outline: props.outline === true ? DEFAULT_OUTLINE : props.outline || null,
    live: (props.animated ?? true) && !reducedMotion,
    size,
    seed: props.seed ?? `agent-avatar-${defaultSeed.replace(/[^\w-]/g, "")}`,
    lookAt: props.lookAt ?? null,
    followPointer: props.followPointer ?? false,
    followFocus: props.followFocus ?? false,
  };

  const svgRef = useRef<SVGSVGElement>(null);
  const runtimeRef = useRef<{ options: LiveOptions; mounted?: ReturnType<typeof mountAvatar> }>({
    options: liveOptions,
  });

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const state = runtimeRef.current;
    const mounted = mountAvatar(svg, () => state.options);
    state.mounted = mounted;
    return () => {
      mounted.dispose();
      state.mounted = undefined;
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      play: (gesture) => runtimeRef.current.mounted?.controller?.play(gesture, performance.now()),
      poke: () => runtimeRef.current.mounted?.controller?.poke(0, 0, performance.now()),
    }),
    [],
  );

  useLayoutEffect(() => {
    if (runtimeRef.current.options === liveOptions) return;
    runtimeRef.current.options = liveOptions;
    runtimeRef.current.mounted?.refresh();
  });

  const onPointer = (e: PointerEvent<HTMLSpanElement>) => {
    const ctrl = runtimeRef.current.mounted?.controller;
    if (!ctrl) return;
    if (e.type === "pointerleave") return ctrl.setHover(null, performance.now());
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 2 - 1;
    const y = ((e.clientY - r.top) / r.height) * 2 - 1;
    if (e.type === "pointerdown") ctrl.poke(x, y, performance.now());
    else ctrl.setHover({ x, y }, performance.now());
  };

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
      onPointerMove={interactive ? onPointer : undefined}
      onPointerLeave={interactive ? onPointer : undefined}
      onPointerDown={interactive ? onPointer : undefined}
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
            strokeWidth={1.2}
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
