import {
  memo,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent,
  type Ref,
} from "react";

import { hashSeed } from "../config/generate.ts";
import type { AmbientLevel, Mood, World } from "../config/presets.ts";
import { type AvatarConfig, type Palette } from "../config/resolve.ts";
import { AvatarController, type ControllerInput, type Environment } from "../motion/controller.ts";
import { VIEW_BOX } from "../motion/frame/frame.ts";
import {
  useAvatarModel,
  useAvatarHandle,
  useLiveRefs,
  type AgentAvatarHandle,
} from "../render/hooks.ts";
import { LAYERS } from "../render/paint.ts";
import { acquirePageSignals, pageSignals } from "../runtime/page-signals.ts";
import { subscribeFrames, webFrameSchedule, type FrameTask } from "../runtime/ticker.ts";
import { observeVisibility, type Visibility } from "../runtime/visibility.ts";
import { collectNodes, FrameWriter } from "./frame-writer.ts";
import { readLook, type LookOptions, type LookTarget } from "./look.ts";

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
const reducedMotionList = () => (reducedMotionQuery ??= window.matchMedia(REDUCED_MOTION));

function subscribeReducedMotion(onChange: () => void) {
  const query = reducedMotionList();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const prefersReducedMotion = () => reducedMotionList().matches;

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
  let unsubscribe: (() => void) | undefined;
  let releaseSignals: (() => void) | undefined;

  const task: FrameTask = {
    due: webFrameSchedule(seed, () => options().size),
    read: () => {
      env.look = readLook(svg, options());
    },
    write: (time) => {
      if (releaseSignals) env.lastActivity = pageSignals().lastActivity;
      const { palette, outline } = options();
      writer.write(controller.frame(time, env), palette, outline);
    },
  };

  function dispose() {
    unsubscribe?.();
    unsubscribe = undefined;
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
    if (!running) pause();
    const time = performance.now();
    if (current !== o.input) {
      current = o.input;
      controller.update(current, time);
    }
    if (running && (current.sleepAfter > 0 || o.followFocus || o.followPointer || o.lookAt)) {
      releaseSignals ??= acquirePageSignals();
      env.lastActivity = pageSignals().lastActivity;
    } else {
      releaseSignals?.();
      releaseSignals = undefined;
    }
    if (!unsubscribe) {
      writer.write(controller.still(time, env), o.palette, o.outline);
    }
    if (running) unsubscribe ??= subscribeFrames(task);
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

function AgentAvatarView(props: AgentAvatarProps) {
  const {
    size = 32,
    interactive = false,
    followPointer = false,
    followFocus = false,
    lookAt = null,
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
    () => false,
  );
  const model = useAvatarModel(props, reducedMotion);
  const { palette, input, id, live } = model;
  const outlineColor = outline === true ? DEFAULT_OUTLINE : outline || null;

  const svgRef = useRef<SVGSVGElement>(null);
  const { controllerRef, refreshRef, optionsRef } = useLiveRefs<LiveOptions>({
    input,
    palette,
    outline: outlineColor,
    live,
    size,
    seed: seed ?? id,
    lookAt,
    followPointer,
    followFocus,
  });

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
      runtime ??= createRuntime(svg, () => optionsRef.current!);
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
  }, [id, controllerRef, refreshRef, optionsRef]);

  useAvatarHandle(ref, controllerRef);
  useLayoutEffect(() => {
    refreshRef.current?.();
  }, [refreshRef, input, live, palette, outlineColor, followFocus, followPointer, lookAt]);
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
    : {};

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
            fill={palette.from}
            strokeWidth={LAYERS.outlineWidth}
            vectorEffect="non-scaling-stroke"
          />
          {[0, 1].map((i) => (
            <path key={`eye-${i}`} data-part="eye" strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </g>
        {[0, 1, 2].map((i) => (
          <path
            key={`particle-${i}`}
            data-part="particle"
            opacity={0}
            strokeWidth={LAYERS.particleStrokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>
    </span>
  );
}

export const AgentAvatar = memo(AgentAvatarView);
