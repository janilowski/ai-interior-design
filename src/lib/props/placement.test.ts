import { describe, expect, test } from 'bun:test';
import sourceData from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../model-types.js';
import { applyOperations, createProject, ProjectHistory } from '../project.js';
import { preparePropPlacement } from './placement.js';
import { MAX_ASSET_DATA_CHARS, MAX_SESSION_ASSET_DATA_CHARS, type ModelAsset, type PropImport } from './types.js';

const source = sourceData as unknown as Scene;
const existing: ModelAsset = {
	id: `asset-${'a'.repeat(64)}`, name: 'Chair', sourceName: 'chairs.obj',
	dimensions: [0.6, 0.8, 0.6], triangleCount: 64, partCount: 1
};
const incoming: ModelAsset = { ...existing, id: `asset-${'b'.repeat(64)}`, name: 'Bench' };

describe('prop placement preparation', () => {
	test('rejects an active library over its portable limit before changing history', () => {
		const initial = createProject(source);
		const project = applyOperations(source, initial, { expectedRevision: 0, operations: [{ type: 'registerAsset', asset: existing }] });
		const history = new ProjectHistory(source, project);
		// Payload validity belongs to the codec; this fixture isolates aggregate size.
		const half = MAX_ASSET_DATA_CHARS / 2;
		const assetData = { [existing.id]: 'A'.repeat(half) };
		const preview: PropImport = { sourceName: 'chairs.obj', ignoredGroups: 0, props: [{ asset: incoming, data: 'B'.repeat(half + 1), quantity: 1 }] };
		expect(half * 2 + 1).toBeLessThan(MAX_SESSION_ASSET_DATA_CHARS);
		expect(() => { preparePropPlacement(source, history.current, { assetId: incoming.id, roomCode: '011', preview, assetData }); }).toThrow(/storage budget/);
		expect(history.current).toEqual(project);
		expect(history.canUndo).toBe(false);
		expect(history.canRedo).toBe(false);
		expect(assetData).toEqual({ [existing.id]: 'A'.repeat(half) });
	});

	test('prepares registration and placement as one reversible batch', () => {
		const project = createProject(source);
		const assetData = {};
		const preview: PropImport = { sourceName: 'chairs.obj', ignoredGroups: 0, props: [
			{ asset: existing, data: 'AAAA', quantity: 2 },
			{ asset: incoming, data: 'BBBB', quantity: 1 }
		] };
		const history = new ProjectHistory(source, project);
		const prepared = preparePropPlacement(source, history.current, { assetId: incoming.id, roomCode: '011', preview, assetData });
		expect(history.current).toEqual(project);
		expect(prepared.batch.expectedRevision).toBe(project.revision);
		expect(prepared.batch.operations.map((operation) => operation.type)).toEqual(['registerAsset', 'registerAsset', 'addObject']);
		expect(prepared.object).toMatchObject({ kind: 'imported', assetId: incoming.id, roomCode: '011', origin: 'user' });
		expect(prepared.assetData).toEqual({ [existing.id]: 'AAAA', [incoming.id]: 'BBBB' });
		expect(Object.isFrozen(prepared.assetData)).toBe(true);
		expect(assetData).toEqual({});
		const changed = history.apply(prepared.batch);
		expect(changed.objects.at(-1)).toEqual(prepared.object);
		expect(changed.assets).toEqual([existing, incoming]);
		expect(changed.revision).toBe(1);
		expect(history.undo().objects).toEqual(project.objects);
		expect(history.redo().objects.at(-1)).toEqual(prepared.object);
	});

	test('reuses registered data and checks missing models and session capacity', () => {
		const initial = createProject(source);
		const project = applyOperations(source, initial, { expectedRevision: 0, operations: [{ type: 'registerAsset', asset: existing }] });
		const assetData = { [existing.id]: 'AAAA' };
		const prepared = preparePropPlacement(source, project, { assetId: existing.id, roomCode: '011', preview: null, assetData });
		expect(prepared.batch.operations.map((operation) => operation.type)).toEqual(['addObject']);
		expect(prepared.assetData).toEqual(assetData);
		expect(() => preparePropPlacement(source, project, { assetId: incoming.id, roomCode: '011', preview: null, assetData })).toThrow();
		expect(() => preparePropPlacement(source, project, { assetId: existing.id, roomCode: '011', preview: null, assetData: {} })).toThrow();
		expect(() => preparePropPlacement(source, project, { assetId: existing.id, roomCode: '011', preview: null, assetData: { [existing.id]: 'A'.repeat(MAX_SESSION_ASSET_DATA_CHARS + 1) } })).toThrow();
	});
});
