import { describe, expect, test } from 'bun:test';
import { m } from '#lib/paraglide/messages.js';
import sceneData from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../model-types.js';
import { applyOperations, createImportedObject, createLight, createObject, createProject, MAX_OPERATIONS } from '../project.js';
import { MAX_LIGHTS } from '../lights.js';
import type { ModelAsset } from '../props/types.js';
import { SCENE_TOOLS, SceneTools } from './scene-tools.js';
import { runDesignTurn } from './codex.js';

const source = sceneData as unknown as Scene;
const asset: ModelAsset = {
	id: `asset-${'a'.repeat(64)}`, name: 'Revit chair', sourceName: 'furniture.fbx',
	dimensions: [0.6, 0.85, 0.6], triangleCount: 64, partCount: 2
};

describe('agent scene transaction', () => {
	test('stages several tool calls as one revision without touching the input', () => {
		const project = createProject(source);
		const object = project.objects[0]!;
		const before = JSON.stringify(project);
		const tools = new SceneTools(source, project, '011', object.id);
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'setMaterial', id: object.id, color: '#336699' }] });
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'rotateObject', id: object.id, rotationY: 0.1 }] });
		const changed = applyOperations(source, project, { expectedRevision: project.revision, operations: tools.finish() });
		expect(changed.revision).toBe(project.revision + 1);
		expect(changed.objects[0]!.color).toBe('#336699');
		expect(changed.objects[0]!.rotationY).toBe(0.1);
		expect(JSON.stringify(project)).toBe(before);
	});

	test('any failed call cancels earlier staged edits', () => {
		const project = createProject(source);
		const tools = new SceneTools(source, project, '011');
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'setMaterial', id: project.objects[0]!.id, color: '#336699' }] });
		expect(() => tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'removeObject', id: source.objects[0]!.id }] })).toThrow();
		expect(() => tools.finish()).toThrow('anulowana');
		expect(project.objects[0]!.color).not.toBe('#336699');
	});

	test('rejects stale revision, forged origin and unknown tools', () => {
		const project = createProject(source);
		const object = createObject(source, '011', 'showcase', 'user');
		expect(() => new SceneTools(source, project, '011').call('applySceneChanges', { expectedRevision: project.revision + 1, operations: [] })).toThrow();
		expect(() => new SceneTools(source, project, '011').call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'addObject', object }] })).toThrow('pochodzenie ai');
		expect(() => new SceneTools(source, project, '011').call('exec_command', { cmd: 'pwd' })).toThrow();
	});

	test('forbidden server requests cancel any prior staged transaction', () => {
		const project = createProject(source);
		const tools = new SceneTools(source, project, '011');
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'setMaterial', id: project.objects[0]!.id, color: '#336699' }] });
		tools.cancel();
		expect(() => tools.finish()).toThrow('anulowana');
		expect(project.objects[0]!.color).not.toBe('#336699');
	});

	test('caps the total staged batch across tool calls', () => {
		const project = createProject(source);
		const tools = new SceneTools(source, project, '011');
		const operation = { type: 'setMaterial', id: project.objects[0]!.id, color: '#336699' };
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: Array.from({ length: MAX_OPERATIONS }, () => operation) });
		expect(() => tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [operation] })).toThrow();
		expect(() => tools.finish()).toThrow();
	});

	test('room codes and object selection use the actual model identity', () => {
		const project = createProject(source);
		const tools = new SceneTools(source, project, '011', project.objects[0]!.id);
		const rooms = tools.call('listRooms', {}) as { id: string; roomCode: string }[];
		expect(rooms).toContainEqual(expect.objectContaining({ id: 'room-011', roomCode: '011' }));
		const room = tools.call('inspectRoom', { roomCode: '011' }) as { floor: unknown; objects: unknown[] };
		expect(room.floor).not.toBeNull();
		expect(room.objects.length).toBeGreaterThan(0);
		expect(tools.call('getObject', { id: source.objects[0]!.id })).toMatchObject({ permissions: { geometryLocked: true, materialEditable: true } });
		expect(() => tools.call('inspectRoom', { roomCode: 'room-011' })).toThrow();
	});

	test('source walls expose separate geometry and material permissions', () => {
		const project = createProject(source);
		const wall = source.objects.find((object) => object.category === 'walls' && object.roomIds.includes('011'))!;
		const tools = new SceneTools(source, project, '011', wall.id);
		expect(tools.call('getObject', { id: wall.id })).toMatchObject({ permissions: { geometryLocked: true, materialEditable: true }, material: { finish: 'paint' } });
		expect(tools.call('getSelection', {})).toMatchObject({ selectedObject: { id: wall.id, permissions: { geometryLocked: true, materialEditable: true } } });
		const room = tools.call('inspectRoom', { roomCode: '011' }) as { architecture: unknown[]; materialFinishes: unknown[] };
		expect(room.architecture).toContainEqual(expect.objectContaining({ id: wall.id, permissions: { geometryLocked: true, materialEditable: true } }));
		expect(room.materialFinishes).toContainEqual(expect.objectContaining({ value: 'stone', color: '#b8aea0' }));
		const walls = tools.call('inspectRoom', { category: 'walls' }) as { roomCode: string; architecture: { category: string }[] };
		expect(walls.roomCode).toBe('011');
		expect(walls.architecture.length).toBeGreaterThan(0);
		expect(walls.architecture.every((object) => object.category === 'walls')).toBe(true);
	});

	test('stages a wall texture and reset without changing original geometry', () => {
		const project = createProject(source);
		const wall = source.objects.find((object) => object.category === 'walls' && object.roomIds.includes('011'))!;
		const before = JSON.stringify(source);
		const tools = new SceneTools(source, project, '011', wall.id);
		const material = { finish: 'stone', color: '#b8aea0', roughness: 0.95, textureScale: 1.5 };
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'setSurfaceMaterial', ids: [wall.id], material }] });
		expect(tools.call('getObject', { id: wall.id })).toMatchObject({ material, materialOverride: material, permissions: { geometryLocked: true, materialEditable: true } });
		expect(tools.call('getSelection', {})).toMatchObject({ materialOverrides: { [wall.id]: material } });
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'setSurfaceMaterial', ids: [wall.id], material: null }] });
		expect(tools.call('getObject', { id: wall.id })).toMatchObject({ material: { finish: 'paint' }, materialOverride: null });
		expect(tools.finish()).toHaveLength(2);
		expect(JSON.stringify(source)).toBe(before);
		expect(JSON.stringify(project)).not.toContain('stone');
	});

	test('rejects a wall geometry edit and cancels a preceding material change', () => {
		const project = createProject(source);
		const wall = source.objects.find((object) => object.category === 'walls')!;
		const tools = new SceneTools(source, project, '011');
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'setSurfaceMaterial', ids: [wall.id], material: { finish: 'stone', color: '#b8aea0', roughness: 0.95, textureScale: 1.5 } }] });
		expect(() => tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'resizeObject', id: wall.id, dimensions: [1, 2, 3] }] })).toThrow();
		expect(() => tools.finish()).toThrow('anulowana');
		expect(JSON.stringify(project)).not.toContain('stone');
	});

	test('material changes validate revisions and surface parameters before staging', () => {
		const project = createProject(source);
		const wall = source.objects.find((object) => object.category === 'walls')!;
		const material = { finish: 'stone', color: '#b8aea0', roughness: 0.95, textureScale: 1.5 };
		expect(() => new SceneTools(source, project, '011').call('applySceneChanges', { expectedRevision: project.revision + 1, operations: [{ type: 'setSurfaceMaterial', ids: [wall.id], material }] })).toThrow();
		for (const invalid of [{ ...material, textureScale: 0 }, { ...material, roughness: Infinity }, { ...material, finish: 'unknown' }, { ...material, url: 'https://example.com/image' }]) {
			expect(() => new SceneTools(source, project, '011').call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'setSurfaceMaterial', ids: [wall.id], material: invalid }] })).toThrow();
		}
	});

	test('describes and stages furniture surface detail through the same restricted tools', () => {
		const project = createProject(source);
		const object = project.objects[0]!;
		const tools = new SceneTools(source, project, '011', object.id);
		const material = { finish: 'wood', color: '#ad8761', roughness: 0.7, textureScale: 1, bumpStrength: 0.6 } as const;
		expect(tools.call('getObject', { id: object.id })).toMatchObject({ material: { finish: 'paint', color: object.color, bumpStrength: 1 }, materialOverride: null });
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'setSurfaceMaterial', ids: [object.id], material }] });
		expect(tools.call('getObject', { id: object.id })).toMatchObject({ material, materialOverride: material, permissions: { geometryLocked: false, materialEditable: true } });
		expect(tools.call('getSelection', {})).toMatchObject({ selectedObject: { material }, materialOverrides: { [object.id]: material }, editableObjects: expect.arrayContaining([expect.objectContaining({ id: object.id, material })]) });
		expect(tools.call('inspectRoom', {})).toMatchObject({ objects: expect.arrayContaining([expect.objectContaining({ id: object.id, material })]) });
		expect(tools.finish()).toHaveLength(1);
		const changed = applyOperations(source, project, { expectedRevision: project.revision, operations: tools.finish() });
		expect(changed.objects).toEqual(project.objects);
		expect(changed.materialOverrides[object.id]).toEqual(material);
	});

	test('reads only relevant lights with editable permissions, daylight and global capacity', () => {
		const initial = createProject(source);
		const light = createLight(source, '011', 'ceiling', 'ai');
		const otherRoom = source.rooms.find((room) => room.sourceCode !== '011' && room.floorObjectId && !room.flatStairPlaceholder)!;
		const otherLight = createLight(source, otherRoom.sourceCode, 'point');
		const project = applyOperations(source, initial, { expectedRevision: 0, operations: [{ type: 'addLight', light }, { type: 'addLight', light: otherLight }, { type: 'setLighting', daylight: 0.4 }] });
		const tools = new SceneTools(source, project, '011', light.id);
		const expected = { ...light, permissions: { lightingEditable: true, removable: true } };
		expect(tools.call('getObject', { id: light.id })).toEqual(expected);
		expect(tools.call('getSelection', {})).toMatchObject({
			selectedObject: expected, lights: [expected], lighting: { daylight: 0.4 },
			lightLimits: { maximum: MAX_LIGHTS, remaining: MAX_LIGHTS - 2 }
		});
		expect(tools.call('inspectRoom', {})).toMatchObject({ lights: [expected], lighting: { daylight: 0.4 } });
		expect(tools.call('inspectRoom', { roomCode: otherRoom.sourceCode })).toMatchObject({ lights: [{ id: otherLight.id }] });
	});

	test('accepts a selected light at the chat boundary before contacting Codex', async () => {
		const initial = createProject(source);
		const light = createLight(source, '011', 'ceiling');
		const project = applyOperations(source, initial, { expectedRevision: 0, operations: [{ type: 'addLight', light }] });
		// An invalid model stops after selection validation, without spawning App Server.
		const request = { message: 'Adjust this light', project, selectedRoomCode: '011', selectedObjectId: light.id, model: 1 };
		await expect(runDesignTurn(source, request)).rejects.toThrow(m.err_invalid_model());
		await expect(runDesignTurn(source, { ...request, selectedObjectId: 'light-missing' })).rejects.toThrow(m.err_selected_object_missing());
	});

	test('stages light creation, direction and daylight with furniture in one transaction', () => {
		const project = createProject(source);
		const light = createLight(source, '011', 'spot', 'ai');
		const tools = new SceneTools(source, project, '011');
		tools.call('applySceneChanges', { expectedRevision: 0, operations: [{ type: 'addLight', light }] });
		tools.call('applySceneChanges', { expectedRevision: 0, operations: [
			{ type: 'updateLight', id: light.id, patch: { power: 3200, target: [-15, 1, 0] } },
			{ type: 'setLighting', daylight: 0 },
			{ type: 'setMaterial', id: project.objects[0]!.id, color: '#234567' }
		] });
		expect(tools.call('getObject', { id: light.id })).toMatchObject({ power: 3200, target: [-15, 1, 0] });
		const changed = applyOperations(source, project, { expectedRevision: 0, operations: tools.finish() });
		expect(changed.revision).toBe(1);
		expect(changed.lights).toHaveLength(1);
		expect(changed.lighting.daylight).toBe(0);
		expect(changed.objects[0]!.color).toBe('#234567');
		expect(project.lights).toEqual([]);
	});

	test('rejects forged light provenance and cancels previously staged changes', () => {
		const project = createProject(source);
		const light = createLight(source, '011', 'ceiling');
		const tools = new SceneTools(source, project, '011');
		tools.call('applySceneChanges', { expectedRevision: 0, operations: [{ type: 'setLighting', daylight: 0 }] });
		expect(() => tools.call('applySceneChanges', { expectedRevision: 0, operations: [{ type: 'addLight', light }] })).toThrow('pochodzenie ai');
		expect(() => tools.finish()).toThrow('anulowana');
		expect(project.lighting.daylight).toBe(1);
	});

	test('rejects invalid light patches and stale revisions without partial tool changes', () => {
		const project = createProject(source);
		const light = createLight(source, '011', 'spot', 'ai');
		for (const invalid of [
			{ type: 'updateLight', id: light.id, patch: { power: 10001 } },
			{ type: 'updateLight', id: light.id, patch: { origin: 'user' } },
			{ type: 'removeLight', id: source.objects[0]!.id },
			{ type: 'setLighting', daylight: NaN }
		]) {
			const tools = new SceneTools(source, project, '011');
			tools.call('applySceneChanges', { expectedRevision: 0, operations: [{ type: 'addLight', light }] });
			expect(() => tools.call('applySceneChanges', { expectedRevision: 0, operations: [invalid] })).toThrow();
			expect(() => tools.finish()).toThrow();
		}
		expect(() => new SceneTools(source, project, '011').call('applySceneChanges', { expectedRevision: 1, operations: [{ type: 'addLight', light }] })).toThrow();
	});

	test('advertises only bounded light operations through the existing scene tool', () => {
		expect(SCENE_TOOLS).toHaveLength(5);
		const tool = SCENE_TOOLS.find((entry) => entry.name === 'applySceneChanges')!;
		const schema = JSON.stringify(tool.inputSchema);
		for (const operation of ['addLight', 'updateLight', 'removeLight', 'setLighting']) {
			expect(schema).toContain(`"const":"${operation}"`);
		}
		expect(schema).toContain('"pattern":"^light-');
		expect(schema).toContain('"maximum":10000');
		expect(schema).toContain('"minProperties":1');
	});

	test('exposes registered metadata and stages imported instances through existing operations', () => {
		const initial = createProject(source);
		const project = applyOperations(source, initial, { expectedRevision: 0, operations: [{ type: 'registerAsset', asset }] });
		const object = createImportedObject(source, '011', asset, 'ai');
		const tools = new SceneTools(source, project, '011', object.id);
		const selection = tools.call('getSelection', {}) as { assets: readonly ModelAsset[]; expectedRevision: number };
		expect(selection.assets).toEqual([asset]);
		expect(selection.expectedRevision).toBe(project.revision);
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'addObject', object }] });
		expect(tools.call('getObject', { id: object.id })).toMatchObject({ ...object, material: null, materialOverride: null, permissions: { geometryLocked: false, materialEditable: true } });
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [
			{ type: 'moveObject', id: object.id, position: [-15, 0, 1] },
			{ type: 'rotateObject', id: object.id, rotationY: Math.PI / 2 },
			{ type: 'resizeObject', id: object.id, dimensions: [0.8, 1, 0.8] },
			{ type: 'setMaterial', id: object.id, color: '#123456' }
		] });
		const changed = applyOperations(source, project, { expectedRevision: project.revision, operations: tools.finish() });
		expect(changed.assets).toEqual([asset]);
		expect(changed.objects.at(-1)).toMatchObject({ assetId: asset.id, origin: 'ai', position: [-15, 0, 1], rotationY: Math.PI / 2, dimensions: [0.8, 1, 0.8], color: '#123456' });
		expect(changed.materialOverrides[object.id]).toMatchObject({ finish: 'paint', color: '#123456' });
		expect(JSON.stringify(tools.call('getSelection', {}))).not.toContain('assetData');
		expect(changed.objects.at(-1)).not.toHaveProperty('source');
	});

	test('rejects AI asset registration and cancels preceding staged furniture edits', () => {
		const project = createProject(source);
		const tools = new SceneTools(source, project, '011');
		tools.call('applySceneChanges', { expectedRevision: 0, operations: [{ type: 'setMaterial', id: project.objects[0]!.id, color: '#123456' }] });
		expect(() => tools.call('applySceneChanges', { expectedRevision: 0, operations: [{ type: 'registerAsset', asset }] })).toThrow();
		expect(() => tools.finish()).toThrow();
		expect(project.assets).toEqual([]);
		expect(project.objects[0]!.color).not.toBe('#123456');
	});

	test('accepts imported selection metadata at chat validation without model data', async () => {
		const initial = createProject(source);
		const object = createImportedObject(source, '011', asset);
		const project = applyOperations(source, initial, { expectedRevision: 0, operations: [{ type: 'registerAsset', asset }, { type: 'addObject', object }] });
		const request = { message: 'Move this imported chair', project, selectedRoomCode: '011', selectedObjectId: object.id, model: 1 };
		// Stop after project and selection checks, before starting App Server.
		await expect(runDesignTurn(source, request)).rejects.toThrow(m.err_invalid_model());
		await expect(runDesignTurn(source, { ...request, project: { ...project, assetData: { [asset.id]: 'mesh payload' } } })).rejects.toThrow();
		await expect(runDesignTurn(source, { ...request, project: { ...project, assets: [] } })).rejects.toThrow();
	});

	test('rejects unknown assets, forged origins and geometry fields without partial imported changes', () => {
		const initial = createProject(source);
		const project = applyOperations(source, initial, { expectedRevision: 0, operations: [{ type: 'registerAsset', asset }] });
		const object = createImportedObject(source, '011', asset, 'ai');
		for (const invalid of [
			{ ...object, assetId: `asset-${'b'.repeat(64)}` }, { ...object, assetId: '../chair.fbx' },
			{ ...object, origin: 'user' }, { ...object, source: { handles: ['forged'] } },
			{ ...object, geometry: { positions: [0, 0, 0] } }
		]) {
			const tools = new SceneTools(source, project, '011');
			tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'setLighting', daylight: 0 }] });
			expect(() => tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'addObject', object: invalid }] })).toThrow();
			expect(() => tools.finish()).toThrow();
		}
		const tools = new SceneTools(source, project, '011');
		tools.call('applySceneChanges', { expectedRevision: project.revision, operations: [{ type: 'addObject', object }] });
		expect(() => tools.call('applySceneChanges', { expectedRevision: project.revision + 1, operations: [{ type: 'removeObject', id: object.id }] })).toThrow();
		expect(() => tools.finish()).toThrow();
		expect(project.lighting.daylight).toBe(1);
		expect(project.objects.find((entry) => entry.id === object.id)).toBeUndefined();
	});

	test('advertises imported instances with required asset IDs and no asset-writing tool', () => {
		expect(SCENE_TOOLS).toHaveLength(5);
		const tool = SCENE_TOOLS.find((entry) => entry.name === 'applySceneChanges')!;
		const schema = JSON.stringify(tool.inputSchema);
		expect(schema).toContain('"const":"imported"');
		expect(schema).toContain('"pattern":"^asset-');
		expect(schema).toContain('"assetId"');
		expect(schema).not.toContain('registerAsset');
	});
});
