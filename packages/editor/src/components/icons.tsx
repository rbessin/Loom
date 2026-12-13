/** Small colored badge per node type family (no icon assets needed). */
const FAMILIES: [RegExp, string, string][] = [
  [/Camera/, "#6ec7ff", "C"],
  [/CollisionShape/, "#3fa9f5", "◇"],
  [/Body|Area/, "#5fd38d", "B"],
  [/Sprite/, "#e6a1ff", "S"],
  [/ColorRect/, "#ff9f6e", "R"],
  [/Label/, "#9ad3ff", "T"],
  [/CanvasLayer/, "#c7b2ff", "L"],
  [/Timer/, "#ffd84a", "◷"],
  [/2D/, "#8fb3ff", "○"],
];

export function TypeIcon({ type }: { type: string }) {
  const f = FAMILIES.find(([re]) => re.test(type));
  const [color, glyph] = f ? [f[1], f[2]] : ["#9aa0ad", "•"];
  return (
    <span className="type-icon" style={{ color, borderColor: color }} title={type}>
      {glyph}
    </span>
  );
}
