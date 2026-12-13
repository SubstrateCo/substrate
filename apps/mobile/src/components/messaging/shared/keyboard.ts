import { Platform } from "react-native";

/**
 * Expo 56 draws Android edge to edge, so the window does not resize for the keyboard. Both
 * platforms shrink the view instead: iOS by padding, Android by height.
 */
export const keyboardBehavior = Platform.OS === "ios" ? "padding" : "height";

// Android's height adjustment sets flex: 0. NativeWind's flex-1 leaves
// flexGrow and flexBasis in place, keeping Send behind the keyboard.
export const keyboardScreenStyle = { flex: 1 };

export const shellHeaderHeight = 56;
