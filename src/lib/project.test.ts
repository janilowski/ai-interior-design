import { describe, expect, test } from 'bun:test';
import type { Scene, SceneObject } from './model-types';
import { defaultSurfaceMaterial, MATERIAL_FINISHES, type SurfaceMaterial } from './materials';
import { LIGHT_KINDS, MAX_LIGHTS } from './lights';
import { MAX_ASSETS, MAX_ASSET_CATALOG_TRIANGLES, MAX_ASSET_PARTS, MAX_ASSET_TRIANGLES, MAX_PROP_TRIANGLES, type ModelAsset } from './props/types';
import {
	applyOperations,
	createObject,
	createImportedObject,
	createLight,
	createProject,
	loadProject,
	MAX_OBJECTS,
	MAX_OPERATIONS,
	parseProject,
	pointInRoom,
	PROJECT_STORAGE_KEY,
	ProjectHistory,
	saveProject,
	serializeProject,
	worldFootprint,
	type DesignObject
} from './project';

const source = (await Bun.file(
	new URL('../../MIA02_13_00S-3D-model/space-model/scene.json', import.meta.url)
).json()) as Scene;

describe('the supplied source model', () => {
	test('retains identities, assumed heights and stair exclusions', () => {
		expect(source.objects).toHaveLength(669);
		expect(source.rooms).toHaveLength(71);
		expect(source.coordinates.unit).toBe('metre');
		expect(source.coordinates.upAxis).toBe('+Y');
		expect(source.coordinates.localWalkingFloorY).toBe(0);
		expect(source.assumptions.status).toContain('unverified');
		expect(source.rooms.find((room) => room.sourceCode === '032')?.candidateWalkable).toBe(false);
		expect(source.rooms.find((room) => room.sourceCode === '011')?.id).toBe('room-011');
		expect(source.objects.find((object) => object.id === 'floor-44617')?.roomIds).toEqual(['011']);
	});

	test('transforms local polygon coordinates without another CAD conversion', () => {
		const floor = source.objects.find((object) => object.id === 'floor-44617')!;
		const footprint = worldFootprint(floor);
		expect(footprint.outer[0]![0]).toBeCloseTo(-23.2024);
		expect(footprint.outer[0]![1]).toBeCloseTo(3.67965);
		expect(pointInRoom(source, '011', -15, 0.5)).toBe(true);
		expect(pointInRoom(source, 'room-011', -15, 0.5)).toBe(false);
		expect(pointInRoom(source, '011', 90, 90)).toBe(false);

		const firstHole = footprint.holes[0]!;
		const holeX = firstHole.reduce((sum, [x]) => sum + x, 0) / firstHole.length;
		const holeZ = firstHole.reduce((sum, [, z]) => sum + z, 0) / firstHole.length;
		expect(pointInRoom(source, '011', holeX, holeZ)).toBe(false);
	});

	test('applies Y rotation and independent XZ scale consistently with Three.js', () => {
		const object: SceneObject = {
			...source.objects[0]!,
			transform: { position: [10, 0, 20], rotationY: Math.PI / 2, scale: [2, 1, 3] },
			geometry: {
				type: 'extrudedPolygon',
				outer: [[1, 0], [1, 1], [0, 1], [1, 0]],
				holes: [],
				baseY: 0,
				height: 1
			}
		};
		const footprint = worldFootprint(object);
		expect(footprint.outer[0]![0]).toBeCloseTo(10);
		expect(footprint.outer[0]![1]).toBeCloseTo(18);
		expect(footprint.outer[1]![0]).toBeCloseTo(13);
		expect(footprint.outer[1]![1]).toBeCloseTo(18);
	});
});

describe('project operations', () => {
	test('seeds visibly marked additions inside 011 without CAD provenance', () => {
		const project = createProject(source);
		expect(project.revision).toBe(0);
		expect(project.objects).toHaveLength(4);
		for (const object of project.objects) {
			expect(object.roomCode).toBe('011');
			expect(object.name).toContain('demo');
			expect(object.origin).toBe('demo');
			expect(pointInRoom(source, object.roomCode, object.position[0], object.position[2])).toBe(true);
			expect(object).not.toHaveProperty('source');
			expect(object).not.toHaveProperty('handles');
		}
	});

	test('creates and removes real new geometry and applies all editable properties', () => {
		const before = JSON.stringify(source);
		const project = createProject(source);
		const object = createObject(source, '011', 'panel', 'ai');
		const next = applyOperations(source, project, {
			expectedRevision: project.revision,
			operations: [
				{ type: 'addObject', object },
				{ type: 'moveObject', id: object.id, position: [-12, 0.1, 1] },
				{ type: 'rotateObject', id: object.id, rotationY: Math.PI / 2 },
				{ type: 'resizeObject', id: object.id, dimensions: [1.5, 2, 0.2] },
				{ type: 'setMaterial', id: object.id, color: '#AABBCC' },
				{ type: 'removeObject', id: project.objects[0]!.id }
			]
		});
		expect(next.revision).toBe(1);
		expect(next.objects).toHaveLength(project.objects.length);
		expect(next.objects.find((item) => item.id === object.id)).toMatchObject({
			position: [-12, 0.1, 1],
			rotationY: Math.PI / 2,
			dimensions: [1.5, 2, 0.2],
			color: '#aabbcc',
			origin: 'ai'
		});
		expect(next.objects.find((item) => item.id === project.objects[0]!.id)).toBeUndefined();
		expect(project.objects.find((item) => item.id === object.id)).toBeUndefined();
		expect(JSON.stringify(source)).toBe(before);
	});

	test('rejects stale revisions, including after undo', () => {
		const project = createProject(source);
		const history = new ProjectHistory(source, project);
		const operations = [{ type: 'removeObject', id: project.objects[0]!.id }];
		history.apply({ expectedRevision: 0, operations });
		history.undo();
		expect(history.current.revision).toBe(2);
		expect(() => history.apply({ expectedRevision: 0, operations })).toThrow('rewizję');
		expect(() => history.apply({ expectedRevision: 1, operations })).toThrow('rewizję');
		expect(history.current.objects).toEqual(project.objects);
	});

	test('rejects the entire batch after any failure without changing input or history', () => {
		const project = createProject(source);
		const history = new ProjectHistory(source, project);
		const before = serializeProject(project);
		expect(() => history.apply({
			expectedRevision: 0,
			operations: [
				{ type: 'setMaterial', id: project.objects[0]!.id, color: '#000000' },
				{ type: 'removeObject', id: 'design-missing' }
			]
		})).toThrow('Nie istnieje');
		expect(serializeProject(project)).toBe(before);
		expect(serializeProject(history.current)).toBe(before);
		expect(history.canUndo).toBe(false);
		expect(history.canRedo).toBe(false);
	});

	test('source geometry, position and legacy material operations stay locked', () => {
		const project = createProject(source);
		const id = source.objects[0]!.id;
		for (const operation of [
			{ type: 'moveObject', id, position: [0, 0, 0] },
			{ type: 'rotateObject', id, rotationY: 0 },
			{ type: 'resizeObject', id, dimensions: [1, 1, 1] },
			{ type: 'setMaterial', id, color: '#000000' },
			{ type: 'removeObject', id }
		]) {
			expect(() => applyOperations(source, project, {
				expectedRevision: project.revision,
				operations: [operation]
			})).toThrow('Architektura');
		}
	});

	test('changes source surface appearance without changing protected architecture', () => {
		const project = createProject(source);
		const wall = source.objects.find((object) => object.category === 'walls')!;
		const before = JSON.stringify(source);
		const material = { finish: 'stone', color: '#AAA090', roughness: 0.9, textureScale: 1.2, bumpStrength: 1 };
		const next = applyOperations(source, project, {
			expectedRevision: project.revision,
			operations: [{ type: 'setSurfaceMaterial', ids: [wall.id], material }]
		});
		expect(next).toMatchObject({
			version: 4,
			revision: 1,
			materialOverrides: { [wall.id]: { ...material, color: '#aaa090' } }
		});
		expect(next.objects).toEqual(project.objects);
		expect(JSON.stringify(source)).toBe(before);
	});

	test('rejects non-finite numbers, invalid dimensions, unsupported fields and unknown operations', () => {
		const project = createProject(source);
		const object = project.objects[0]!;
		for (const operation of [
			{ type: 'moveObject', id: object.id, position: [NaN, 0, 0] },
			{ type: 'moveObject', id: object.id, position: [0, -1, 0] },
			{ type: 'moveObject', id: object.id, position: [101, 0, 0] },
			{ type: 'moveObject', id: object.id, position: [0, 0] },
			{ type: 'rotateObject', id: object.id, rotationY: Infinity },
			{ type: 'resizeObject', id: object.id, dimensions: [0, 1, 1] },
			{ type: 'resizeObject', id: object.id, dimensions: [1, 4, 1] },
			{ type: 'resizeObject', id: object.id, dimensions: [21, 1, 1] },
			{ type: 'setMaterial', id: object.id, color: 'red' },
			{ type: 'removeObject', id: object.id, command: 'echo unexpected' },
			{ type: 'execute', id: object.id }
		]) {
			expect(() => applyOperations(source, project, {
				expectedRevision: project.revision,
				operations: [operation]
			})).toThrow();
		}
	});

	test('validates source compatibility, room codes, identifiers and provenance during import', () => {
		const project = createProject(source);
		for (const invalid of [
			{ ...project, version: 5 },
			{ ...project, sourceId: 'another-building' },
			{ ...project, sourceRevision: source.revision + 1 },
			{ ...project, revision: 0.5 },
			{ ...project, revision: -1 },
			{ ...project, objects: [project.objects[0], project.objects[0]] },
			{ ...project, objects: [{ ...project.objects[0], id: 'wall-invented' }] },
			{ ...project, objects: [{ ...project.objects[0], roomCode: 'room-011' }] },
			{ ...project, objects: [{ ...project.objects[0], roomCode: '999' }] },
			{ ...project, objects: [{ ...project.objects[0], origin: 'CAD' }] },
			{ ...project, objects: [{ ...project.objects[0], source: { handles: ['FAKE'] } }] },
			{ ...project, objects: [{ ...project.objects[0], name: '\nInjected' }] },
			{ ...project, token: 'unexpected' }
		]) {
			expect(() => parseProject(source, invalid)).toThrow();
		}
	});

	test('limits batch and project size and forbids duplicate identities', () => {
		const project = createProject(source);
		const object = project.objects[0]!;
		expect(() => applyOperations(source, project, { expectedRevision: 0, operations: [] })).toThrow();
		expect(() => applyOperations(source, project, {
			expectedRevision: 0,
			operations: Array.from({ length: MAX_OPERATIONS + 1 }, () => ({
				type: 'setMaterial', id: object.id, color: '#000000'
			}))
		})).toThrow();
		expect(() => applyOperations(source, project, {
			expectedRevision: 0,
			operations: [{ type: 'addObject', object }]
		})).toThrow('już istnieje');
		expect(() => parseProject(source, {
			...project,
			objects: Array.from({ length: MAX_OBJECTS + 1 }, (_, index) => ({
				...object, id: `design-size-${index}`
			}))
		})).toThrow('najwyżej');
	});

	test('does not retain mutable caller-owned object arrays', () => {
		const project = createProject(source);
		const position: [number, number, number] = [-15, 0, 1];
		const dimensions: [number, number, number] = [1, 1, 1];
		const object = { ...createObject(source, '011', 'pedestal'), position, dimensions };
		const next = applyOperations(source, project, {
			expectedRevision: 0, operations: [{ type: 'addObject', object }]
		});
		position[0] = 99;
		dimensions[0] = 99;
		expect(next.objects.at(-1)?.position).toEqual([-15, 0, 1]);
		expect(next.objects.at(-1)?.dimensions).toEqual([1, 1, 1]);
		expect(Object.isFrozen(next.objects.at(-1))).toBe(true);
	});
});

describe('source appearance', () => {
	const material: SurfaceMaterial = { finish: 'stone', color: '#aaa090', roughness: 0.9, textureScale: 1.2, bumpStrength: 1 };
	const wall = source.objects.find((object) => object.category === 'walls')!;
	const floor = source.objects.find((object) => object.category === 'floors')!;

	test('allows every supported finish and source category without changing source data', () => {
		const project = createProject(source);
		const before = JSON.stringify(source);
		for (const finish of MATERIAL_FINISHES) {
			const next = applyOperations(source, project, {
				expectedRevision: project.revision,
				operations: [{ type: 'setSurfaceMaterial', ids: source.objects.map((object) => object.id), material: { ...material, finish: finish.value } }]
			});
			expect(Object.keys(next.materialOverrides)).toHaveLength(source.objects.length);
			expect(next.materialOverrides[wall.id]?.finish).toBe(finish.value);
			expect(next.objects).toEqual(project.objects);
		}
		expect(JSON.stringify(source)).toBe(before);
		expect(Object.keys(project.materialOverrides)).toHaveLength(0);
	});

	test('keeps the existing wall display color when editing roughness alone', () => {
		const original = source.materials[wall.materialId]!;
		// Source channels are linear; the existing wall display includes a light tint.
		expect(defaultSurfaceMaterial(source, wall)).toEqual({
			finish: 'paint', color: '#f0f1ed', roughness: original.roughness, textureScale: 1, bumpStrength: 1
		});
	});

	test('applies and resets several surfaces as one undoable step', () => {
		const project = createProject(source);
		const history = new ProjectHistory(source, project);
		const changed = history.apply({
			expectedRevision: 0,
			operations: [
				{ type: 'setSurfaceMaterial', ids: [wall.id, floor.id], material },
				{ type: 'setMaterial', id: project.objects[0]!.id, color: '#123456' }
			]
		});
		expect(changed.revision).toBe(1);
		expect(changed.materialOverrides).toEqual({ [wall.id]: material, [floor.id]: material });
		expect(history.undo().materialOverrides).toEqual({});
		expect(history.current.objects).toEqual(project.objects);
		expect(history.redo().materialOverrides).toEqual(changed.materialOverrides);
		expect(history.current.objects[0]?.color).toBe('#123456');
		const reset = history.apply({
			expectedRevision: history.current.revision,
			operations: [{ type: 'setSurfaceMaterial', ids: [wall.id, floor.id], material: null }]
		});
		expect(reset.materialOverrides).toEqual({});
		expect(history.undo().materialOverrides).toEqual(changed.materialOverrides);
	});

	test('rolls back all material and furniture edits on any error and rejects stale revisions', () => {
		const project = createProject(source);
		const history = new ProjectHistory(source, project);
		const before = serializeProject(project);
		for (const operations of [
			[
				{ type: 'setSurfaceMaterial', ids: [wall.id], material },
				{ type: 'moveObject', id: wall.id, position: [0, 0, 0] }
			],
			[
				{ type: 'setMaterial', id: project.objects[0]!.id, color: '#123456' },
				{ type: 'setSurfaceMaterial', ids: [wall.id, 'missing-source'], material }
			]
		]) {
			expect(() => history.apply({ expectedRevision: 0, operations })).toThrow();
			expect(serializeProject(history.current)).toBe(before);
			expect(history.canUndo).toBe(false);
		}
		history.apply({ expectedRevision: 0, operations: [{ type: 'setSurfaceMaterial', ids: [wall.id], material }] });
		expect(() => history.apply({ expectedRevision: 0, operations: [{ type: 'setSurfaceMaterial', ids: [floor.id], material }] })).toThrow('rewizję');
		expect(Object.keys(history.current.materialOverrides)).toEqual([wall.id]);
	});

	test('rejects invalid selectors, arbitrary fields, URLs, opacity and invalid material values', () => {
		const project = createProject(source);
		for (const operation of [
			{ type: 'setSurfaceMaterial', ids: [], material },
			{ type: 'setSurfaceMaterial', ids: [wall.id, wall.id], material },
			{ type: 'setSurfaceMaterial', ids: ['missing-source'], material },
			{ type: 'setSurfaceMaterial', ids: [12], material },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material, position: [0, 0, 0] },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material: { ...material, finish: 'url' } },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material: { ...material, color: 'red' } },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material: { ...material, roughness: NaN } },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material: { ...material, roughness: 1.1 } },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material: { ...material, roughness: -0.1 } },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material: { ...material, textureScale: Infinity } },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material: { ...material, textureScale: 0.09 } },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material: { ...material, textureScale: 5.1 } },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material: { ...material, url: 'https://example.com/map.jpg' } },
			{ type: 'setSurfaceMaterial', ids: [wall.id], material: { ...material, opacity: 0 } },
			{ type: 'setSurfaceMaterial', ids: [wall.id] }
		]) {
			expect(() => applyOperations(source, project, { expectedRevision: 0, operations: [operation] })).toThrow();
		}
		expect(project.materialOverrides).toEqual({});
	});

	test('validates imported overrides and never accepts geometry or invented provenance', () => {
		const project = createProject(source);
		for (const overrides of [
			[], null, 'stone',
			{ 'missing-source': material },
			{ [wall.id]: null },
			{ [wall.id]: { ...material, geometry: wall.geometry } },
			{ [wall.id]: { ...material, source: wall.source } },
			{ [wall.id]: { ...material, textureScale: NaN } },
			JSON.parse('{"__proto__":{"finish":"paint","color":"#ffffff","roughness":1,"textureScale":1}}')
		]) {
			expect(() => parseProject(source, { ...project, materialOverrides: overrides })).toThrow();
		}
	});

	test('freezes a copy of caller-owned materials', () => {
		const project = createProject(source);
		const input = { ...material };
		const next = applyOperations(source, project, {
			expectedRevision: 0,
			operations: [{ type: 'setSurfaceMaterial', ids: [wall.id], material: input }]
		});
		input.color = '#000000';
		expect(next.materialOverrides[wall.id]).toEqual(material);
		expect(Object.isFrozen(next.materialOverrides)).toBe(true);
		expect(Object.isFrozen(next.materialOverrides[wall.id])).toBe(true);
	});

	test('migrates exact version 1 saves without losing revision or existing furniture', () => {
		const project = createProject(source);
		const legacy = {
			version: 1, sourceId: project.sourceId, sourceRevision: project.sourceRevision,
			revision: 42, objects: project.objects
		};
		const loaded = loadProject(source, { getItem: () => JSON.stringify(legacy) });
		expect(PROJECT_STORAGE_KEY).toBe('mia02-interior-project:v1');
		expect(loaded).toEqual({ project: { ...project, revision: 42 }, restored: true, error: null });
		expect(() => parseProject(source, { ...legacy, materialOverrides: {} })).toThrow();
		expect(() => parseProject(source, { ...legacy, unexpected: true })).toThrow();
		const changed = applyOperations(source, loaded.project, {
			expectedRevision: 42,
			operations: [{ type: 'setSurfaceMaterial', ids: [wall.id], material }]
		});
		const entries = new Map<string, string>();
		const storage = {
			getItem: (key: string) => entries.get(key) ?? null,
			setItem: (key: string, value: string) => { entries.set(key, value); }
		};
		expect(saveProject(storage, changed)).toEqual({ ok: true });
		expect(loadProject(source, storage)).toEqual({ project: changed, restored: true, error: null });
		expect(parseProject(source, JSON.parse(serializeProject(changed)))).toEqual(changed);
	});
});

describe('editable lighting', () => {
	test('migrates exact v2 saves while retaining furniture, surfaces and revision', () => {
		const project = createProject(source);
		const wall = source.objects.find((object) => object.category === 'walls')!;
		const material: SurfaceMaterial = { finish: 'stone', color: '#aabbcc', roughness: 0.9, textureScale: 1.2, bumpStrength: 1 };
		const legacy = {
			version: 2, sourceId: project.sourceId, sourceRevision: project.sourceRevision,
			revision: 28, objects: project.objects, materialOverrides: { [wall.id]: material }
		};
		const loaded = parseProject(source, legacy);
		expect(loaded).toEqual({ ...project, revision: 28, materialOverrides: legacy.materialOverrides });
		expect(loaded.version).toBe(4);
		expect(loaded.lights).toEqual([]);
		expect(loaded.lighting).toEqual({ daylight: 1 });
		expect(() => parseProject(source, { ...legacy, lights: [] })).toThrow();
		expect(() => parseProject(source, { ...legacy, lighting: { daylight: 0 } })).toThrow();
	});

	test('places all light kinds in the real room without invented source provenance', () => {
		for (const kind of LIGHT_KINDS) {
			const light = createLight(source, '011', kind);
			expect(light.id).toStartWith('light-');
			expect(light.kind).toBe(kind);
			expect(light.roomCode).toBe('011');
			expect(light.origin).toBe('user');
			expect(pointInRoom(source, '011', light.position[0], light.position[2])).toBe(true);
			expect(light.position[1]).toBeGreaterThan(0);
			expect(light.position[1]).toBeLessThan(source.assumptions.ceilingUndersideM);
			expect(light.target[1]).toBe(0);
			expect(light).not.toHaveProperty('source');
			expect(light).not.toHaveProperty('handles');
		}
		expect(() => createLight(source, 'room-011', 'ceiling')).toThrow();
	});

	test('adds, updates and removes lights through the shared project transaction', () => {
		const project = createProject(source);
		const light = createLight(source, '011', 'spot', 'ai');
		const sourceBefore = JSON.stringify(source);
		const changed = applyOperations(source, project, {
			expectedRevision: 0,
			operations: [
				{ type: 'addLight', light },
				{ type: 'updateLight', id: light.id, patch: { name: ' Gallery lamp ', color: '#AABBCC', power: 3400, range: 8, angle: 0.6, enabled: false } },
				{ type: 'setLighting', daylight: 0.2 }
			]
		});
		expect(changed.revision).toBe(1);
		expect(changed.lights).toEqual([{ ...light, name: 'Gallery lamp', color: '#aabbcc', power: 3400, range: 8, angle: 0.6, enabled: false }]);
		expect(changed.lighting).toEqual({ daylight: 0.2 });
		expect(changed.objects).toEqual(project.objects);
		expect(project.lights).toEqual([]);
		expect(JSON.stringify(source)).toBe(sourceBefore);
		const removed = applyOperations(source, changed, { expectedRevision: 1, operations: [{ type: 'removeLight', id: light.id }] });
		expect(removed.lights).toEqual([]);
		expect(removed.lighting).toEqual(changed.lighting);
	});

	test('rejects unsupported fields, forged identities and non-finite lighting parameters', () => {
		const project = createProject(source);
		const light = createLight(source, '011', 'spot');
		for (const invalid of [
			{ ...light, id: 'design-lamp' }, { ...light, roomCode: 'room-011' },
			{ ...light, kind: 'sun' }, { ...light, origin: 'CAD' },
			{ ...light, source: { handles: ['FAKE'] } }, { ...light, color: 'warm' },
			{ ...light, power: NaN }, { ...light, power: -1 }, { ...light, power: 10001 },
			{ ...light, range: 0 }, { ...light, range: 31 }, { ...light, angle: 0 },
			{ ...light, angle: Math.PI }, { ...light, enabled: 1 },
			{ ...light, position: [99, 1, 99] }, { ...light, position: [light.position[0], -1, light.position[2]] },
			{ ...light, position: [light.position[0], source.assumptions.ceilingUndersideM + 1, light.position[2]] },
			{ ...light, target: light.position }, { ...light, target: [0, -1, 0] }
		]) {
			expect(() => applyOperations(source, project, { expectedRevision: 0, operations: [{ type: 'addLight', light: invalid }] })).toThrow();
		}
		const added = applyOperations(source, project, { expectedRevision: 0, operations: [{ type: 'addLight', light }] });
		for (const patch of [{}, { id: 'light-forged' }, { origin: 'ai' }, { source: {} }, { power: Infinity }, { target: [0, 101, 0] }]) {
			expect(() => applyOperations(source, added, { expectedRevision: 1, operations: [{ type: 'updateLight', id: light.id, patch }] })).toThrow();
		}
		for (const daylight of [-0.1, 1.1, Infinity, '0.5']) {
			expect(() => applyOperations(source, project, { expectedRevision: 0, operations: [{ type: 'setLighting', daylight }] })).toThrow();
		}
		expect(() => parseProject(source, { ...project, lighting: { daylight: 0.5, command: 'shell' } })).toThrow();
	});

	test('enforces the light cap and unique IDs on imports and atomic changes', () => {
		const project = createProject(source);
		const light = createLight(source, '011', 'point');
		const lights = Array.from({ length: MAX_LIGHTS }, (_, index) => ({ ...light, id: `light-limit-${index}` }));
		const full = parseProject(source, { ...project, lights });
		expect(full.lights).toHaveLength(MAX_LIGHTS);
		expect(() => parseProject(source, { ...project, lights: [light, light] })).toThrow();
		expect(() => parseProject(source, { ...project, lights: [...lights, light] })).toThrow();
		expect(() => applyOperations(source, full, { expectedRevision: 0, operations: [{ type: 'addLight', light }] })).toThrow();
		expect(() => applyOperations(source, full, { expectedRevision: 0, operations: [{ type: 'addLight', light: lights[0] }] })).toThrow();
	});

	test('never allows a new light to shadow an immutable source identity', () => {
		const light = createLight(source, '011', 'point');
		const conflictingSource = { ...source, objects: [...source.objects, { ...source.objects[0]!, id: light.id }] };
		const project = createProject(conflictingSource);
		expect(() => applyOperations(conflictingSource, project, { expectedRevision: 0, operations: [{ type: 'addLight', light }] })).toThrow();
	});

	test('rolls back lights, daylight and furniture on any failure or stale revision', () => {
		const project = createProject(source);
		const history = new ProjectHistory(source, project);
		const light = createLight(source, '011', 'ceiling');
		const before = serializeProject(project);
		for (const invalid of [
			{ type: 'updateLight', id: 'light-missing', patch: { power: 500 } },
			{ type: 'removeLight', id: 'light-missing' },
			{ type: 'removeLight', id: source.objects[0]!.id },
			{ type: 'setLighting', daylight: 2 },
			{ type: 'moveObject', id: source.objects[0]!.id, position: [0, 0, 0] }
		]) {
			expect(() => history.apply({ expectedRevision: 0, operations: [
				{ type: 'addLight', light }, { type: 'setLighting', daylight: 0 },
				{ type: 'setMaterial', id: project.objects[0]!.id, color: '#123456' }, invalid
			] })).toThrow();
			expect(serializeProject(history.current)).toBe(before);
			expect(history.canUndo).toBe(false);
		}
		history.apply({ expectedRevision: 0, operations: [{ type: 'addLight', light }] });
		expect(() => history.apply({ expectedRevision: 0, operations: [{ type: 'removeLight', id: light.id }] })).toThrow();
		expect(history.current.lights).toEqual([light]);
	});

	test('undoes, redoes, saves and reloads a whole lighting edit without mutable aliases', () => {
		const project = createProject(source);
		const history = new ProjectHistory(source, project);
		const light = createLight(source, '011', 'spot');
		const position: [number, number, number] = [...light.position];
		const target: [number, number, number] = [...light.target];
		const changed = history.apply({ expectedRevision: 0, operations: [
			{ type: 'addLight', light: { ...light, position, target } },
			{ type: 'setLighting', daylight: 0.3 }
		] });
		position[0] = 99;
		target[0] = 99;
		expect(changed.lights[0]).toEqual(light);
		expect(Object.isFrozen(changed.lights)).toBe(true);
		expect(Object.isFrozen(changed.lights[0])).toBe(true);
		expect(Object.isFrozen(changed.lights[0]!.position)).toBe(true);
		expect(Object.isFrozen(changed.lighting)).toBe(true);
		expect(history.undo().lights).toEqual([]);
		expect(history.current.lighting.daylight).toBe(1);
		expect(history.redo().lights).toEqual(changed.lights);
		expect(history.current.lighting.daylight).toBe(0.3);
		let saved: string | null = null;
		const storage = { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; } };
		expect(saveProject(storage, history.current)).toEqual({ ok: true });
		expect(loadProject(source, storage)).toEqual({ project: history.current, restored: true, error: null });
	});
});

describe('history and storage', () => {
	test('undoes an entire AI batch as one step and clears redo after a new edit', () => {
		const initial = createProject(source);
		const history = new ProjectHistory(source, initial);
		const first = createObject(source, '011', 'showcase', 'ai');
		const second = createObject(source, '011', 'showcase', 'ai');
		history.apply({
			expectedRevision: 0,
			operations: [{ type: 'addObject', object: first }, { type: 'addObject', object: second }]
		});
		expect(history.current.objects).toHaveLength(initial.objects.length + 2);
		expect(history.undo().objects).toEqual(initial.objects);
		expect(history.current.revision).toBe(2);
		expect(history.canUndo).toBe(false);
		expect(history.canRedo).toBe(true);
		expect(history.redo().objects).toHaveLength(initial.objects.length + 2);
		expect(history.current.revision).toBe(3);
		history.undo();
		history.apply({
			expectedRevision: history.current.revision,
			operations: [{ type: 'removeObject', id: initial.objects[0]!.id }]
		});
		expect(history.canRedo).toBe(false);
		expect(history.current.revision).toBe(5);
	});

	test('import/reset can be undone and do not rewind revisions', () => {
		const project = createProject(source);
		const history = new ProjectHistory(source, project);
		const imported = parseProject(source, { ...project, revision: 100, objects: [] });
		expect(history.replace(imported).revision).toBe(1);
		expect(history.current.objects).toEqual([]);
		expect(history.undo().objects).toEqual(project.objects);
		expect(history.current.revision).toBe(2);
		expect(history.redo().objects).toEqual([]);
		expect(history.current.revision).toBe(3);
	});

	test('round-trips the project with real storage semantics', () => {
		const project = createProject(source);
		const entries = new Map<string, string>();
		const storage = {
			getItem: (key: string) => entries.get(key) ?? null,
			setItem: (key: string, value: string) => { entries.set(key, value); }
		};
		expect(loadProject(source, storage)).toMatchObject({ restored: false, error: null });
		expect(saveProject(storage, project)).toEqual({ ok: true });
		expect(entries.has(PROJECT_STORAGE_KEY)).toBe(true);
		expect(loadProject(source, storage)).toEqual({ project, restored: true, error: null });
		expect(parseProject(source, JSON.parse(serializeProject(project)))).toEqual(project);
	});

	test('reports corrupt or unavailable storage and retains a functioning manual project', () => {
		const malformed = loadProject(source, { getItem: () => '{' });
		expect(malformed.error).toContain('Nie udało się odczytać');
		expect(malformed.restored).toBe(false);
		expect(malformed.project.objects).toHaveLength(4);
		const incompatible = loadProject(source, {
			getItem: () => JSON.stringify({ ...createProject(source), sourceId: 'another-model' })
		});
		expect(incompatible.error).toContain('nie pasuje');
		const denied = loadProject(source, { getItem: () => { throw new Error('Denied'); } });
		expect(denied.error).toContain('Denied');
		const full = saveProject({ setItem: () => { throw new Error('QuotaExceeded'); } }, createProject(source));
		expect(full).toEqual({ ok: false, error: 'Nie udało się zapisać projektu: QuotaExceeded' });
	});

	test('failing replacement cannot disturb existing undo or redo', () => {
		const project = createProject(source);
		const history = new ProjectHistory(source, project);
		history.apply({
			expectedRevision: 0,
			operations: [{ type: 'removeObject', id: project.objects[0]!.id }]
		});
		history.undo();
		const before = history.current;
		expect(() => history.replace({ ...project, objects: [{ ...project.objects[0], color: 'red' } as DesignObject] })).toThrow();
		expect(history.current).toBe(before);
		expect(history.canRedo).toBe(true);
	});
});

describe('surface detail and furniture materials', () => {
	const material = { finish: 'wood', color: '#ad8761', roughness: 0.7, textureScale: 1.2, bumpStrength: 1.5 } as const;
	const wall = source.objects.find((object) => object.category === 'walls')!;

	test('edits source and furniture appearance in one reversible saved transaction', () => {
		const project = createProject(source);
		const furniture = project.objects[0]!;
		const history = new ProjectHistory(source, project);
		const changed = history.apply({ expectedRevision: 0, operations: [{ type: 'setSurfaceMaterial', ids: [wall.id, furniture.id], material }] });
		expect(changed.materialOverrides).toEqual({ [wall.id]: material, [furniture.id]: material });
		expect(changed.objects).toEqual(project.objects);
		expect(changed.revision).toBe(1);
		expect(parseProject(source, JSON.parse(serializeProject(changed)))).toEqual(changed);
		expect(history.undo().materialOverrides).toEqual({});
		expect(history.redo().materialOverrides).toEqual(changed.materialOverrides);
	});

	test('migrates old version 2 material detail without accepting unknown fields', () => {
		const project = createProject(source);
		const legacy = { version: 2, sourceId: project.sourceId, sourceRevision: project.sourceRevision, revision: 17, objects: project.objects };
		const { bumpStrength: _oldMissing, ...oldMaterial } = material;
		const restored = parseProject(source, { ...legacy, materialOverrides: { [wall.id]: oldMaterial } });
		expect(restored.revision).toBe(17);
		expect(restored.materialOverrides[wall.id]).toEqual({ ...oldMaterial, bumpStrength: 1 });
		for (const invalid of [{ ...oldMaterial, displacement: 1 }, { ...material, bumpStrength: undefined }, { ...material, bumpStrength: -0.1 }, { ...material, bumpStrength: 2.1 }, { ...material, bumpStrength: NaN }]) {
			expect(() => parseProject(source, { ...legacy, materialOverrides: { [wall.id]: invalid } })).toThrow();
		}
	});

	test('supports add then texture, legacy color changes and deleting an override', () => {
		const project = createProject(source);
		const furniture = createObject(source, '011', 'bench');
		const textured = applyOperations(source, project, { expectedRevision: 0, operations: [{ type: 'addObject', object: furniture }, { type: 'setSurfaceMaterial', ids: [furniture.id], material }, { type: 'setMaterial', id: furniture.id, color: '#ABCDEF' }] });
		expect(textured.materialOverrides[furniture.id]).toEqual({ ...material, color: '#abcdef' });
		expect(textured.objects.find((object) => object.id === furniture.id)?.color).toBe('#abcdef');
		const removed = applyOperations(source, textured, { expectedRevision: 1, operations: [{ type: 'removeObject', id: furniture.id }] });
		expect(removed.materialOverrides).toEqual({});
		expect(removed.objects).toEqual(project.objects);
	});

	test('keeps material batches atomic across furniture deletion, unknown ids and invalid detail', () => {
		const project = createProject(source);
		const before = serializeProject(project);
		const furniture = project.objects[0]!;
		for (const operations of [
			[{ type: 'setSurfaceMaterial', ids: [furniture.id], material }, { type: 'setSurfaceMaterial', ids: [wall.id, 'design-missing'], material }],
			[{ type: 'removeObject', id: furniture.id }, { type: 'setSurfaceMaterial', ids: [furniture.id], material }],
			[{ type: 'setSurfaceMaterial', ids: [wall.id], material }, { type: 'setSurfaceMaterial', ids: [furniture.id], material: { ...material, bumpStrength: Infinity } }]
		]) {
			expect(() => applyOperations(source, project, { expectedRevision: 0, operations })).toThrow();
			expect(serializeProject(project)).toBe(before);
		}
	});
});

describe('imported model assets', () => {
	const asset: ModelAsset = {
		id: `asset-${'a'.repeat(64)}`, name: 'Revit chair', sourceName: 'furniture.fbx',
		dimensions: [0.6, 0.85, 0.6], triangleCount: 64, partCount: 2
	};

	test('migrates exact v3 metadata without changing existing furniture or lighting', () => {
		const project = createProject(source);
		const legacy = {
			version: 3, sourceId: project.sourceId, sourceRevision: project.sourceRevision,
			revision: 27, objects: project.objects, materialOverrides: project.materialOverrides,
			lights: project.lights, lighting: project.lighting
		};
		expect(project).toMatchObject({ version: 4, assets: [] });
		expect(parseProject(source, legacy)).toEqual({ ...project, revision: 27 });
		expect(() => parseProject(source, { ...legacy, assets: [] })).toThrow();
	});

	test('registers a model and its first instance as one reversible transaction', () => {
		const project = createProject(source);
		const object: DesignObject = {
			...createObject(source, '011', 'pedestal'), kind: 'imported', assetId: asset.id,
			name: asset.name, dimensions: asset.dimensions, color: '#ffffff'
		};
		const history = new ProjectHistory(source, project);
		const next = history.apply({ expectedRevision: 0, operations: [{ type: 'registerAsset', asset }, { type: 'addObject', object }] });
		expect(next).toMatchObject({ version: 4, revision: 1, assets: [asset] });
		expect(next.objects.at(-1)).toEqual(object);
		expect(next.materialOverrides[object.id]).toBeUndefined();
		expect(history.undo()).toEqual({ ...project, revision: 2 });
		expect(history.redo()).toEqual({ ...next, revision: 3 });
		expect(parseProject(source, JSON.parse(serializeProject(next)))).toEqual(next);
	});

	test('places normalized assets on the real room floor without source coordinates', () => {
		const object = createImportedObject(source, '011', asset);
		expect(object).toMatchObject({ kind: 'imported', assetId: asset.id, name: asset.name, dimensions: asset.dimensions, position: [expect.any(Number), 0, expect.any(Number)], color: '#ffffff', origin: 'user' });
		expect(object.id).toStartWith('design-');
		for (const x of [-asset.dimensions[0] / 2, 0, asset.dimensions[0] / 2]) {
			for (const z of [-asset.dimensions[2] / 2, 0, asset.dimensions[2] / 2]) {
				expect(pointInRoom(source, '011', object.position[0] + x, object.position[2] + z)).toBe(true);
			}
		}
		expect(createImportedObject(source, '011', asset, 'ai').origin).toBe('ai');
		expect(() => createImportedObject(source, 'room-011', asset)).toThrow();
		expect(() => createImportedObject(source, '011', { ...asset, dimensions: [1, 4, 1] })).toThrow();
		expect(() => createObject(source, '011', 'imported' as never)).toThrow();
	});

	test('rejects dangling asset references and primitive asset fields', () => {
		const project = createProject(source);
		const object = createObject(source, '011', 'pedestal');
		for (const operations of [
			[{ type: 'addObject', object: { ...object, kind: 'imported', assetId: asset.id } }],
			[{ type: 'registerAsset', asset }, { type: 'addObject', object: { ...object, kind: 'imported' } }],
			[{ type: 'registerAsset', asset }, { type: 'addObject', object: { ...object, assetId: asset.id } }],
			[{ type: 'registerAsset', asset }, { type: 'registerAsset', asset }],
			[{ type: 'registerAsset', asset, source: 'forged' }]
		]) {
			expect(() => applyOperations(source, project, { expectedRevision: 0, operations })).toThrow();
		}
		expect(() => parseProject(source, { ...project, assets: [asset], objects: [{ ...object, kind: 'imported', assetId: `asset-${'b'.repeat(64)}` }] })).toThrow();
		expect(project).toMatchObject({ assets: [], revision: 0 });
	});

	test('validates asset fields and finite bounded dimensions and counts', () => {
		const project = createProject(source);
		for (const invalid of [
			{ ...asset, id: 'design-forged' }, { ...asset, id: `asset-${'A'.repeat(64)}` },
			{ ...asset, name: '' }, { ...asset, name: '\nInjected' }, { ...asset, name: 'a'.repeat(101) },
			{ ...asset, sourceName: '' }, { ...asset, sourceName: 'a\u0000.fbx' },
			{ ...asset, dimensions: [0, 1, 1] }, { ...asset, dimensions: [Infinity, 1, 1] },
			{ ...asset, dimensions: [1, 1] }, { ...asset, dimensions: [21, 1, 1] },
			{ ...asset, triangleCount: 0 }, { ...asset, triangleCount: NaN }, { ...asset, triangleCount: 1.5 },
			{ ...asset, triangleCount: MAX_ASSET_TRIANGLES + 1 },
			{ ...asset, triangleCount: 1, partCount: 2 },
			{ ...asset, partCount: 0 }, { ...asset, partCount: 1.5 }, { ...asset, partCount: MAX_ASSET_PARTS + 1 },
			{ ...asset, payload: 'untrusted' }
		]) {
			expect(() => parseProject(source, { ...project, assets: [invalid] })).toThrow();
			expect(() => applyOperations(source, project, { expectedRevision: 0, operations: [{ type: 'registerAsset', asset: invalid }] })).toThrow();
		}
		const { sourceName: _missing, ...incomplete } = asset;
		expect(() => parseProject(source, { ...project, assets: [incomplete] })).toThrow();
		expect(() => parseProject(source, { ...project, assets: [asset, asset] })).toThrow();
		expect(() => parseProject(source, { ...project, assets: null })).toThrow();
	});

	test('enforces catalog and rendered triangle budgets before committing', () => {
		const project = createProject(source);
		const assets = Array.from({ length: MAX_ASSETS + 1 }, (_, index) => ({ ...asset, id: `asset-${index.toString(16).padStart(64, '0')}` }));
		expect(() => parseProject(source, { ...project, assets })).toThrow();
		const detailed = { ...asset, triangleCount: MAX_ASSET_TRIANGLES };
		const detailedAssets = Array.from({ length: MAX_ASSET_CATALOG_TRIANGLES / MAX_ASSET_TRIANGLES + 1 }, (_, index) => ({ ...detailed, id: `asset-${index.toString(16).padStart(64, '0')}` }));
		expect(() => parseProject(source, { ...project, assets: detailedAssets })).toThrow();
		expect(() => applyOperations(source, project, { expectedRevision: 0, operations: detailedAssets.map((entry) => ({ type: 'registerAsset', asset: entry })) })).toThrow();
		const object = { ...createObject(source, '011', 'pedestal'), kind: 'imported', assetId: asset.id };
		const objects = Array.from({ length: MAX_PROP_TRIANGLES / MAX_ASSET_TRIANGLES }, (_, index) => ({ ...object, id: `design-imported-${index}` }));
		const full = parseProject(source, { ...project, assets: [detailed], objects });
		expect(full.objects).toHaveLength(objects.length);
		expect(() => applyOperations(source, full, { expectedRevision: 0, operations: [{ type: 'addObject', object: { ...object, id: 'design-over-budget' } }] })).toThrow();
		expect(full.revision).toBe(0);
	});

	test('copies and freezes registered metadata and keeps failures atomic', () => {
		const project = createProject(source);
		const dimensions = [...asset.dimensions];
		const input = { ...asset, dimensions };
		const next = applyOperations(source, project, { expectedRevision: 0, operations: [{ type: 'registerAsset', asset: input }] });
		dimensions[0] = 10;
		input.name = 'Changed';
		expect(next.assets).toEqual([asset]);
		expect(Object.isFrozen(next.assets)).toBe(true);
		expect(Object.isFrozen(next.assets[0])).toBe(true);
		expect(Object.isFrozen(next.assets[0]!.dimensions)).toBe(true);
		const history = new ProjectHistory(source, project);
		expect(() => history.apply({ expectedRevision: 0, operations: [{ type: 'registerAsset', asset }, { type: 'removeObject', id: 'design-missing' }] })).toThrow();
		expect(history.current).toEqual(project);
		expect(history.canUndo).toBe(false);
		expect(() => applyOperations(source, next, { expectedRevision: 0, operations: [{ type: 'registerAsset', asset: { ...asset, id: `asset-${'b'.repeat(64)}` } }] })).toThrow();
	});

	test('retains assets through current, undo and redo ownership without exposing history', () => {
		const project = createProject(source);
		const history = new ProjectHistory(source, project);
		expect(history.referencedAssetIds).toEqual(new Set());
		history.apply({ expectedRevision: 0, operations: [{ type: 'registerAsset', asset }] });
		expect(history.referencedAssetIds).toEqual(new Set([asset.id]));
		history.undo();
		expect(history.referencedAssetIds).toEqual(new Set([asset.id]));
		const other = { ...asset, id: `asset-${'b'.repeat(64)}` };
		history.apply({ expectedRevision: history.current.revision, operations: [{ type: 'registerAsset', asset: other }] });
		expect(history.referencedAssetIds).toEqual(new Set([other.id]));
		history.replace(project);
		expect(history.referencedAssetIds).toEqual(new Set([other.id]));
		(history.referencedAssetIds as Set<string>).clear();
		expect(history.referencedAssetIds).toEqual(new Set([other.id]));
		history.undo();
		expect(history.current.assets).toEqual([other]);
		history.redo();
		expect(history.current.assets).toEqual([]);
	});

	test('color edits create an explicit override while reset restores the model palette', () => {
		const project = createProject(source);
		const object = { ...createObject(source, '011', 'pedestal'), kind: 'imported', assetId: asset.id, color: '#ffffff' };
		const imported = applyOperations(source, project, { expectedRevision: 0, operations: [{ type: 'registerAsset', asset }, { type: 'addObject', object }] });
		const painted = applyOperations(source, imported, { expectedRevision: 1, operations: [{ type: 'setMaterial', id: object.id, color: '#ABCDEF' }] });
		expect(painted.materialOverrides[object.id]).toEqual({ finish: 'paint', color: '#abcdef', roughness: 0.68, textureScale: 1, bumpStrength: 1 });
		const reset = applyOperations(source, painted, { expectedRevision: 2, operations: [{ type: 'setSurfaceMaterial', ids: [object.id], material: null }] });
		expect(reset.materialOverrides[object.id]).toBeUndefined();
		const removed = applyOperations(source, painted, { expectedRevision: 2, operations: [{ type: 'removeObject', id: object.id }] });
		expect(removed.assets).toEqual([asset]);
		expect(removed.materialOverrides[object.id]).toBeUndefined();
	});
});
