function encodeBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

export async function createPortfolioCommit({ owner, repo, branch = "main", token, parentSha, message, files, fetchImpl = fetch }) {
  if (!owner || !repo || !token || !/^[a-f0-9]{40}$/.test(parentSha || "") || !(files instanceof Map) || files.size === 0) {
    throw new Error("invalid_portfolio_commit_input");
  }
  for (const [path, bytes] of files) {
    if (typeof path !== "string" || !path || path.startsWith("/") || path.split("/").some(part => !part || part === "." || part === "..")) {
      throw new Error("invalid_portfolio_path");
    }
    if (bytes !== null && !(bytes instanceof Uint8Array)) throw new Error("invalid_portfolio_blob");
  }
  const api = "https://api.github.com";
  const base = "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
  const headers = {
    authorization: "Bearer " + token,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "asfiyae-admin",
  };
  async function request(path, options = {}) {
    const response = await fetchImpl(api + path, {
      ...options,
      headers: Object.assign({}, headers, options.body ? { "content-type": "application/json" } : {}, options.headers || {}),
    });
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error("github_api_" + response.status);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  const parent = await request(base + "/git/commits/" + parentSha);
  const entries = [];
  for (const [path, bytes] of files) {
    if (bytes === null) {
      entries.push({ path, mode: "100644", type: "blob", sha: null });
      continue;
    }
    const blob = await request(base + "/git/blobs", {
      method: "POST",
      body: JSON.stringify({ content: encodeBase64(bytes), encoding: "base64" }),
    });
    entries.push({ path, mode: "100644", type: "blob", sha: blob.sha });
  }
  const tree = await request(base + "/git/trees", {
    method: "POST",
    body: JSON.stringify({ base_tree: parent.tree.sha, tree: entries }),
  });
  const commit = await request(base + "/git/commits", {
    method: "POST",
    body: JSON.stringify({ message, tree: tree.sha, parents: [parentSha] }),
  });
  try {
    await request(base + "/git/refs/heads/" + encodeURIComponent(branch), {
      method: "PATCH",
      body: JSON.stringify({ sha: commit.sha, force: false }),
    });
  } catch (error) {
    if (error.status === 409 || error.status === 422) throw new Error("github_ref_conflict");
    throw error;
  }
  return commit.sha;
}
