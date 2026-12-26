import { readFile } from "node:fs/promises";

const pageUrl = process.env.PAGE_URL;
if (!pageUrl) throw new Error("PAGE_URL is required");
const projects = JSON.parse(await readFile(new URL("../data/projects.json", import.meta.url), "utf8"));
const baseUrl = pageUrl.endsWith("/") ? pageUrl : pageUrl + "/";
const checks = [
  { path: "fa/works/", projects, label: "all works page" },
  { path: "fa/", projects: projects.filter(project => project.category === "video"), label: "homepage video section" },
];
const deadline = Date.now() + 4 * 60 * 1000;
let lastProblem = "published HTML is not yet available";

while (Date.now() < deadline) {
  try {
    for (const check of checks) {
      const target = new URL(check.path, baseUrl);
      const response = await fetch(target, { cache: "no-store", headers: { "cache-control": "no-cache" } });
      if (!response.ok) throw new Error(check.label + " returned HTTP " + response.status);
      const html = await response.text();
      const missing = check.projects.filter(project => {
        const slug = String(project.slug || project.id).replace(/["&<>]/g, "");
        return !html.includes('data-id="' + slug + '"');
      }).map(project => String(project.slug || project.id));
      if (missing.length) throw new Error(check.label + " is missing portfolio IDs: " + missing.join(", "));
    }
    for (const project of projects) {
      if (!project.cover) throw new Error("portfolio item has no cover: " + project.slug);
      const assetUrl = new URL(project.cover, baseUrl);
      const asset = await fetch(assetUrl, { method: "HEAD", cache: "no-store" });
      if (!asset.ok) throw new Error("cover asset unavailable for " + project.slug + " (HTTP " + asset.status + ")");
    }
    console.log("Published portfolio verified:", projects.length, "works, homepage videos, and all cover assets.");
    process.exit(0);
  } catch (error) {
    lastProblem = String(error.message || error);
    await new Promise(resolve => setTimeout(resolve, 10000));
  }
}
throw new Error("GitHub Pages post-deploy verification failed: " + lastProblem);
