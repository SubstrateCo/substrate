import { View } from "react-native";

import { cssInterop } from "nativewind";
import Animated from "react-native-reanimated";

/** A Reanimated view that also takes NativeWind classes, for an animated style on a styled view. */
export const AnimatedView = Animated.createAnimatedComponent(View);

cssInterop(AnimatedView, { className: "style" });
