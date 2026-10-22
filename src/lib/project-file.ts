import type { Scene } from './model-types.js';
import { createProject, parseProject, PROJECT_STORAGE_KEY, type Project } from './project.js';
import { m } from './paraglide/messages.js';
import { decodeAsset } from './props/codec.js';
import { MAX_ASSET_DATA_CHARS, MAX_PROJECT_FILE_BYTES, type AssetData, type AssetMeshes } from './props/types.js';

export interface ProjectDocument {
  readonly project: Project;
  readonly assetData: AssetData;
  readonly meshes: AssetMeshes;
}

interface ProjectStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function projectAssetData(project: Project, input: unknown): AssetData {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Invalid project asset data.');
  }
  const entries = Object.entries(input);
  if (entries.length !== project.assets.length || entries.some(([id]) => !project.assets.some((asset) => asset.id === id))) {
    throw new Error('Project mesh data must match its asset catalogue exactly.');
  }
  let characters = 0;
  const data: Record<string, string> = {};
  for (const [id, value] of entries) {
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error('Missing compressed prop mesh.');
    }
    characters += value.length;
    if (characters > MAX_ASSET_DATA_CHARS) {
      throw new Error('The prop library exceeds the local storage budget.');
    }
    data[id] = value;
  }
  return Object.freeze(data);
}

/** Geometry is checked once at the file boundary, never on every manual or AI edit. */
export async function parseProjectFile(source: Scene, input: unknown): Promise<ProjectDocument> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(m.ui_import_invalid());
  }
  if (new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_PROJECT_FILE_BYTES) {
    throw new Error(m.ui_import_too_large());
  }
  const value = input as Record<string, unknown>;
  if (Object.hasOwn(value, 'assetData') && value.version !== 4) {
    throw new Error(m.ui_import_invalid());
  }
  const { assetData: _data, ...metadata } = value;
  const project = parseProject(source, metadata);
  const assetData = projectAssetData(project, Object.hasOwn(value, 'assetData') ? value.assetData : {});
  const meshes = await Promise.all(project.assets.map(async (asset) => [asset.id, await decodeAsset(asset, assetData[asset.id]!)] as const));
  return { project, assetData, meshes: Object.freeze(Object.fromEntries(meshes)) };
}

/** One portable JSON keeps mesh data deduplicated and out of the AI project snapshot. */
export function serializeProjectFile(project: Project, input: AssetData = {}): string {
  const reachable = Object.fromEntries(project.assets.map((asset) => [asset.id, input[asset.id]]));
  const assetData = projectAssetData(project, reachable);
  const text = JSON.stringify(project.assets.length ? { ...project, assetData } : project, null, 2);
  if (new TextEncoder().encode(text).byteLength > MAX_PROJECT_FILE_BYTES) {
    throw new Error(m.ui_import_too_large());
  }
  return text;
}

export async function loadProjectFile(source: Scene, storage: Pick<ProjectStorage, 'getItem'>): Promise<ProjectDocument & { restored: boolean; error: string | null }> {
  try {
    const saved = storage.getItem(PROJECT_STORAGE_KEY);
    if (saved === null) {
      return { project: createProject(source), assetData: {}, meshes: {}, restored: false, error: null };
    }
    if (new TextEncoder().encode(saved).byteLength > MAX_PROJECT_FILE_BYTES) {
      throw new Error(m.ui_import_too_large());
    }
    return { ...await parseProjectFile(source, JSON.parse(saved)), restored: true, error: null };
  } catch (cause) {
    return {
      project: createProject(source), assetData: {}, meshes: {}, restored: false,
      error: m.err_local_load({ detail: cause instanceof Error ? cause.message : String(cause) })
    };
  }
}

export function saveProjectFile(storage: Pick<ProjectStorage, 'setItem'>, project: Project, assetData: AssetData = {}): { ok: true } | { ok: false; error: string } {
  try {
    storage.setItem(PROJECT_STORAGE_KEY, serializeProjectFile(project, assetData));
    return { ok: true };
  } catch (cause) {
    return { ok: false, error: m.err_project_save({ detail: cause instanceof Error ? cause.message : String(cause) }) };
  }
}
