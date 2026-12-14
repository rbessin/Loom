/**
 * Loom's icon set: 16×16 line icons drawn on a 1px grid with a 1.5 stroke in currentColor, so
 * they take their color from CSS. Node types get an icon plus a family color (a CSS variable).
 */
import type { ReactNode } from "react";

const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const PATHS = {
  // Node types
  node: <circle cx="8" cy="8" r="2.75" {...P} />,
  node2d: (
    <>
      <circle cx="8" cy="8" r="5" {...P} />
      <path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" {...P} />
    </>
  ),
  sprite: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="2" {...P} />
      <path d="M2.5 12l3.5-3.5 2.5 2.5 2-2 3 3" {...P} />
      <circle cx="10.5" cy="5.75" r="1.1" fill="currentColor" />
    </>
  ),
  rect: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="2" {...P} />
      <rect x="5.5" y="5.5" width="5" height="5" rx="0.75" fill="currentColor" />
    </>
  ),
  label: <path d="M3 4V3h10v1M8 3v10M6 13h4" {...P} />,
  camera: (
    <>
      <rect x="1.75" y="4.5" width="9" height="8" rx="1.5" {...P} />
      <path d="M10.75 7.25l3.5-2v7.5l-3.5-2" {...P} />
    </>
  ),
  layer: (
    <>
      <path d="M8 2l6 3.25L8 8.5 2 5.25z" {...P} />
      <path d="M2 8.25l6 3.25 6-3.25M2 11l6 3.25L14 11" {...P} opacity={0.65} />
    </>
  ),
  timer: (
    <>
      <circle cx="8" cy="9" r="5.25" {...P} />
      <path d="M8 6v3l2 1.5M6.5 1.75h3" {...P} />
    </>
  ),
  shape: <path d="M8 1.75L14.25 8 8 14.25 1.75 8z" {...P} strokeDasharray="2.2 1.8" />,
  staticBody: (
    <>
      <rect x="2" y="5" width="12" height="7" rx="1" {...P} />
      <path d="M2 14h12M5 5V3.5M11 5V3.5" {...P} />
    </>
  ),
  animBody: (
    <>
      <rect x="4" y="6" width="10" height="6" rx="1" {...P} />
      <path d="M1.5 7.5h1M1 10.5h1.5M7 3.5l2-1.5 2 1.5" {...P} />
    </>
  ),
  rigidBody: (
    <>
      <circle cx="9.5" cy="9" r="4.5" {...P} />
      <path d="M1.5 6.5h2.5M1 9h2M1.5 11.5h2.5" {...P} />
    </>
  ),
  characterBody: (
    <>
      <circle cx="8" cy="4" r="2.25" {...P} />
      <path d="M4 14v-2.5A4 4 0 0 1 12 11.5V14" {...P} />
    </>
  ),
  area: (
    <>
      <rect x="2" y="2" width="12" height="12" rx="2.5" {...P} strokeDasharray="2.5 2" />
      <circle cx="8" cy="8" r="1.5" fill="currentColor" />
    </>
  ),
  // Editor actions
  plus: <path d="M8 3v10M3 8h10" {...P} />,
  duplicate: (
    <>
      <rect x="5" y="5" width="8.5" height="8.5" rx="1.5" {...P} />
      <path d="M11 3V2.5H2.5V11H3" {...P} />
    </>
  ),
  trash: <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.75 9.5h6.5L12 4M6.75 6.5v4.5M9.25 6.5v4.5" {...P} />,
  newFile: (
    <>
      <path d="M9 1.75H4a1 1 0 0 0-1 1v10.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.75z" {...P} />
      <path d="M9 1.75v4h4M8 8v4M6 10h4" {...P} />
    </>
  ),
  save: (
    <>
      <path d="M2.5 3.5a1 1 0 0 1 1-1h7.25l2.75 2.75v7.25a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" {...P} />
      <path d="M5 2.5v3h5v-3M5 13.5V9.5h6v4" {...P} />
    </>
  ),
  export: <path d="M8 10V2M5 5l3-3 3 3M2.5 9.5v3a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3" {...P} />,
  undo: <path d="M5.5 3L2.5 6l3 3M2.5 6h7a4 4 0 0 1 0 8H7" {...P} />,
  redo: <path d="M10.5 3l3 3-3 3M13.5 6h-7a4 4 0 0 0 0 8H9" {...P} />,
  select: <path d="M3.5 2.5l9 4.5-4 1.25L7 12.5z" {...P} />,
  move: <path d="M8 1.75v12.5M1.75 8h12.5M6 3.75l2-2 2 2M6 12.25l2 2 2-2M3.75 6l-2 2 2 2M12.25 6l2 2-2 2" {...P} />,
  rotate: (
    <>
      <path d="M13.25 8A5.25 5.25 0 1 1 11.7 4.3" {...P} />
      <path d="M12.25 1.75V4.5H9.5" {...P} />
    </>
  ),
  scale: (
    <>
      <rect x="2" y="7.5" width="6.5" height="6.5" rx="1" {...P} />
      <path d="M8.5 2h5.5v5.5M14 2L9.5 6.5" {...P} />
    </>
  ),
  magnet: <path d="M3.5 2.5v5a4.5 4.5 0 0 0 9 0v-5M3.5 5.5h3M9.5 5.5h3M6.5 2.5v5a1.5 1.5 0 0 0 3 0v-5" {...P} />,
  grid: <path d="M2.5 5.5h11M2.5 10.5h11M5.5 2.5v11M10.5 2.5v11" {...P} />,
  frame: <path d="M2 5.5V3a1 1 0 0 1 1-1h2.5M10.5 2H13a1 1 0 0 1 1 1v2.5M14 10.5V13a1 1 0 0 1-1 1h-2.5M5.5 14H3a1 1 0 0 1-1-1v-2.5" {...P} />,
  shapes: (
    <>
      <rect x="2" y="2" width="7" height="7" rx="1" {...P} strokeDasharray="2 1.6" />
      <circle cx="10.5" cy="10.5" r="3.5" {...P} />
    </>
  ),
  play: <path d="M4.5 2.75v10.5l8.5-5.25z" fill="currentColor" stroke="currentColor" strokeWidth={1} strokeLinejoin="round" />,
  stop: <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor" />,
  close: <path d="M4 4l8 8M12 4l-8 8" {...P} />,
  chevronRight: <path d="M6 4l4 4-4 4" {...P} />,
  chevronDown: <path d="M4 6l4 4 4-4" {...P} />,
  reset: <path d="M3 3v3.5h3.5M3.4 6.25A5 5 0 1 1 3 9.5" {...P} />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" {...P} />
      <path d="M10.5 10.5l3.5 3.5" {...P} />
    </>
  ),
  edit: <path d="M10.5 2.5l3 3L6 13H3v-3zM9 4l3 3" {...P} />,
  link: <path d="M7 9a2.75 2.75 0 0 0 4 0l2-2a2.83 2.83 0 0 0-4-4l-.75.75M9 7a2.75 2.75 0 0 0-4 0L3 9a2.83 2.83 0 0 0 4 4l.75-.75" {...P} />,
  instance: (
    <>
      <rect x="2" y="5" width="9" height="9" rx="1.5" {...P} />
      <path d="M5 2.75h7.25a1 1 0 0 1 1 1V11" {...P} />
    </>
  ),
  hash: <path d="M6 2.5L4.75 13.5M11.25 2.5L10 13.5M2.75 6h11M2.25 10h11" {...P} />,
  script: <path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10" {...P} />,
  // Files
  folder: <path d="M1.75 4a1 1 0 0 1 1-1h3.5l1.5 1.75h5.5a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z" {...P} />,
  folderOpen: <path d="M1.75 12V4a1 1 0 0 1 1-1h3.5l1.5 1.75h4.5a1 1 0 0 1 1 1V7M1.75 12l2-4.5h11l-2 5.5H2.75a1 1 0 0 1-1-1z" {...P} />,
  sceneFile: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" {...P} />
      <path d="M2 6h12M5.5 2.5L4 6M9.5 2.5L8 6M13.5 2.5L12 6" {...P} />
    </>
  ),
  scriptFile: (
    <>
      <path d="M9 1.75H4a1 1 0 0 0-1 1v10.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.75z" {...P} />
      <path d="M6.5 8.25L5 9.75l1.5 1.5M9.5 8.25l1.5 1.5-1.5 1.5" {...P} />
    </>
  ),
  imageFile: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" {...P} />
      <path d="M2.5 12l3.5-3.5 2.5 2.5 2-2 3 3" {...P} />
    </>
  ),
  audioFile: <path d="M2.5 6v4h2.5l3.5 3V3L5 6zM11 5.5a3.5 3.5 0 0 1 0 5M12.75 3.5a6 6 0 0 1 0 9" {...P} />,
  file: (
    <>
      <path d="M9 1.75H4a1 1 0 0 0-1 1v10.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.75z" {...P} />
      <path d="M9 1.75v4h4" {...P} />
    </>
  ),
  // Panels and states
  tree: <path d="M3 2.5v9.5h3.5M3 6.5h3.5M9 4.5h4.5M9 8.5h4.5M9 12.5h4.5M6.5 4.5H9M6.5 6.5V4.5" {...P} />,
  sliders: <path d="M2.5 4h6M11.5 4h2M2.5 8h2M7.5 8h6M2.5 12h7M12.5 12h1M8.5 2.5v3M4.5 6.5v3M9.5 10.5v3" {...P} />,
  terminal: (
    <>
      <rect x="1.75" y="2.5" width="12.5" height="11" rx="1.5" {...P} />
      <path d="M4.5 6.5l2 1.75-2 1.75M8 10.5h3.5" {...P} />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6" {...P} />
      <path d="M8 7.25v4M8 4.75v.25" {...P} />
    </>
  ),
  warning: <path d="M8 2.25L14.5 13.5h-13zM8 6.5v3.25M8 11.75V12" {...P} />,
  error: (
    <>
      <circle cx="8" cy="8" r="6" {...P} />
      <path d="M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5" {...P} />
    </>
  ),
  agent: (
    <>
      <rect x="2.5" y="4.5" width="11" height="8.5" rx="2.5" {...P} />
      <path d="M8 4.5V2M6 8.5v1M10 8.5v1" {...P} />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, className, title }: { name: IconName; size?: number; className?: string; title?: string }) {
  return (
    <svg className={`icon${className ? ` ${className}` : ""}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden={title ? undefined : true} role={title ? "img" : undefined}>
      {title && <title>{title}</title>}
      {PATHS[name]}
    </svg>
  );
}

/** Node type → icon and family (the family picks a color token, --node-<family>). */
const NODE_TYPES: [RegExp, IconName, string][] = [
  [/^Camera2D$/, "camera", "view"],
  [/^CollisionShape2D$/, "shape", "physics"],
  [/^StaticBody2D$/, "staticBody", "physics"],
  [/^AnimatableBody2D$/, "animBody", "physics"],
  [/^RigidBody2D$/, "rigidBody", "physics"],
  [/^CharacterBody2D$/, "characterBody", "physics"],
  [/^Area2D$/, "area", "physics"],
  [/Body|Area|Collision/, "staticBody", "physics"],
  [/^Sprite2D$/, "sprite", "visual"],
  [/^ColorRect$/, "rect", "visual"],
  [/^Label$/, "label", "visual"],
  [/^Button$/, "rect", "visual"],
  [/^CanvasLayer$/, "layer", "view"],
  [/^Timer$/, "timer", "logic"],
  [/^Node$/, "node", "logic"],
  [/2D$/, "node2d", "spatial"],
];

export function nodeTypeIcon(type: string): { icon: IconName; family: string } {
  const f = NODE_TYPES.find(([re]) => re.test(type));
  return f ? { icon: f[1], family: f[2] } : { icon: "node", family: "logic" };
}

export function TypeIcon({ type }: { type: string }) {
  const { icon, family } = nodeTypeIcon(type);
  return (
    <span className={`type-icon fam-${family}`} title={type}>
      <Icon name={icon} size={14} />
    </span>
  );
}

export function fileIcon(name: string): IconName {
  if (name.endsWith(".scene.json")) return "sceneFile";
  if (name.endsWith(".ts")) return "scriptFile";
  if (/\.(png|jpe?g|gif|webp|svg)$/i.test(name)) return "imageFile";
  if (/\.(mp3|ogg|wav)$/i.test(name)) return "audioFile";
  return "file";
}

/** The Loom mark: two warp and two weft threads, woven over-under. */
export function LoomMark({ size = 18 }: { size?: number }) {
  const t = { stroke: "var(--accent-ink)", strokeWidth: 2, strokeLinecap: "butt", fill: "none" } as const;
  return (
    <svg className="loom-mark" width={size} height={size} viewBox="0 0 18 18" aria-hidden>
      <rect x="0.5" y="0.5" width="17" height="17" rx="5" fill="var(--accent)" />
      <path d="M6.5 3.5v2.25M6.5 8.25v6.25M11.5 3.5v6.25M11.5 12.25v2.25" {...t} />
      <path d="M3.5 7h6.75M12.75 7h1.75M3.5 11h1.75M7.75 11h6.75" {...t} />
    </svg>
  );
}
