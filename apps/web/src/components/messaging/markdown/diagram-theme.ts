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
    const rgb = Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
    return `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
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
      const data = btoa(String.fromCharCode(...new Uint8Array(await response.arrayBuffer())));
      return `@font-face{font-family:"Geist Variable";font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,${data}) format("woff2")}`;
    })
    .catch(() => {
      font = undefined;
      throw new Error("Diagram font is unavailable.");
    }));
}

export function mermaidTheme({
  dark,
  fontFamily,
  surface,
  node,
  text,
  border,
  muted,
}: DiagramTheme) {
  return {
    darkMode: dark,
    fontFamily,
    fontSize: "14px",
    background: surface,
    primaryColor: node,
    primaryTextColor: text,
    primaryBorderColor: border,
    secondaryColor: surface,
    secondaryTextColor: text,
    secondaryBorderColor: border,
    tertiaryColor: surface,
    tertiaryTextColor: text,
    tertiaryBorderColor: border,
    lineColor: muted,
    textColor: text,
    mainBkg: node,
    nodeBorder: border,
    clusterBkg: surface,
    clusterBorder: border,
    edgeLabelBackground: surface,
    actorBkg: node,
    actorBorder: border,
    actorTextColor: text,
    actorLineColor: border,
    signalColor: muted,
    signalTextColor: text,
    labelBoxBkgColor: surface,
    labelBoxBorderColor: border,
    labelTextColor: text,
    noteBkgColor: surface,
    noteBorderColor: border,
    noteTextColor: text,
  };
}

const plantUmlElements = [
  "class",
  "object",
  "component",
  "rectangle",
  "activity",
  "state",
  "package",
  "participant",
];

export function themedPlantUml(
  source: string,
  { surface, fontFamily, text, muted, node, border }: DiagramTheme,
): string {
  const skin = [
    `skinparam backgroundColor ${surface}`,
    `skinparam defaultFontName ${fontFamily}`,
    "skinparam defaultFontSize 14",
    "<style>\nparticipant {\n  Padding 8\n}\n</style>",
    `skinparam defaultFontColor ${text}`,
    `skinparam ArrowColor ${muted}`,
    "skinparam shadowing false",
    "skinparam roundcorner 6",
    "skinparam classAttributeIconSize 0",
    ...plantUmlElements.flatMap((k) => [
      `skinparam ${k}BackgroundColor ${node}`,
      `skinparam ${k}BorderColor ${border}`,
      `skinparam ${k}FontColor ${text}`,
    ]),
    `skinparam noteBackgroundColor ${surface}`,
    `skinparam noteBorderColor ${border}`,
    `skinparam noteFontColor ${text}`,
    `skinparam sequenceLifeLineBorderColor ${muted}`,
    `skinparam sequenceArrowFontColor ${text}`,
    `skinparam sequenceArrowColor ${muted}`,
  ].join("\n");
  return source.replace(/^(\s*@start\w+[^\r\n]*)/im, `$1\n${skin}`);
}
