import { readFile } from "node:fs/promises";

const pageUrl = process.env.PAGE_URL;
if (!pageUrl) throw new Error("PAGE_URL is required");
const projects = JSON.parse(await readFile(new URL("../data/projects.json", import.meta.url), "utf8"));
const baseUrl = pageUrl.endsWith("/") ? pageUrl : pageUrl + "/";
const galleryProjects = projects.filter(project => project.cover && project.isSample !== true && project.sample !== true && project.status !== "sample");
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

      if (check.path === "fa/") {
        const data = html.match(/<script\\b[^>]*class="lab-data"[^>]*>([\\s\\S]*?)<\\/script>/);
        if (!data) throw new Error("homepage is missing the rotating gallery data");
        const gallery = JSON.parse(data[1]);
        const version = html.match(/data-version="([a-f0-9]{16})"/)?.[1];
        if (!version) throw new Error("homepage rotating gallery has no content version");
        const galleryIds = new Set(gallery.map(item => String(item.id || "")));
        const missingGallery = galleryProjects
          .filter(project => !galleryIds.has(String(project.slug || project.id)))
          .map(project => String(project.slug || project.id));
        if (missingGallery.length) throw new Error("rotating gallery is missing project IDs: " + missingGallery.join(", "));
        const staleImages = gallery.filter(item => item.image && new URL(item.image, target).searchParams.get("v") !== version);
        if (staleImages.length) throw new Error("rotating gallery contains unversioned or stale cover URLs");
      }
    }
    for (const project of projects) {
      if (!project.cover) throw new Error("portfolio item has no cover: " + project.slug);
      const assetUrl = new URL(project.cover, baseUrl);
      const asset = await fetch(assetUrl, { method: "HEAD", cache: "no-store" });
      if (!asset.ok) throw new Error("cover asset unavailable for " + project.slug + " (HTTP " + asset.status + ")");
    }
    const homepage = await fetch(new URL("fa/", baseUrl), { cache: "no-store", headers: { "cache-control": "no-cache" } });
    const homepageHtml = await homepage.text();
    const galleryData = homepageHtml.match(/<script\\b[^>]*class="lab-data"[^>]*>([\\s\\S]*?)<\\/script>/);
    if (!galleryData) throw new Error("homepage rotating gallery data is unavailable");
    const gallery = JSON.parse(galleryData[1]);
    for (const item of gallery.filter(item => item.image)) {
      const image = await fetch(new URL(item.image, baseUrl), { method: "HEAD", cache: "no-store" });
      if (!image.ok) throw new Error("versioned rotating gallery image unavailable for " + item.id + " (HTTP " + image.status + ")");
    }
    console.log("Published portfolio verified:", projects.length, "works, homepage videos, rotating gallery records, versioned images, and all cover assets.");
    process.exit(0);
  } catch (error) {
    lastProblem = String(error.message || error);
    await new Promise(resolve => setTimeout(resolve, 10000));
  }
}
throw new Error("GitHub Pages post-deploy verification failed: " + lastProblem);
