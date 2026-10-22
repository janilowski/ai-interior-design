import type { Scene } from '../model-types.js';
import { applyOperations, createImportedObject, type DesignObject, type Operation, type OperationBatch, type Project } from '../project.js';
import { serializeProjectFile } from '../project-file.js';
import { m } from '../paraglide/messages.js';
import { MAX_SESSION_ASSET_DATA_CHARS, type AssetData, type PropImport } from './types.js';

interface PlacementOptions {
	readonly assetId: string;
	readonly roomCode: string;
	readonly preview: PropImport | null;
	readonly assetData: AssetData;
}

interface PropPlacement {
	readonly batch: OperationBatch;
	readonly object: DesignObject;
	readonly assetData: AssetData;
}

/** Validate the complete import and placement before history or caches change. */
export function preparePropPlacement(source: Scene, project: Project, options: PlacementOptions): PropPlacement {
	const { assetId, roomCode, preview, assetData } = options;
	const asset = preview?.props.find((prop) => prop.asset.id === assetId)?.asset ?? project.assets.find((asset) => asset.id === assetId);
	if (!asset) {
		throw new Error(m.prop_missing_mesh());
	}
	const nextData = Object.freeze({ ...assetData, ...Object.fromEntries(preview?.props.map((prop) => [prop.asset.id, prop.data]) ?? []) });
	if (Object.values(nextData).reduce((sum, data) => sum + data.length, 0) > MAX_SESSION_ASSET_DATA_CHARS) {
		throw new Error(m.prop_cache_full());
	}
	const object = createImportedObject(source, roomCode, asset);
	const operations: Operation[] = (preview?.props ?? []).filter((prop) => !project.assets.some((asset) => asset.id === prop.asset.id)).map((prop) => ({ type: 'registerAsset', asset: prop.asset }));
	operations.push({ type: 'addObject', object });
	const batch = { expectedRevision: project.revision, operations };
	const candidate = applyOperations(source, project, batch);
	serializeProjectFile(candidate, nextData);
	return { batch, object, assetData: nextData };
}
