import { themedPlantUml, type DiagramTheme } from "./diagram-theme";
import { renderToString } from "@plantuml/core";
import * as Viz from "@viz-js/viz";

// Never let the engine load authored includes, URLs, or optional scripts.
Object.assign(globalThis, {
  PLANTUML_VIZ: Viz,
  PLANTUML_STDLIB_LOADER: (_name: string, _ok: () => void, fail: (message: string) => void) =>
    fail("External diagram libraries are not supported."),
  PLANTUML_FILE_LOADER: (
    _name: string,
    _from: string,
    _ok: (id: string, text: string) => void,
    fail: (message: string) => void,
  ) => fail("Diagram includes and remote resources are not supported."),
});

export function renderPlantUml(source: string, theme: DiagramTheme): Promise<string> {
  return new Promise((resolve, reject) => {
    renderToString(
      themedPlantUml(source, theme).split(/\r\n|\r|\n/),
      resolve,
      (message) => reject(new Error(message)),
      {
        dark: false,
        maxSvgSize: 4096,
      },
    );
  });
}
