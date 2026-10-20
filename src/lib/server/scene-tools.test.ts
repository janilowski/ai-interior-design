import { describe, expect, test } from 'bun:test';
import sceneData from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../model-types.js';
import { applyOperations, createObject, createProject, MAX_OPERATIONS } from '../project.js';
import { SceneTools } from './scene-tools.js';

const source = sceneData as unknown as Scene;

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
});
