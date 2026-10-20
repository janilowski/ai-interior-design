import { describe, expect, test } from 'bun:test';
import type { Scene, SceneObject } from './model-types';
import { defaultSurfaceMaterial, MATERIAL_FINISHES, type SurfaceMaterial } from './materials';
import {
	applyOperations,
	createObject,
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
		const material = { finish: 'stone', color: '#AAA090', roughness: 0.9, textureScale: 1.2 };
		const next = applyOperations(source, project, {
			expectedRevision: project.revision,
			operations: [{ type: 'setSurfaceMaterial', ids: [wall.id], material }]
		});
		expect(next).toMatchObject({
			version: 2,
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
			{ ...project, version: 3 },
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
	const material: SurfaceMaterial = { finish: 'stone', color: '#aaa090', roughness: 0.9, textureScale: 1.2 };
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
			finish: 'paint', color: '#f0f1ed', roughness: original.roughness, textureScale: 1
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
			{ type: 'setSurfaceMaterial', ids: [project.objects[0]!.id], material },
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
			{ [project.objects[0]!.id]: material },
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
