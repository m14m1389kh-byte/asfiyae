import test from "node:test";
import assert from "node:assert/strict";
import { getUnreferencedMediaPaths, makePortfolioCommitFiles, validatePortfolioImage } from "../src/portfolio-transaction.js";

const project = (slug, cover = "media/portfolio/" + slug + ".png") => ({ slug, id: slug, category: "poster", title: { fa: slug, en: slug }, description: { fa: "", en: "" }, cover });

test("deletion removes only media that is no longer referenced", () => {
  const previous = [project("one"), project("two"), project("shared", "media/portfolio/shared.png")];
  const next = [project("two"), project("shared", "media/portfolio/shared.png")];
  assert.deepEqual(getUnreferencedMediaPaths(previous, next), ["media/portfolio/one.png"]);
});

test("shared cover media is never deleted while another project references it", () => {
  const previous = [project("one", "media/portfolio/shared.png"), project("two", "media/portfolio/shared.png")];
  assert.deepEqual(getUnreferencedMediaPaths(previous, [project("two", "media/portfolio/shared.png")]), []);
});

test("transaction plan writes projects and image together in one tree commit", () => {
  const bytes = new Uint8Array(20);
  bytes.set([137,80,78,71,13,10,26,10]);
  const image = { path: "media/portfolio/one.png", bytes };
  const files = makePortfolioCommitFiles([project("one")], image, []);
  assert.equal(files.has("data/projects.json"), true);
  assert.equal(files.has("public/media/portfolio/one.png"), true);
  assert.equal(files.size, 2);
});

test("image validation checks MIME, signature, size and safe slug", () => {
  const bytes = new Uint8Array(20);
  bytes.set([137,80,78,71,13,10,26,10]);
  assert.equal(validatePortfolioImage({ slug: "valid-slug", mime: "image/png", bytes }).path, "media/portfolio/valid-slug.png");
  assert.throws(() => validatePortfolioImage({ slug: "../bad", mime: "image/png", bytes }), /invalid_slug/);
  assert.throws(() => validatePortfolioImage({ slug: "valid-slug", mime: "image/jpeg", bytes }), /invalid_image_file/);
  assert.throws(() => validatePortfolioImage({ slug: "valid-slug", mime: "image/png", bytes: new Uint8Array(9) }), /invalid_image_upload/);
});

test("legacy unreferenced media path is ignored unless it matches the portfolio path allowlist", () => {
  const previous = [{ cover: "../secrets.txt" }, { cover: "media/portfolio/valid.webp" }];
  assert.deepEqual(getUnreferencedMediaPaths(previous, []), ["media/portfolio/valid.webp"]);
});
