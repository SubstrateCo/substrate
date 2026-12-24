import "@/components/test-support";
import { expect, spyOn, test } from "bun:test";

const { applyTheme, setBrowserChromeSurface } = await import("./theme-store");

test("phone chrome follows the workspace surface across theme changes and resets on leaving", () => {
  const meta = document.createElement("meta");
  meta.name = "theme-color";
  document.head.append(meta);
  document.body.style.backgroundColor = "rgb(10, 20, 30)";
  document.body.style.setProperty("--surface", "rgb(40, 50, 60)");
  const context: Partial<CanvasRenderingContext2D> = {
    fillStyle: "",
    fillRect: () => {},
    getImageData: (): ImageData => {
      let pixels = [10, 20, 30, 255];
      if (context.fillStyle === "rgb(40, 50, 60)") pixels = [40, 50, 60, 255];
      if (context.fillStyle === "rgb(70, 80, 90)") pixels = [70, 80, 90, 255];
      return { data: new Uint8ClampedArray(pixels), colorSpace: "srgb", width: 1, height: 1 };
    },
  };
  const canvas = spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    // SAFETY: The double implements every canvas member used by the browser chrome updater.
    context as CanvasRenderingContext2D,
  );
  const leaveWorkspace = setBrowserChromeSurface("surface");
  try {
    expect(context.fillStyle).toBe("rgb(40, 50, 60)");
    expect(meta.content).toBe("#28323c");

    document.body.style.setProperty("--surface", "rgb(70, 80, 90)");
    applyTheme("dark");
    expect(context.fillStyle).toBe("rgb(70, 80, 90)");
    expect(meta.content).toBe("#46505a");

    leaveWorkspace();
    expect(context.fillStyle).toBe("rgb(10, 20, 30)");
    expect(meta.content).toBe("#0a141e");
  } finally {
    leaveWorkspace();
    canvas.mockRestore();
    meta.remove();
    document.body.removeAttribute("style");
    document.documentElement.classList.remove("dark");
    document.documentElement.style.removeProperty("color-scheme");
  }
});
