import test from "node:test";
import assert from "node:assert/strict";
import { applyProjectChanges, cleanProjects, getProjectChanges } from "../src/project-policy.js";

const poster = (slug, title = slug) => ({
  id: slug, slug, category: "poster", title: { fa: title, en: title },
  description: { fa: "", en: "" }, cover: "media/portfolio/" + slug + ".webp",
});

test("empty public portfolio data stays empty instead of restoring placeholder works", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../../../src/components/Portfolio.astro", import.meta.url), "utf8");
  assert.match(source, /const list = real\.map/);
  assert.doesNotMatch(source, /Array\.from\(\{ length: SAMPLES/);
  assert.match(source, /t\.noWorks/);
});

test("deleting a project removes it while preserving a concurrent change to another project", () => {
  const a = poster("alpha"), b = poster("beta");
  const base = [a, b];
  const desired = [b];
  const latestB = { ...b, title: { fa: "بتا ویرایش‌شده", en: "beta edited" } };
  const merged = applyProjectChanges([a, latestB], base, desired);
  assert.deepEqual(merged, [latestB]);
});

test("repeated deletion is idempotent after another request already removed the project", () => {
  const a = poster("alpha");
  assert.deepEqual(applyProjectChanges([], [a], []), []);
});

test("conflicting edits to the same project are rejected rather than overwriting newer content", () => {
  const a = poster("alpha");
  const desired = poster("alpha", "ویرایش من");
  const concurrent = poster("alpha", "ویرایش همزمان");
  assert.throws(() => applyProjectChanges([concurrent], [a], [desired]), /project_conflict/);
});

test("editing retains existing non-form metadata and normalizes category-specific fields", () => {
  const old = { ...poster("alpha"), media: ["media/portfolio/alpha.mp4"], customLabel: "retained", orientation: "horizontal" };
  const edited = { ...old, title: { fa: "عنوان تازه", en: "New title" } };
  const cleaned = cleanProjects([edited], [old])[0];
  assert.equal(cleaned.customLabel, "retained");
  assert.deepEqual(cleaned.media, old.media);
  assert.equal(cleaned.title.fa, "عنوان تازه");
  const changedToPoster = cleanProjects([{ ...edited, category: "poster" }], [old])[0];
  assert.equal("orientation" in changedToPoster, false);
});

test("change classification separates add, remove and update", () => {
  const a = poster("alpha"), b = poster("beta"), updated = poster("alpha", "new");
  assert.deepEqual(getProjectChanges([a], [updated, b]), {
    added: ["beta"], removed: [], changed: ["alpha"],
  });
});
