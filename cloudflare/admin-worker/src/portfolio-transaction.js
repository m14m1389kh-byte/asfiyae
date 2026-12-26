const MEDIA_PATH_RE = /^media\/portfolio\/[a-z0-9-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/;

export function getUnreferencedMediaPaths(previousProjects, nextProjects) {
  const next = new Set(nextProjects.map(project => project.cover).filter(value => typeof value === "string"));
  return [...new Set(previousProjects.map(project => project.cover).filter(value =>
    typeof value === "string" && MEDIA_PATH_RE.test(value) && !next.has(value)
  ))];
}

export function validatePortfolioImage({ slug, mime, bytes, maxBytes = 8 * 1024 * 1024 }) {
  const extensions = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
  };
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(String(slug || ""))) throw new Error("invalid_slug");
  const extension = extensions[mime];
  if (!extension || !(bytes instanceof Uint8Array) || bytes.byteLength < 16 || bytes.byteLength > maxBytes) {
    throw new Error("invalid_image_upload");
  }
  const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  const valid = mime === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    : mime === "image/png" ? ascii(0, 8) === String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10)
    : mime === "image/webp" ? ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP"
    : mime === "image/gif" ? ["GIF87a", "GIF89a"].includes(ascii(0, 6))
    : mime === "image/avif" ? ascii(4, 8) === "ftyp" && ["avif", "avis"].includes(ascii(8, 12))
    : false;
  if (!valid) throw new Error("invalid_image_file");
  return { path: "media/portfolio/" + slug + "." + extension, extension, mime, bytes: bytes.byteLength };
}

export function makePortfolioCommitFiles(projects, image, previousProjects) {
  const files = new Map();
  files.set("data/projects.json", new TextEncoder().encode(JSON.stringify(projects, null, 2) + "\n"));
  if (image) files.set("public/" + image.path, image.bytes);
  const removed = getUnreferencedMediaPaths(previousProjects, projects);
  for (const path of removed) files.set("public/" + path, null);
  return files;
}
