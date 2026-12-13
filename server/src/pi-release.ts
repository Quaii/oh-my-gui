// Only compare against a stable npm release. Prereleases of the same version
// precede it, and build metadata does not affect the ordering.
export function compareStable(installed: string, latest: string) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/.exec(installed);
  if (!match || !/^\d+\.\d+\.\d+$/.test(latest)) throw Error("Unexpected Pi version format.");
  const parts = latest.split(".");
  for (let i = 0; i < 3; i++) {
    const delta = Number(match[i + 1]) - Number(parts[i]);
    if (delta) return delta < 0 ? "available" : "ahead";
  }
  return match[4] ? "available" : "current";
}

export const piPackage = "@earendil-works/pi-coding-agent";
export async function latestPiRelease() {
  const response = await fetch("https://registry.npmjs.org/" + encodeURIComponent(piPackage) + "/latest", {
    signal: AbortSignal.timeout(10000), redirect: "error", cache: "no-store",
  });
  if (!response.ok) throw Error("Registry unavailable");
  const release = await response.json() as { name?: string; version?: string; dependencies?: Record<string, string>; dist?: { integrity?: string } };
  if (release.name !== piPackage || !release.version) throw Error("Invalid registry response");
  if (!/^\d+\.\d+\.\d+$/.test(release.version)) throw Error("No stable Pi release was reported.");
  return {
    version: release.version,
    aiVersion: release.dependencies?.[piAI],
    integrity: release.dist?.integrity,
  };
}

export const piAI = "@earendil-works/pi-ai";
export type PiRelease = Awaited<ReturnType<typeof latestPiRelease>>;
