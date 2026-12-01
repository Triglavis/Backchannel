import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { centroid, isReliable, linkClusters, nearestInterest, nearestNode } from "../../topics/hierarchy.mjs";
import { INTERESTS } from "../../topics/interests.mjs";

function unit(degrees) {
  const radians = degrees * Math.PI / 180;
  return Float32Array.of(Math.cos(radians), Math.sin(radians));
}

test("centroid is the normalized mean", () => {
  const c = centroid([Float32Array.of(1, 0), Float32Array.of(0, 1)]);
  assert.ok(Math.abs(c[0] - Math.SQRT1_2) < 1e-6 && Math.abs(c[1] - Math.SQRT1_2) < 1e-6);
  assert.throws(() => centroid([]));
});

test("complete linkage refuses a chain", () => {
  const clusters = linkClusters([{ id: "a", vector: unit(0) }, { id: "b", vector: unit(35) }, { id: "c", vector: unit(70) }], 0.8);
  assert.ok(clusters.every((cluster) => cluster.length < 3));
  assert.deepEqual(clusters, linkClusters([{ id: "c", vector: unit(70) }, { id: "b", vector: unit(35) }, { id: "a", vector: unit(0) }], 0.8));
});

test("nearestNode returns null below the threshold", () => {
  assert.equal(nearestNode(Float32Array.of(1, 0), [{ id: "n", centroid: Float32Array.of(0, 1) }], 0.5), null);
  assert.equal(nearestNode(unit(10), [{ id: "far", centroid: unit(40) }, { id: "near", centroid: unit(20) }], 0.5), "near");
});

test("nearestInterest picks the closest centroid", () => {
  assert.equal(nearestInterest(unit(80), new Map([["world", unit(0)], ["sports", unit(90)]])), "sports");
});

test("reliable needs three pages from three domains", () => {
  assert.equal(isReliable([{ domain: "a" }, { domain: "a" }, { domain: "b" }]), false);
  assert.equal(isReliable([{ domain: "a" }, { domain: "b" }, { domain: "c" }]), true);
});

test("interests match the userscript's topics in order", async () => {
  const script = await readFile(new URL("../../HNewhere.user.js", import.meta.url), "utf8");
  const ids = [...script.match(/const TOPICS = \[([\s\S]*?)\];/)[1].matchAll(/id: "([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(INTERESTS.map(({ id }) => id), ids);
  assert.ok(INTERESTS.every(({ seeds }) => seeds.length === 40 && new Set(seeds).size === 40));
});
