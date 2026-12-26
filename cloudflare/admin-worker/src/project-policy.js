function isAparatVideoUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || !(url.hostname === "aparat.com" || url.hostname.endsWith(".aparat.com"))) return false;
    return /^\\/v\\/[A-Za-z0-9]+(?:\\/.*)?$/.test(url.pathname) ||
      /^\\/video\\/video\\/embed\\/videohash\\/[A-Za-z0-9]+(?:\\/.*)?$/.test(url.pathname);
  } catch { return false; }
}

export function cleanProjects(value, existingProjects = []) {
  if (!Array.isArray(value) || value.length > 500) throw new Error("invalid_projects");
  const previous = new Map(existingProjects.map(item => [String(item.slug || item.id), item]));
  const slugs = new Set();
  return value.map(p => {
    if (!p || typeof p !== "object") throw new Error("invalid_project");
    const slug = String(p.slug || p.id || "").toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(slug) || slugs.has(slug)) throw new Error("invalid_slug");
    slugs.add(slug);
    if (!["video","ai-video","poster"].includes(p.category)) throw new Error("invalid_category");
    if (p.category !== "poster" && !["vertical","horizontal"].includes(p.orientation)) throw new Error("invalid_orientation");
    const title = { fa: String(p.title?.fa || "").slice(0,160), en: String(p.title?.en || "").slice(0,160) };
    const description = { fa: String(p.description?.fa || "").slice(0,2000), en: String(p.description?.en || "").slice(0,2000) };
    if (!title.fa) throw new Error("title_required");
    if (!p.cover || !/^media\\/portfolio\\/[a-z0-9-]+\\.(?:jpg|jpeg|png|webp|gif|avif)$/.test(p.cover)) throw new Error("cover_image_required");
    if (p.category !== "poster" && !isAparatVideoUrl(p.videoUrl)) throw new Error("valid_aparat_url_required");
    const out = { ...(previous.get(slug) || {}), id: slug, slug, category: p.category, title, description, cover: p.cover };
    if (p.category !== "poster") {
      out.orientation = p.orientation;
      out.videoUrl = p.videoUrl;
    } else {
      delete out.orientation;
      delete out.videoUrl;
    }
    return out;
  });
}

function comparableProject(project) {
  const fields = ["slug", "category", "title", "description", "orientation", "cover", "videoUrl"];
  return JSON.stringify(Object.fromEntries(fields.map(key => [key, project[key] ?? null])));
}

export function getProjectChanges(baseProjects, desiredProjects) {
  const base = new Map(baseProjects.map(item => [item.slug, item]));
  const desired = new Map(desiredProjects.map(item => [item.slug, item]));
  return {
    added: [...desired.keys()].filter(slug => !base.has(slug)),
    removed: [...base.keys()].filter(slug => !desired.has(slug)),
    changed: [...desired.keys()].filter(slug => base.has(slug) && comparableProject(base.get(slug)) !== comparableProject(desired.get(slug))),
  };
}

export function applyProjectChanges(currentProjects, baseProjects, desiredProjects) {
  const changes = getProjectChanges(baseProjects, desiredProjects);
  const current = new Map(currentProjects.map(item => [item.slug, item]));
  for (const slug of changes.removed) {
    const latest = current.get(slug);
    if (!latest) continue;
    const base = baseProjects.find(item => item.slug === slug);
    if (comparableProject(latest) !== comparableProject(base)) throw new Error("project_conflict");
    current.delete(slug);
  }
  for (const slug of changes.changed) {
    const base = baseProjects.find(item => item.slug === slug);
    const desired = desiredProjects.find(item => item.slug === slug);
    const latest = current.get(slug);
    if (!latest) throw new Error("project_conflict");
    const latestValue = comparableProject(latest);
    if (latestValue === comparableProject(desired)) continue;
    if (latestValue !== comparableProject(base)) throw new Error("project_conflict");
    current.set(slug, { ...latest, ...desired });
  }
  for (const slug of changes.added) {
    const desired = desiredProjects.find(item => item.slug === slug);
    const latest = current.get(slug);
    if (latest) {
      if (comparableProject(latest) !== comparableProject(desired)) throw new Error("project_conflict");
      continue;
    }
    current.set(slug, desired);
  }
  return [...current.values()];
}
