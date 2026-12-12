import { minimumDownloads, minimumStars, picks, type Listing, type PickInfo } from "../../shared/marketplace.ts";

async function metadata(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { accept: "application/json" } });
  if (!res.ok) throw new Error("Metadata unavailable");
  return res.json();
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// A repository may host many packages. Require independent adoption of the npm package too.
export async function inspectPick(pick: PickInfo): Promise<Listing> {
  const id = encodeURIComponent(pick.name);
  const [pkg, stats, repo] = await Promise.all([
    metadata("https://registry.npmjs.org/" + id + "/" + pick.version).catch(() => null),
    metadata("https://api.npmjs.org/downloads/point/last-week/" + id).catch(() => null),
    metadata("https://api.github.com/repos/" + pick.repo).catch(() => null),
  ]);
  const downloads = stats?.package === pick.name ? count(stats.downloads) : null;
  const stars = typeof repo?.full_name === "string" && repo.full_name.toLowerCase() === pick.repo.toLowerCase() ? count(repo.stargazers_count) : null;
  const source = String(pkg?.repository?.url ?? pkg?.repository ?? "").replace(/^git\+/, "").replace(/\.git$/, "");
  let blocked = null;
  if (!pkg || downloads === null || stars === null) blocked = "Could not verify this release. Try again later.";
  else if (downloads < minimumDownloads || stars < minimumStars) blocked = "Below the marketplace adoption minimum.";
  else if (pkg.name !== pick.name || pkg.version !== pick.version || pkg.license !== pick.license ||
      source !== "https://github.com/" + pick.repo || !Array.isArray(pkg.keywords) || !pkg.keywords.includes("pi-package") ||
      !Array.isArray(pkg.pi?.extensions) || pkg.deprecated || repo.archived || repo.disabled ||
      ["preinstall", "install", "postinstall"].some(key => pkg.scripts?.[key])) {
    blocked = "Release metadata needs review.";
  }
  return { ...pick, downloads, stars, blocked };
}

let cached: { fetchedAt: number; result: Promise<Listing[]> } | undefined;
export function marketplace(refresh = false) {
  const maxAge = refresh ? 10_000 : 15 * 60_000;
  if (!cached || Date.now() - cached.fetchedAt >= maxAge) {
    cached = { fetchedAt: Date.now(), result: Promise.all(picks.map(inspectPick)) };
  }
  return cached.result;
}

export async function verifyInstall(source: string) {
  const pick = picks.find(item => source === "npm:" + item.name + "@" + item.version);
  if (!pick) throw new Error("Choose an exact release from the Marketplace shortlist.");
  const listing = await inspectPick(pick);
  if (listing.blocked) throw new Error(listing.blocked);
  return listing;
}
