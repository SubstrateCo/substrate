import { memo, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { View, type GestureResponderEvent } from "react-native";

import { hashSeed } from "../config/generate.ts";
import type { Palette } from "../config/resolve.ts";
import { AvatarController, type ControllerInput, type Environment } from "../motion/controller.ts";
import { VIEW_BOX, type EyeFrame, type Frame, type ParticleFrame } from "../motion/frame/frame.ts";
import { compose, rotation, scaling, translation } from "../motion/frame/matrix.ts";
import type { LumenFragment } from "../motion/lumen/lumen.ts";
import { useAvatarModel, useControllerSync, useLiveRefs } from "../render/hooks.ts";
import { LAYERS, PARTICLES } from "../render/paint.ts";
import { avatarStride, subscribeFrames, type FrameTask } from "../runtime/ticker.ts";
import { appSignals, noteActivity, reduceMotion, subscribeAppSignals } from "./app-signals.ts";
import { DEFAULT_OUTLINE, useMarkColor, type NativeAgentAvatarProps } from "./props.ts";
import Svg, { G, Path } from "react-native-svg";

/**
 * Drawing on React Native
 *
 * Frames reach the SVG through React state, not `setNativeProps`. react-native-svg's
 * `setNativeProps` skips most of its prop processing: it converts brushes, and transforms only on
 * `G`, so every other value must already be in the native prop format. Values set that way also
 * sit outside React, which can write its own props over them on a later commit. React updates go
 * through react-native-svg's normal prop handling and are always consistent. This choice is not
 * measured on a device yet; profile a long list of avatars before you change it.
 *
 * To keep that cheap:
 * - Every avatar shares one frame loop (`subscribeFrames`). All avatars that are due set their
 *   frame in the same animation frame, so React renders and commits them together.
 * - Each frame re-renders only the moving paths. The wrapper and the `Svg` do not re-render.
 * - Avatars of 32 px or less, and crowds of small ones, draw at 30 fps, as on the web.
 * - Drawing stops while the app is in the background, or when the avatar is still.
 */

interface FrameStore {
  get: () => Frame | null;
  set: (frame: Frame) => void;
  subscribe: (listener: () => void) => () => void;
}

function createFrameStore(): FrameStore {
  let frame: Frame | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => frame,
    set: (next) => {
      frame = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

interface LiveOptions {
  input: ControllerInput;
  live: boolean;
  size: number;
  seed: string | number;
}

const ROUND = { strokeLinecap: "round", strokeLinejoin: "round" } as const;

function Eye({ eye, palette }: { eye: EyeFrame; palette: Palette }) {
  return (
    <Path
      d={eye.d}
      opacity={eye.opacity}
      fill={eye.stroked ? "none" : palette.eye}
      stroke={eye.stroked ? palette.eye : "none"}
      strokeWidth={eye.strokeWidth}
      {...ROUND}
    />
  );
}

function Particle({ particle }: { particle: ParticleFrame | undefined }) {
  if (!particle) return <Path d="" opacity={0} />;
  const style = PARTICLES[particle.kind];
  return (
    <Path
      d={style.d}
      opacity={particle.opacity}
      fill={style.stroked ? "none" : style.color}
      stroke={style.stroked ? style.color : "none"}
      strokeWidth={LAYERS.particleStrokeWidth}
      transform={compose(
        translation(particle.x, particle.y),
        rotation(particle.rotate),
        scaling(particle.scale),
      )}
      {...ROUND}
    />
  );
}

interface LayersProps {
  store: FrameStore;
  palette: Palette;
  outline: string | null;
}

function Layers({ store, palette, outline }: LayersProps) {
  const frame = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (!frame) return null;
  return (
    <>
      <G transform={frame.matrix}>
        <Fragments fragments={frame.fragments} front={false} color={palette.from} />
        <Path d={frame.body} fill={palette.from} />
        {outline ? (
          <Path
            d={frame.body}
            fill="none"
            stroke={outline}
            strokeWidth={LAYERS.outlineWidth}
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        <Eye eye={frame.eyes[0]} palette={palette} />
        <Eye eye={frame.eyes[1]} palette={palette} />
        <Fragments fragments={frame.fragments} front color={palette.from} />
      </G>
      {[0, 1, 2].map((i) => (
        <Particle key={`particle-${i}`} particle={frame.particles.at(i)} />
      ))}
    </>
  );
}

function Fragments({
  fragments,
  front,
  color,
}: {
  fragments: readonly LumenFragment[];
  front: boolean;
  color: string;
}) {
  return fragments
    .filter((fragment) => fragment.depth > 0 === front)
    .map((fragment) => <Path key={fragment.id} d={fragment.body} fill={color} />);
}

function AgentAvatarView(props: NativeAgentAvatarProps) {
  const {
    size = 32,
    interactive = false,
    outline = false,
    markColor,
    label,
    seed,
    style,
    ref,
  } = props;
  const reducedMotion = useSyncExternalStore(subscribeAppSignals, reduceMotion, reduceMotion);
  const model = useAvatarModel(props, reducedMotion);
  const { palette, input, id, live } = model;
  const outlineColor = outline === true ? DEFAULT_OUTLINE : outline || null;
  const ink = useMarkColor(markColor);

  const [store] = useState(createFrameStore);
  const { controllerRef, refreshRef, optionsRef } = useLiveRefs<LiveOptions>({
    input,
    live,
    size,
    seed: seed ?? id,
  });

  useLayoutEffect(() => {
    const initial = optionsRef.current;
    if (!initial) return;
    const options = () => optionsRef.current ?? initial;
    const seedNumber = hashSeed(initial.seed);
    const controller = new AvatarController(seedNumber, initial.input, performance.now());
    controllerRef.current = controller;
    const env: Environment = { lastActivity: performance.now(), look: null };

    const render = (still: boolean) => {
      const now = performance.now();
      env.lastActivity = appSignals().lastActivity;
      store.set(still ? controller.still(now, env) : controller.frame(now, env));
    };

    const task: FrameTask = {
      due: (_now, running, frame) =>
        (frame + (seedNumber % 2)) % avatarStride(options().size, running) === 0,
      write: () => render(false),
    };

    let unsubscribe: (() => void) | null = null;
    const refresh = () => {
      const running = appSignals().foreground && options().live;
      if (running && !unsubscribe) unsubscribe = subscribeFrames(task);
      if (!running && unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      if (!running) render(true);
    };
    refreshRef.current = refresh;

    render(!(initial.input.body === "lumen" && initial.live && appSignals().foreground));
    const unsubscribeSignals = subscribeAppSignals(refresh);
    refresh();

    return () => {
      unsubscribeSignals();
      unsubscribe?.();
      controllerRef.current = null;
      refreshRef.current = null;
    };
  }, [id, store, controllerRef, refreshRef, optionsRef]);

  useControllerSync(ref, controllerRef, refreshRef, model);
  const point = (event: GestureResponderEvent) => ({
    x: (event.nativeEvent.locationX / size) * 2 - 1,
    y: (event.nativeEvent.locationY / size) * 2 - 1,
  });
  const release = () => controllerRef.current?.setHover(null, performance.now());
  const touchHandlers = interactive
    ? {
        onStartShouldSetResponder: () => true,
        onResponderTerminationRequest: () => true,
        onResponderGrant: (event: GestureResponderEvent) => {
          noteActivity();
          const at = point(event);
          const now = performance.now();
          controllerRef.current?.setHover(at, now);
          controllerRef.current?.poke(at.x, at.y, now);
        },
        onResponderMove: (event: GestureResponderEvent) =>
          controllerRef.current?.setHover(point(event), performance.now()),
        onResponderRelease: release,
        onResponderTerminate: release,
      }
    : {};

  return (
    <View
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      accessible={Boolean(label)}
      importantForAccessibility={label ? "yes" : "no-hide-descendants"}
      style={[{ width: size, height: size, flexShrink: 0, overflow: "visible" }, style]}
      {...touchHandlers}
    >
      <Svg
        width={size}
        height={size}
        viewBox={VIEW_BOX}
        color={ink}
        pointerEvents="none"
        style={{ overflow: "visible" }}
      >
        <Layers store={store} palette={palette} outline={outlineColor} />
      </Svg>
    </View>
  );
}

export const AgentAvatar = memo(AgentAvatarView);
