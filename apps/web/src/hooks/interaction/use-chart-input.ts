import { useState } from "react";

export function useChartInput() {
  const [input, setInput] = useState<"pointer" | "keyboard">("keyboard");
  return {
    "data-chart-input": input,
    onPointerDownCapture: () => setInput("pointer"),
    onKeyDownCapture: () => setInput("keyboard"),
  };
}
