export interface GalleryPackage {
  id: string;
  name: string;
  version: string;
  description: string;
  npmUrl: string;
  publishedAt?: string;
  downloadsLastMonth: number | null;
  preview?: string;
}

export type GalleryPage = { total: number; from: number; packages: GalleryPackage[] };

// npm can return related packages even when none of the query terms match.
export function packageMatches(query: string, ...fields: (string | undefined)[]): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/);
  const text = fields.join(" ").toLowerCase();
  return terms.every(term => text.includes(term));
}
