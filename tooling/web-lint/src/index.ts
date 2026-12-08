import { noUnsuppliedOptionalProps } from "./no-unsupplied-optional-props.ts";
import { fileURLToPath } from "node:url";

const webRoot = fileURLToPath(new URL("../../../apps/web/", import.meta.url));

export default {
  meta: { name: "web" },
  rules: {
    "no-unsupplied-optional-props": noUnsuppliedOptionalProps(webRoot),
  },
};
