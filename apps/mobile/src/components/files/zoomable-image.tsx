import { Modal, View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Image } from "@/components/ui/image";
import { X } from "lucide-react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

const pinchGesture = () => Gesture.Pinch();
const panGesture = () => Gesture.Pan();
const doubleTapGesture = () => Gesture.Tap().numberOfTaps(2);
const together = (...gestures: Parameters<typeof Gesture.Simultaneous>) =>
  Gesture.Simultaneous(...gestures);

/**
 * An image on a dark full-screen surface. Pinch zooms from 1x to 5x, a drag moves the zoomed
 * image, and a double tap returns it to fit.
 */
export function ImageViewer({
  uri,
  label,
  onClose,
}: {
  uri: string;
  label: string;
  onClose: () => void;
}) {
  const scale = useSharedValue(1);
  const saved = useSharedValue(1);
  const offset = useSharedValue({ x: 0, y: 0 });
  const start = useSharedValue({ x: 0, y: 0 });
  const pinch = pinchGesture()
    .onUpdate((event) => {
      "worklet";
      scale.set(Math.min(5, Math.max(1, saved.get() * event.scale)));
    })
    .onEnd(() => {
      "worklet";
      saved.set(scale.get());
      if (scale.get() === 1) offset.set(withTiming({ x: 0, y: 0 }));
    });
  const pan = panGesture()
    .averageTouches(true)
    .onStart(() => {
      "worklet";
      start.set(offset.get());
    })
    .onUpdate((event) => {
      "worklet";
      if (scale.get() <= 1) return;
      offset.set({
        x: start.get().x + event.translationX,
        y: start.get().y + event.translationY,
      });
    });
  const reset = doubleTapGesture().onEnd(() => {
    "worklet";
    scale.set(withTiming(1));
    saved.set(1);
    offset.set(withTiming({ x: 0, y: 0 }));
  });
  const style = useAnimatedStyle(() => ({
    flex: 1,
    transform: [
      { translateX: offset.get().x },
      { translateY: offset.get().y },
      { scale: scale.get() },
    ],
  }));
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View className="flex-1 bg-overlay">
          <GestureDetector gesture={together(pinch, pan, reset)}>
            <Animated.View style={style}>
              <Image
                source={{ uri }}
                contentFit="contain"
                accessibilityLabel={label}
                className="flex-1"
              />
            </Animated.View>
          </GestureDetector>
          <SafeAreaView edges={["top"]} className="absolute right-0 top-0">
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel="Close image"
              onPress={onClose}
              className="m-2 rounded-full bg-background/80"
            >
              <Icon as={X} className="size-5 text-foreground" />
            </Button>
          </SafeAreaView>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
