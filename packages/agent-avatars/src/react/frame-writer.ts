import type { Palette } from "../config/resolve.ts";
import type { Frame } from "../motion/frame.ts";
import type { ParticleKind } from "../motion/pose.ts";

const PARTICLES: Record<ParticleKind, { d: string; stroked: boolean; color: string }> = {
  z: { d: "M-3 -3.2H3L-3 3.2H3", stroked: true, color: "currentColor" },
  heart: {
    d: "M0 3.4C-.7 2.9-4 .7-4-1.3-4-3-2.7-4-1.6-4-.7-4-.2-3.4 0-2.6.2-3.4.7-4 1.6-4 2.7-4 4-3 4-1.3 4 .7.7 2.9 0 3.4Z",
    stroked: false,
    color: "#ff5d8f",
  },
  question: {
    d: "M-2.6-2.6C-2.6-6 2.8-6 2.8-2.6 2.8-.4 0-.6 0 1.8M0 4.8V4.9",
    stroked: true,
    color: "currentColor",
  },
  exclaim: { d: "M0-5.2V1.4M0 4.6V4.7", stroked: true, color: "currentColor" },
  dots: {
    d: "M-1.6 0A1.6 1.6 0 1 0 1.6 0 1.6 1.6 0 1 0-1.6 0Z",
    stroked: false,
    color: "currentColor",
  },
  sweat: {
    d: "M0-4.2C1.6-1.6 3 .2 3 1.6A3 3 0 0 1-3 1.6C-3 .2-1.6-1.6 0-4.2Z",
    stroked: false,
    color: "#7cc8ff",
  },
};

export function collectNodes(svg: SVGSVGElement) {
  const group = svg.querySelector<SVGGElement>('[data-part="group"]');
  if (!group) throw new Error('Agent avatar markup is missing "group".');
  const body = group.querySelector<SVGPathElement>('[data-part="body"]');
  if (!body) throw new Error('Agent avatar markup is missing "body".');
  return {
    group,
    body,
    eyes: Array.from(group.querySelectorAll<SVGPathElement>('[data-part="eye"]')),
    svg,
  };
}

export class FrameWriter {
  private readonly nodes: ReturnType<typeof collectNodes>;
  private readonly paths: SVGPathElement[];
  private readonly kinds: (ParticleKind | undefined)[] = [];
  private readonly particleTransforms: (string | undefined)[] = [];
  private previous?: Frame;
  private palette?: Palette;
  private outline?: string | null;

  constructor(nodes: ReturnType<typeof collectNodes>) {
    this.nodes = nodes;
    // A remounted controller can take over an SVG that already displayed particles.
    this.paths = Array.from(nodes.svg.querySelectorAll<SVGPathElement>('[data-part="particle"]'));
    for (const node of this.paths) node.setAttribute("opacity", "0");
  }

  matchesAppearance(palette: Palette, outline: string | null): boolean {
    return (
      this.palette?.body === palette.body &&
      this.palette.eye === palette.eye &&
      this.outline === outline
    );
  }

  write(frame: Frame, palette: Palette, outline: string | null): void {
    const prev = this.previous;
    if (frame === prev && this.matchesAppearance(palette, outline)) return;
    const { group, body, eyes, svg } = this.nodes;
    if (frame.transform !== prev?.transform) group.setAttribute("transform", frame.transform);
    if (frame.body !== prev?.body) body.setAttribute("d", frame.body);
    if (palette.body !== this.palette?.body) body.setAttribute("fill", palette.body);
    if (outline !== this.outline) body.style.stroke = outline ?? "none";
    const eyeColorChanged = palette.eye !== this.palette?.eye;
    for (let i = 0; i < frame.eyes.length; i++) {
      const node = eyes[i]!;
      const eye = frame.eyes[i]!;
      const last = prev?.eyes[i];
      if (eye.d !== last?.d) node.setAttribute("d", eye.d);
      if (eye.opacity !== last?.opacity) node.setAttribute("opacity", String(eye.opacity));
      if (eye.stroked !== last?.stroked || eyeColorChanged) {
        node.setAttribute("fill", eye.stroked ? "none" : palette.eye);
        node.setAttribute("stroke", eye.stroked ? palette.eye : "none");
      }
      if (eye.strokeWidth !== last?.strokeWidth)
        node.setAttribute("stroke-width", String(eye.strokeWidth));
    }
    for (let i = 0; i < frame.particles.length; i++) {
      let node = this.paths[i];
      if (!node) {
        node = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
        node.setAttribute("data-part", "particle");
        node.setAttribute("stroke-width", "1.6");
        node.setAttribute("stroke-linecap", "round");
        node.setAttribute("stroke-linejoin", "round");
        svg.appendChild(node);
        this.paths.push(node);
      }
      const p = frame.particles[i]!;
      if (p.kind !== this.kinds[i]) {
        const style = PARTICLES[p.kind];
        node.setAttribute("d", style.d);
        node.setAttribute("fill", style.stroked ? "none" : style.color);
        node.setAttribute("stroke", style.stroked ? style.color : "none");
        this.kinds[i] = p.kind;
      }
      if (p.opacity !== prev?.particles[i]?.opacity)
        node.setAttribute("opacity", String(p.opacity));
      if (p.transform !== this.particleTransforms[i]) {
        this.particleTransforms[i] = p.transform;
        node.setAttribute("transform", p.transform);
      }
    }
    for (let i = frame.particles.length; i < (prev?.particles.length ?? 0); i++)
      this.paths[i]!.setAttribute("opacity", "0");
    this.previous = frame;
    this.palette = palette;
    this.outline = outline;
  }
}
