export default function afterPack(context: {
  appOutDir: string;
  electronPlatformName: string;
  packager?: { signIf(file: string): Promise<boolean> };
}): Promise<void>;
