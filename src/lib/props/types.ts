import type { Vec3 } from '#lib/model-types.js';

export interface ModelAsset {
  readonly id: string;
  readonly name: string;
  readonly sourceName: string;
  readonly dimensions: Vec3;
  readonly triangleCount: number;
  readonly partCount: number;
}

export interface PropMaterial {
  readonly name: string;
  readonly color: string;
  readonly opacity: number;
  readonly roughness: number;
  readonly metalness: number;
}

export interface PropPart {
  readonly positions: readonly number[];
  readonly normals: readonly number[];
  readonly uvs: readonly number[];
  readonly indices: readonly number[];
  readonly material: PropMaterial;
}

/** Static geometry in metres, Y-up, centred in XZ with its base at Y=0. */
export interface PropMesh {
  readonly version: 1;
  readonly parts: readonly PropPart[];
}

export type AssetData = Readonly<Record<string, string>>;
export type AssetMeshes = Readonly<Record<string, PropMesh>>;

export interface ImportedProp {
  readonly asset: ModelAsset;
  readonly data: string;
  readonly quantity: number;
}

export interface PropImport {
  readonly sourceName: string;
  readonly props: readonly ImportedProp[];
  readonly ignoredGroups: number;
}

export const ASSET_ID = /^asset-[a-f0-9]{64}$/;
export const MAX_ASSETS = 24;
export const MAX_ASSET_TRIANGLES = 50_000;
export const MAX_ASSET_CATALOG_TRIANGLES = 150_000;
export const MAX_ASSET_PARTS = 16;
export const MAX_ASSET_VERTICES = 100_000;
export const MAX_ASSET_JSON_BYTES = 6_000_000;
export const MAX_ASSET_DATA_CHARS = 1_500_000;
export const MAX_SESSION_ASSET_DATA_CHARS = 3_000_000;
export const MAX_PROP_TRIANGLES = 500_000;
export const MAX_PROJECT_FILE_BYTES = 2_000_000;
