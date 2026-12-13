import fontUrl from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";

export type DiagramTheme = {
  dark: boolean;
  text: string;
  muted: string;
  surface: string;
  node: string;
  border: string;
  fontFamily: string;
};

/** Resolve tokens to opaque sRGB: SVG images cannot inherit the renderer's CSS. */
export function readDiagramTheme(dark: boolean): DiagramTheme {
  const style = getComputedStyle(document.documentElement);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Diagram colors are unavailable.");
  const background = style.getPropertyValue("--inset").trim();
  const color = (token: string) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = background;
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = style.getPropertyValue(token).trim();
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
  };
  return {
    dark,
    text: color("--foreground"),
    muted: color("--muted-foreground"),
    surface: color("--inset"),
    node: color("--row-selected"),
    border: color("--ring"),
    fontFamily: "Geist Variable",
  };
}

let font: Promise<string> | undefined;

/** Share one local font read; embed it so labels match the app even in passive SVG images. */
export function diagramFont(): Promise<string> {
  return (font ??= fetch(fontUrl)
    .then(async (response) => {
      if (!response.ok) throw new Error("Diagram font is unavailable.");
      const bytes = new Uint8Array(await response.arrayBuffer());
      const data = btoa(String.fromCharCode(...bytes));
      return `@font-face{font-family:"Geist Variable";font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,${data}) format("woff2")}`;
    })
    .catch(() => {
      font = undefined;
      throw new Error("Diagram font is unavailable.");
    }));
}

export function mermaidTheme(theme: DiagramTheme) {
  return {
    darkMode: theme.dark,
    fontFamily: theme.fontFamily,
    fontSize: "14px",
    background: theme.surface,
    primaryColor: theme.node,
    primaryTextColor: theme.text,
    primaryBorderColor: theme.border,
    secondaryColor: theme.surface,
    secondaryTextColor: theme.text,
    secondaryBorderColor: theme.border,
    tertiaryColor: theme.surface,
    tertiaryTextColor: theme.text,
    tertiaryBorderColor: theme.border,
    lineColor: theme.muted,
    textColor: theme.text,
    mainBkg: theme.node,
    nodeBorder: theme.border,
    clusterBkg: theme.surface,
    clusterBorder: theme.border,
    edgeLabelBackground: theme.surface,
    actorBkg: theme.node,
    actorBorder: theme.border,
    actorTextColor: theme.text,
    actorLineColor: theme.border,
    signalColor: theme.muted,
    signalTextColor: theme.text,
    labelBoxBkgColor: theme.surface,
    labelBoxBorderColor: theme.border,
    labelTextColor: theme.text,
    noteBkgColor: theme.surface,
    noteBorderColor: theme.border,
    noteTextColor: theme.text,
  };
}

export function themedPlantUml(source: string, theme: DiagramTheme): string {
  const skin = [
    `skinparam backgroundColor ${theme.surface}`,
    `skinparam defaultFontName ${theme.fontFamily}`,
    "skinparam defaultFontSize 14",
    "<style>",
    "participant {",
    "  Padding 8",
    "}",
    "</style>",
    `skinparam defaultFontColor ${theme.text}`,
    `skinparam ArrowColor ${theme.muted}`,
    "skinparam shadowing false",
    "skinparam roundcorner 6",
    "skinparam classAttributeIconSize 0",
    ...[
      "class",
      "object",
      "component",
      "rectangle",
      "activity",
      "state",
      "package",
      "participant",
    ].flatMap((kind) => [
      `skinparam ${kind}BackgroundColor ${theme.node}`,
      `skinparam ${kind}BorderColor ${theme.border}`,
      `skinparam ${kind}FontColor ${theme.text}`,
    ]),
    `skinparam noteBackgroundColor ${theme.surface}`,
    `skinparam noteBorderColor ${theme.border}`,
    `skinparam noteFontColor ${theme.text}`,
    `skinparam sequenceLifeLineBorderColor ${theme.muted}`,
    `skinparam sequenceArrowFontColor ${theme.text}`,
    `skinparam sequenceArrowColor ${theme.muted}`,
  ].join("\n");
  return source.replace(/^(\s*@start\w+[^\r\n]*)/im, `$1\n${skin}`);
}
