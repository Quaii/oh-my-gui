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
