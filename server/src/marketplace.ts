const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const versionNumber = /^\d+\.\d+\.\d+(?:-[\w-]+(?:\.[\w-]+)*)?(?:\+[\w-]+(?:\.[\w-]+)*)?$/;

export function catalogRelease(name: unknown, version: unknown) {
  return typeof name === "string" && name.length <= 214 && packageName.test(name)
    && typeof version === "string" && version.length <= 256 && versionNumber.test(version);
}

export function packageDependencies(pkg: Record<string, unknown>) {
  return ["dependencies", "peerDependencies", "optionalDependencies"].flatMap(kind => {
    const group = pkg[kind];
    if (!group || typeof group !== "object" || Array.isArray(group)) return [];
    return Object.entries(group).filter(([name]) => catalogRelease(name, "0.0.0"))
      .map(([name, range]) => ({
        name, kind, optional: kind === "optionalDependencies" ||
          (kind === "peerDependencies" && (pkg.peerDependenciesMeta as Record<string,{optional?:boolean}>)?.[name]?.optional === true),
        range: typeof range === "string" && /^[a-z0-9. <>~^|=*+-]{1,100}$/i.test(range) ? range : "Custom source",
      }));
  });
}

// Read public npm release metadata only on request. Do not fetch arbitrary
// registry URLs, package scripts, repository links or tarballs for previews.
export async function availableVersions(name: string, matches: (deps: ReturnType<typeof packageDependencies>) => boolean) {
  if (!catalogRelease(name, "0.0.0")) throw Error("Invalid npm package.");
  const response = await fetch("https://registry.npmjs.org/" + encodeURIComponent(name), {
    signal: AbortSignal.timeout(15000), redirect: "error", headers: { Accept: "application/vnd.npm.install-v1+json" },
  });
  if (!response.ok) throw Error("Couldn’t load npm releases.");
  const data = await response.json() as { name?: string; versions?: Record<string, unknown>; "dist-tags"?: { latest?: string } };
  if (data.name !== name || !data.versions) throw Error("Unexpected npm release list.");
  const latest = data["dist-tags"]?.latest;
  const versions = Object.keys(data.versions).filter(v => catalogRelease(name, v)).reverse();
  const ordered = latest && versions.includes(latest) ? [latest, ...versions.filter(v => v !== latest)] : versions;
  const compatible = ordered.find(v => {
    const candidate = data.versions![v];
    return candidate && typeof candidate === "object" && matches(packageDependencies(candidate as Record<string,unknown>));
  });
  return { versions: ordered, compatible };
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
  return { name, source: "npm:" + name + "@" + pkg.version, dependencies: packageDependencies(pkg) };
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
