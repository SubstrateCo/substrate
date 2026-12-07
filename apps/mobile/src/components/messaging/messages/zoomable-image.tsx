import { useState } from "react";
import { View, type LayoutRectangle } from "react-native";

import { timing, useReduceMotion } from "@/components/motion";
import { Image } from "@/components/ui/image";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

const pinchGesture = () => Gesture.Pinch();
const panGesture = () => Gesture.Pan();
const tapGesture = () => Gesture.Tap();
const together = (...gestures: Parameters<typeof Gesture.Simultaneous>) =>
  Gesture.Simultaneous(...gestures);

const maxScale = 4;
const doubleTapScale = 2.5;

/** Keeps a pan offset inside the scaled image, so its edge never leaves the screen's edge. */
function clamp(offset: number, scale: number, size: number) {
  "worklet";
  const limit = Math.max(0, (size * scale - size) / 2);
  return Math.min(limit, Math.max(-limit, offset));
}

/**
 * A full-screen image that pinches to zoom up to 4x, pans while zoomed, and double-taps between
 * fit and 2.5x. At fit size it lets drags through, so the viewer's swipe to close still works.
 */
export function ZoomableImage({ uri, label }: { uri: string; label: string }) {
  const reduceMotion = useReduceMotion();
  const settle = timing(200, reduceMotion);
  const [frame, setFrame] = useState<LayoutRectangle>();
  const [zoomed, setZoomed] = useState(false);
  const scale = useSharedValue(1);
  const startScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const width = frame?.width ?? 0;
  const height = frame?.height ?? 0;

  const reset = () => {
    "worklet";
    scale.set(withTiming(1, settle));
    x.set(withTiming(0, settle));
    y.set(withTiming(0, settle));
    scheduleOnRN(setZoomed, false);
  };

  const pinch = pinchGesture()
    .onStart(() => {
      startScale.set(scale.get());
    })
    .onUpdate((event) => {
      scale.set(Math.min(maxScale, Math.max(0.8, startScale.get() * event.scale)));
    })
    .onEnd(() => {
      if (scale.get() <= 1) {
        reset();
        return;
      }
      x.set(withTiming(clamp(x.get(), scale.get(), width), settle));
      y.set(withTiming(clamp(y.get(), scale.get(), height), settle));
      scheduleOnRN(setZoomed, true);
    });

  const pan = panGesture()
    .enabled(zoomed)
    .averageTouches(true)
    .onStart(() => {
      startX.set(x.get());
      startY.set(y.get());
    })
    .onUpdate((event) => {
      x.set(clamp(startX.get() + event.translationX, scale.get(), width));
      y.set(clamp(startY.get() + event.translationY, scale.get(), height));
    });

  const doubleTap = tapGesture()
    .numberOfTaps(2)
    .onEnd((event) => {
      if (scale.get() > 1) {
        reset();
        return;
      }
      // Zoom toward the tapped point.
      const next = doubleTapScale;
      scale.set(withTiming(next, settle));
      x.set(withTiming(clamp((width / 2 - event.x) * (next - 1), next, width), settle));
      y.set(withTiming(clamp((height / 2 - event.y) * (next - 1), next, height), settle));
      scheduleOnRN(setZoomed, true);
    });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }],
  }));

  return (
    <GestureDetector gesture={together(pinch, pan, doubleTap)}>
      <View
        className="flex-1 overflow-hidden"
        onLayout={(event) => setFrame(event.nativeEvent.layout)}
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        accessibilityHint="Pinch or double-tap to zoom"
      >
        <Animated.View style={[{ flex: 1 }, style]}>
          <Image source={{ uri }} className="flex-1" contentFit="contain" accessible={false} />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}
