const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const versionNumber = /^\d+\.\d+\.\d+(?:-[\w-]+(?:\.[\w-]+)*)?(?:\+[\w-]+(?:\.[\w-]+)*)?$/;

export function catalogRelease(name: unknown, version: unknown) {
  return typeof name === "string" && name.length <= 214 && packageName.test(name)
    && typeof version === "string" && version.length <= 256 && versionNumber.test(version);
}

// Resolve unversioned CLI-style sources once. Persist the exact release checked here.
export async function verifyInstall(source: string) {
  const spec = source.startsWith("npm:") ? source.slice(4) : "";
  const split = spec.lastIndexOf("@");
  const name = split > 0 ? spec.slice(0, split) : spec;
  const version = split > 0 ? spec.slice(split + 1) : undefined;
  if (!catalogRelease(name, version ?? "0.0.0")) throw Error("Choose a Pi package from npm.");
  const url = "https://registry.npmjs.org/" + encodeURIComponent(name) + "/" + (version ?? "latest");
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: "error" });
  if (!response.ok) throw Error("Could not verify this release on npm. Refresh the catalog and try again.");
  const pkg: any = await response.json();
  if (pkg?.name !== name || !catalogRelease(name, pkg.version) || (version && pkg.version !== version) ||
      !Array.isArray(pkg.keywords) || !pkg.keywords.includes("pi-package")) {
    throw Error("This release does not match the Pi catalog. Refresh and try again.");
  }
  return { name, source: "npm:" + name + "@" + pkg.version };
}

// Pi resolves the package's declared artwork. Never fetch publisher-supplied URLs
// on the local server. Only return public image hosts to the webview.
const mediaHosts = new Set(["raw.githubusercontent.com", "user-images.githubusercontent.com",
  "github.com", "cdn.jsdelivr.net", "pi.dev", "i.imgur.com", "unpkg.com"]);
export async function packagePreviews(names: string[]) {
  const params = new URLSearchParams();
  for (const name of new Set(names.slice(0, 16))) {
    if (name.length <= 214 && packageName.test(name)) params.append("name", name);
  }
  const images: Record<string, string> = Object.create(null);
  if (!params.size) return images;
  const response = await fetch("https://pi.dev/api/packages/preview-media?" + params, {
    signal: AbortSignal.timeout(5000), headers: { accept: "application/json" },
  });
  if (!response.ok) return images;
  const data: any = await response.json();
  for (const entry of Array.isArray(data?.previews) ? data.previews : []) {
    if (!names.includes(entry?.name) || typeof entry.media?.url !== "string") continue;
    const url = URL.parse(entry.media.url);
    if (url && url.protocol === "https:" && !url.username && !url.password && !url.port && mediaHosts.has(url.hostname)) {
      images[entry.name] = url.href;
    }
  }
  return images;
}
