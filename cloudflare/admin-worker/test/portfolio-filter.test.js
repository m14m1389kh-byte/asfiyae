import test from "node:test";
import assert from "node:assert/strict";
import { resolvePortfolioSize } from "../../../src/utils/portfolio-filter.js";

test("homepage shows both video orientations by default", () => {
  assert.equal(resolvePortfolioSize("home", "video"), "");
  assert.equal(resolvePortfolioSize("home", "ai-video"), "");
});

test("homepage respects an explicitly selected video orientation", () => {
  assert.equal(resolvePortfolioSize("home", "video", "horizontal"), "horizontal");
  assert.equal(resolvePortfolioSize("home", "video", "vertical"), "vertical");
});

test("all-works page retains the vertical default for video categories", () => {
  assert.equal(resolvePortfolioSize("works", "video"), "vertical");
  assert.equal(resolvePortfolioSize("works", "ai-video"), "vertical");
  assert.equal(resolvePortfolioSize("works", "video", "horizontal"), "horizontal");
});

test("poster and unselected categories never retain a video orientation", () => {
  assert.equal(resolvePortfolioSize("home", "poster", "horizontal"), "");
  assert.equal(resolvePortfolioSize("works", "", "vertical"), "");
});
