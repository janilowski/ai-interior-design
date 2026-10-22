import type { PropFile, PropImportOptions } from './import.js';
import { decodeAsset } from './codec.js';
import { MAX_ASSETS, MAX_ASSET_CATALOG_TRIANGLES, MAX_ASSET_DATA_CHARS, type AssetMeshes, type PropImport } from './types.js';

export interface PropPreview {
  readonly result: PropImport;
  readonly meshes: AssetMeshes;
}

const MAX_INPUT_BYTES = 160_000_000;
const MAX_INPUT_FILES = 8;

/** Keep large Revit exports and their parsers outside the editor's main thread. */
export async function readPropFiles(files: readonly File[], options: PropImportOptions, signal: AbortSignal): Promise<PropPreview> {
  if (files.length === 0 || files.length > MAX_INPUT_FILES || files.reduce((sum, file) => sum + file.size, 0) > MAX_INPUT_BYTES) {
    throw new Error('Choose a ZIP or OBJ/MTL files, up to 160 MB in total.');
  }
  const inputs: PropFile[] = await Promise.all(files.map(async (file) => ({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) })));
  signal.throwIfAborted();
  const worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' });
  let cancel: () => void = () => {};
  try {
    const result = await new Promise<PropImport>((resolve, reject) => {
      cancel = () => { worker.terminate(); reject(signal.reason); };
      signal.addEventListener('abort', cancel, { once: true });
      worker.onmessage = (event: MessageEvent<{ result?: PropImport; error?: string }>) => {
        if (event.data.error) { reject(new Error(event.data.error)); return; }
        if (!event.data.result || event.data.result.props.length > MAX_ASSETS) { reject(new Error('Invalid prop import result.')); return; }
        resolve(event.data.result);
      };
      worker.onerror = (event) => { event.preventDefault(); reject(new Error(event.message || 'The prop import worker failed.')); };
      worker.postMessage({ files: inputs, options }, inputs.map((file) => file.data.buffer as ArrayBuffer));
    });
    signal.throwIfAborted();
    if (result.props.reduce((sum, prop) => sum + prop.asset.triangleCount, 0) > MAX_ASSET_CATALOG_TRIANGLES || result.props.reduce((sum, prop) => sum + prop.data.length, 0) > MAX_ASSET_DATA_CHARS) {
      throw new Error('The prop library exceeds the triangle or local storage budget.');
    }
    const meshes = Object.fromEntries(await Promise.all(result.props.map(async ({ asset, data }) => [asset.id, await decodeAsset(asset, data)] as const)));
    signal.throwIfAborted();
    return { result, meshes: Object.freeze(meshes) };
  } finally {
    signal.removeEventListener('abort', cancel);
    worker.terminate();
  }
}
