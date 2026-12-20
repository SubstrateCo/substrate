import type { PointerEvent } from "react";

import { PointerSensor } from "@dnd-kit/core";

export class TaskPointerSensor extends PointerSensor {
  static override activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent }: PointerEvent) =>
        nativeEvent.isPrimary &&
        nativeEvent.button === 0 &&
        !(nativeEvent.target instanceof Element && nativeEvent.target.closest("[aria-haspopup]")),
    },
  ];
}
