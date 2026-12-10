import { Platform } from "react-native";

import { createMobileCompatibility } from "./compatibility-state";
import { apiURL } from "./config";
import { nativeFetch } from "./native-fetch";

export const mobileCompatibility = createMobileCompatibility(
  apiURL,
  Platform.OS === "web" ? globalThis.fetch : nativeFetch,
);
