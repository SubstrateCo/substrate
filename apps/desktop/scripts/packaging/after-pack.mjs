import { rm } from "node:fs/promises";
import { join } from "node:path";

// Chromium loads the DirectX shader compiler only for WebGPU on Direct3D 12. Substrate does not
// use WebGPU, and rendering and WebGL use ANGLE with d3dcompiler_47.dll, which stays. 26 MB.
// Without these files, WebGPU requestDevice fails. Remove this hook before adding WebGPU.
const unusedWindowsFiles = ["dxcompiler.dll", "dxil.dll"];

/**
 * electron-builder afterPack hook. A missing file fails the build: a new Electron changed what
 * it ships, so review this list.
 * @param {{ appOutDir: string; electronPlatformName: string }} context
 */
export default async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;
  for (const name of unusedWindowsFiles) await rm(join(context.appOutDir, name));
}
