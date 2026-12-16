// These CommonJS packages expose their public API through the ESM default import.
// Static imports let the Windows bootstrap resolve them in the managed runtime.
declare module "proper-lockfile" {
  const lockfile: {
    lock(file: string, options: { stale: number; retries: number }): Promise<() => Promise<void>>;
    lockSync(file: string, options: { realpath: boolean }): () => void;
  };
  export default lockfile;
}

declare module "semver" {
  const semver: {
    satisfies(version: string, range: string): boolean;
    validRange(range: string): string | null;
  };
  export default semver;
}
