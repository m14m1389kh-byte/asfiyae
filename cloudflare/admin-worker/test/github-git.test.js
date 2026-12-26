import test from "node:test";
import assert from "node:assert/strict";
import { createPortfolioCommit } from "../src/github-git.js";

const parentSha = "a".repeat(40);
const commitSha = "b".repeat(40);
function response(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return data; } };
}

test("portfolio files and deletions are committed through one Git tree and one ref update", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options, body: options.body ? JSON.parse(options.body) : null });
    if (url.endsWith("/git/commits/" + parentSha)) return response({ tree: { sha: "tree-parent" } });
    if (url.endsWith("/git/blobs")) return response({ sha: "blob-" + calls.length });
    if (url.endsWith("/git/trees")) return response({ sha: "tree-next" });
    if (url.endsWith("/git/commits") && options.method === "POST") return response({ sha: commitSha });
    if (url.endsWith("/git/refs/heads/main") && options.method === "PATCH") return response({ ref: "refs/heads/main" });
    throw new Error("unexpected GitHub API request: " + url);
  };
  const files = new Map([
    ["data/projects.json", new TextEncoder().encode("[]\n")],
    ["public/media/portfolio/alpha.png", new Uint8Array([1, 2, 3])],
    ["public/media/portfolio/old.png", null],
  ]);
  const result = await createPortfolioCommit({
    owner: "owner", repo: "repo", branch: "main", token: "test-token",
    parentSha, message: "Publish portfolio changes", files, fetchImpl,
  });
  assert.equal(result, commitSha);
  const treeCall = calls.find(call => call.url.endsWith("/git/trees"));
  assert.equal(treeCall.body.base_tree, "tree-parent");
  assert.equal(treeCall.body.tree.length, 3);
  assert.equal(treeCall.body.tree[2].sha, null);
  const refCall = calls.find(call => call.url.endsWith("/git/refs/heads/main"));
  assert.equal(refCall.body.force, false);
  assert.equal(calls.filter(call => call.url.endsWith("/git/commits") && call.options.method === "POST").length, 1);
});

test("non-fast-forward branch update is surfaced as a retryable conflict", async () => {
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith("/git/commits/" + parentSha)) return response({ tree: { sha: "tree-parent" } });
    if (url.endsWith("/git/blobs")) return response({ sha: "blob" });
    if (url.endsWith("/git/trees")) return response({ sha: "tree-next" });
    if (url.endsWith("/git/commits") && options.method === "POST") return response({ sha: commitSha });
    if (url.endsWith("/git/refs/heads/main") && options.method === "PATCH") return response({ message: "Update is not a fast forward" }, 422);
    throw new Error("unexpected GitHub API request: " + url);
  };
  await assert.rejects(() => createPortfolioCommit({
    owner: "owner", repo: "repo", token: "test-token", parentSha,
    files: new Map([["data/projects.json", new Uint8Array([1])]]), fetchImpl,
  }), /github_ref_conflict/);
});

test("unsafe paths and malformed commits are rejected before making API calls", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return response({}); };
  await assert.rejects(() => createPortfolioCommit({
    owner: "owner", repo: "repo", token: "test-token", parentSha,
    files: new Map([["../secret", new Uint8Array([1])]]), fetchImpl,
  }), /invalid_portfolio_path/);
  assert.equal(calls, 1); // parent commit is read before validating tree entries
  await assert.rejects(() => createPortfolioCommit({
    owner: "owner", repo: "repo", token: "test-token", parentSha: "bad",
    files: new Map([["data/projects.json", new Uint8Array([1])]]), fetchImpl,
  }), /invalid_portfolio_commit_input/);
});
