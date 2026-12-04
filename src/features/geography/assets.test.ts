import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import provenance from "./assets/provenance.json";
import countries from "./assets/countries.json";
import states from "./assets/us-states.json";

/** A region's rings as drawn: its path's M…L…Z polygons in SVG units. */
const rings = (d: string) =>
  d
    .split("Z")
    .filter(Boolean)
    .map((ring) => [...ring.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)] as const));
/** Shoelace area of every ring, each closing back to its first point. */
const area = (d: string) =>
  rings(d).reduce((sum, ring) => {
    let [previous] = ring.slice(-1);
    let twice = 0;
    for (const point of ring) {
      if (previous) twice += previous[0] * point[1] - point[0] * previous[1];
      previous = point;
    }
    return sum + Math.abs(twice) / 2;
  }, 0);

it("ships licensed, versioned geometry with intact checksums and a bounded map-only payload", () => {
  let bytes = 0;
  for (const asset of provenance) {
    const data = readFileSync(new URL(`./assets/${asset.asset}`, import.meta.url));
    expect(createHash("sha256").update(data).digest("hex")).toBe(asset.asset_sha256);
    expect(asset.version).toBe("5.1.1");
    expect(asset.license).toBe("Public domain");
    const geometry = JSON.parse(data.toString());
    expect(Object.keys(geometry.paths)).toHaveLength(asset.codes);
    bytes += gzipSync(data, { level: 9 }).byteLength;
  }
  expect(bytes).toBeLessThan(200 * 1024);
  // Geometry and its names load on demand with the map, never with the page.
  const shapes = readFileSync(new URL("./map-shapes.tsx", import.meta.url), "utf8");
  for (const file of ["countries", "countries-codes", "us-states", "us-states-codes"])
    expect(shapes).toContain(`import("./assets/${file}.json")`);
  expect(shapes).not.toMatch(/from "\.\/assets\//);
});

it("draws destinations in their true shape and relative size", () => {
  // Colorado is close to a rectangle about 1.3 times as wide as it is tall on the ground.
  const colorado = rings(states.paths.CO).flat();
  const [xs, ys] = [colorado.map(([x]) => x), colorado.map(([, y]) => y)];
  expect((Math.max(...xs) - Math.min(...xs)) / (Math.max(...ys) - Math.min(...ys))).toBeCloseTo(1.3, 0);
  // Equal-area: Greenland is 0.28 of Australia and Montana 0.55 of Texas on the ground, whatever their latitude.
  expect(area(countries.paths.GL) / area(countries.paths.AU)).toBeCloseTo(0.28, 1);
  expect(area(states.paths.MT) / area(states.paths.TX)).toBeCloseTo(0.55, 1);
  // No shipping destination is in Antarctica, so the world map spends no height on it.
  expect(countries.paths).not.toHaveProperty("AQ");
});
