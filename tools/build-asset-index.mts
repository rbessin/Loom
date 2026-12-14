/**
 * Builds packages/mcp/library/kenney.json, the curated index behind search_assets / import_asset.
 * Source: the shorepine/kenney mirror of Kenney's CC0 packs (one PNG per sprite, plus index.tsv),
 * pinned to a commit so paths never move. Usage: node --experimental-strip-types tools/build-asset-index.mts
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

const REPO = "shorepine/kenney";
const COMMIT = "3694c6879e487c108f55677be7dd2ca75b07cc3b";

interface PackDef {
  /** Folder in the mirror. */
  dir: string;
  style: "pixel" | "vector" | "sketch";
  /** What it's good for (searchable). */
  tags: string;
  description: string;
  /** Extra files to leave out (relative to dir). */
  skip?: RegExp;
}

const PACKS: PackDef[] = [
  { dir: "2d/Pixel Platformer", style: "pixel", tags: "platformer side-view tiles characters enemies coins hearts flags", description: "18x18 pixel-art platformer tiles, items and 24x24 characters. Grid-named tiles: preview to pick." },
  { dir: "2d/Pixel Platformer Farm Expansion", style: "pixel", tags: "platformer farm crops animals fences", description: "Farm tiles for Pixel Platformer (18x18)." },
  { dir: "2d/Pixel Platformer Food Expansion", style: "pixel", tags: "platformer food items pickups", description: "Food items for Pixel Platformer (18x18)." },
  { dir: "2d/Pixel Platformer Industrial Expansion", style: "pixel", tags: "platformer industrial factory pipes machines", description: "Industrial tiles for Pixel Platformer (18x18)." },
  { dir: "2d/New Platformer Pack", style: "vector", tags: "platformer side-view terrain characters enemies items hud backgrounds", description: "Clean vector platformer: named terrain tiles (64x64), characters with walk/jump frames (128x128), enemies, items, HUD, backgrounds." },
  { dir: "2d/Platformer Pack Remastered", style: "vector", tags: "platformer side-view tiles enemies items hud ground", description: "Classic vector platformer tiles, enemies with animation frames, items and HUD (128x128)." },
  { dir: "2d/Platformer Characters 1", style: "vector", tags: "platformer characters player poses walk jump", description: "Five platformer characters (80x110) with walk, jump, climb and hurt poses." },
  { dir: "2d/1-Bit Platformer Pack", style: "pixel", tags: "platformer 1-bit monochrome tiles characters", description: "16x16 one-color platformer tiles and characters. Grid-named.", skip: /^Tiles\/tile_/ },
  { dir: "2d/Pico-8 Platformer", style: "pixel", tags: "platformer pico-8 tiny tiles", description: "8x8 PICO-8 style platformer tiles." },
  { dir: "2d/Abstract Platformer", style: "vector", tags: "platformer abstract shapes tiles", description: "Abstract shape-based platformer tiles and characters." },
  { dir: "2d/Background Elements Remastered", style: "vector", tags: "background parallax sky clouds hills trees", description: "Backgrounds (1024x1024) and parallax elements: clouds, hills, trees." },
  { dir: "2d/Tiny Dungeon", style: "pixel", tags: "top-down rpg dungeon roguelike heroes monsters items walls", description: "16x16 dungeon tiles, heroes, monsters and items. Grid-named." },
  { dir: "2d/Tiny Town", style: "pixel", tags: "top-down rpg town village houses trees roads", description: "16x16 town tiles: houses, trees, roads, fences. Grid-named." },
  { dir: "2d/Tiny Farm", style: "pixel", tags: "top-down farm crops animals", description: "16x16 farm tiles and animals." },
  { dir: "2d/Tiny Battle", style: "pixel", tags: "top-down strategy units battle soldiers", description: "16x16 battle/strategy units and terrain." },
  { dir: "2d/Micro Roguelike", style: "pixel", tags: "top-down roguelike dungeon tiny 8x8", description: "8x8 roguelike tiles and characters (colored and monochrome)." },
  { dir: "2d/Topdown Shooter", style: "vector", tags: "top-down shooter characters zombies soldiers guns tiles", description: "Top-down characters (survivors, soldiers, zombies) with weapons, and 64x64 floor/wall tiles." },
  { dir: "2d/Topdown Tanks Remastered", style: "vector", tags: "top-down tanks bullets barrels terrain", description: "Top-down tanks, barrels, bullets and terrain (64x64)." },
  { dir: "2d/Space Shooter Remastered", style: "vector", tags: "space shooter ships enemies meteors lasers power-ups", description: "Space shooter: player ships, enemies, meteors, lasers, power-ups, UI." },
  { dir: "2d/Space Shooter Extension", style: "vector", tags: "space shooter ships parts stations", description: "More ships, parts, stations and effects for space shooters." },
  { dir: "2d/Simple Space", style: "vector", tags: "space ships planets minimal", description: "Minimal flat space ships, planets and effects (64x64)." },
  { dir: "2d/Physics Assets", style: "vector", tags: "physics puzzle blocks wood stone metal glass aliens", description: "Angry-Birds-style blocks (wood, stone, metal, glass, explosive) and aliens." },
  { dir: "2d/Puzzle Pack 1", style: "vector", tags: "puzzle breakout paddle balls bricks", description: "Breakout/puzzle pieces: paddles, balls, bricks, particles." },
  { dir: "2d/Toon Characters", style: "vector", tags: "characters people zombie robot poses", description: "Cartoon characters (96x128) in 45 poses each: walk, run, jump, attack, hurt." },
  { dir: "2d/Shape Characters", style: "vector", tags: "characters shapes faces simple", description: "Simple shape characters with faces (80x80)." },
  { dir: "2d/Particle Pack", style: "vector", tags: "effects particles fire smoke magic sparks light", description: "512x512 particle textures (transparent): fire, smoke, magic, sparks, light. Scale them down." },
  { dir: "2d/Explosion Pack", style: "vector", tags: "effects explosion animation fire smoke", description: "Explosion animation frames (regular, pixel, sonic) and particles." },
  { dir: "2d/Smoke Particles", style: "vector", tags: "effects smoke puff dust", description: "Smoke and dust puffs (black, white, colored)." },
  { dir: "2d/Generic Items", style: "vector", tags: "items pickups icons keys potions", description: "Generic game items (colored and white)." },
  { dir: "2d/Emote Pack", style: "pixel", tags: "emotes speech bubbles icons emotions", description: "Emote bubbles (pixel and vector)." },
  { dir: "ui/UI Pack", style: "vector", tags: "ui buttons panels sliders checkboxes arrows", description: "Buttons, panels, sliders, checkboxes, arrows in five colors." },
  { dir: "ui/UI Pack - Pixel Adventure", style: "pixel", tags: "ui pixel panels buttons hearts bars", description: "Pixel-art UI panels, buttons, bars and icons." },
  { dir: "icons/Game Icons", style: "vector", tags: "icons ui buttons arrows audio settings menu", description: "White game UI icons: arrows, audio, settings, menu, medals." },
  { dir: "icons/Board Game Icons", style: "vector", tags: "icons cards dice tokens", description: "Board game icons: dice, cards, tokens, resources." },
];

/** Folders that duplicate another folder at another resolution or background. */
const SKIP = /(^|\/)(Double|Retina|HD|Poses HD|Vector|Vectors|PNG \(Black background\)|Monochrome|Default \(64px\)|Spritesheet|Previews?)(\/|$)/i;

const url = `https://raw.githubusercontent.com/${REPO}/${COMMIT}/index.tsv`;
const tsv = await (await fetch(url)).text();
const rows = tsv.split("\n").slice(1).filter(Boolean).map((l) => l.split("\t"));
const packs = PACKS.map((p) => {
  const files: [string, number, number][] = [];
  for (const [file, , size] of rows) {
    if (!file!.startsWith(p.dir + "/")) continue;
    const rel = file!.slice(p.dir.length + 1);
    if (SKIP.test(rel) || p.skip?.test(rel) || /\bLicense|preview|sample/i.test(rel)) continue;
    const [w, h] = size!.split("x").map(Number);
    files.push([rel, w!, h!]);
  }
  const id = p.dir.split("/").pop()!.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return { id, name: p.dir.split("/").pop()!, dir: p.dir, style: p.style, tags: p.tags, description: p.description, files };
});
for (const p of packs) console.log(`${p.files.length.toString().padStart(5)}  ${p.id}`);
const missing = packs.filter((p) => !p.files.length);
if (missing.length) throw new Error(`No files for: ${missing.map((p) => p.dir).join(", ")}`);
const out = {
  source: { name: "Kenney (kenney.nl)", license: "CC0 1.0 (public domain)", mirror: REPO, commit: COMMIT, baseUrl: `https://raw.githubusercontent.com/${REPO}/${COMMIT}/` },
  packs,
};
const target = path.resolve("packages/mcp/library/kenney.json");
writeFileSync(target, JSON.stringify(out) + "\n");
console.log(`Wrote ${target}: ${packs.reduce((n, p) => n + p.files.length, 0)} files, ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);
