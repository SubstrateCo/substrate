import afterPack from "./after-pack.mjs";
import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directories: string[] = [];
afterEach(() =>
  Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))),
);

async function packaged(files: string[]) {
  const temporary = join(tmpdir(), "opencode");
  await mkdir(temporary, { recursive: true });
  const appOutDir = await mkdtemp(join(temporary, "desktop-pack-"));
  directories.push(appOutDir);
  for (const file of files) await writeFile(join(appOutDir, file), "");
  return appOutDir;
}

const electronFiles = ["Substrate.exe", "d3dcompiler_47.dll", "dxcompiler.dll", "dxil.dll"];

test("Windows packages keep shell assets and sign the bundled device executable", async () => {
  const appOutDir = await packaged(electronFiles);
  const resource = join(appOutDir, "resources", "agent-device");
  await mkdir(resource, { recursive: true });
  const binary = join(resource, "substrate-device.exe");
  await writeFile(binary, "compiled device");
  const signed: string[] = [];
  await afterPack({
    appOutDir,
    electronPlatformName: "win32",
    packager: {
      signIf: async (path) => {
        signed.push(path);
        return true;
      },
    },
  });
  expect((await readdir(appOutDir)).sort()).toEqual([
    "Substrate.exe",
    "d3dcompiler_47.dll",
    "resources",
  ]);
  expect(signed).toEqual([binary]);
});

test("other platforms keep their packaged files", async () => {
  const appOutDir = await packaged(electronFiles);
  await afterPack({ appOutDir, electronPlatformName: "darwin" });
  expect((await readdir(appOutDir)).sort()).toEqual([...electronFiles].sort());
});

test("a Windows package without the compiler fails, so an Electron change gets reviewed", async () => {
  const appOutDir = await packaged(["Substrate.exe", "dxil.dll"]);
  expect(afterPack({ appOutDir, electronPlatformName: "win32" })).rejects.toThrow("dxcompiler.dll");
});
