import { encodePng, newBitmap } from "../assets";
import { AssetLibrary, type AssetFetcher } from "../library";

/**
 * Stands in for the asset library's downloads in tests (no network): every file is a solid PNG
 * with the size the index gives it. `fetched` records the paths asked for.
 */
export function fakeAssetFetcher(): AssetFetcher & { fetched: string[] } {
  const sizes = new Map<string, [number, number]>();
  for (const p of new AssetLibrary(async () => new Uint8Array()).packs) for (const [rel, w, h] of p.files) sizes.set(`${p.dir}/${rel}`, [w, h]);
  const fetched: string[] = [];
  const fn = async (rel: string) => {
    fetched.push(rel);
    const [w, h] = sizes.get(rel) ?? [8, 8];
    const bmp = newBitmap(w, h);
    for (let i = 0; i < bmp.data.length; i += 4) bmp.data.set([200, 100, 50, 255], i);
    return encodePng(bmp);
  };
  return Object.assign(fn, { fetched });
}
