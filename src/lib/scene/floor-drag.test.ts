import { describe, expect, test } from 'bun:test';
import sourceData from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene, SceneObject, Vec2 } from '#lib/model-types.js';
import { createProject, ProjectHistory, serializeProject, worldFootprint, type DesignObject } from '#lib/project.js';
import { FloorDragArea } from './floor-drag.js';

const source = sourceData as unknown as Scene;
const room = source.rooms.find((entry) => entry.sourceCode === '011')!;
const sourceFloor = source.objects.find((entry) => entry.id === room.floorObjectId)!;
const rectangle: readonly Vec2[] = [[-4, -4], [4, -4], [4, 4], [-4, 4]];

function floorSource(outer: readonly Vec2[] = rectangle, holes: readonly (readonly Vec2[])[] = []): Scene {
  const floor: SceneObject = {
    ...sourceFloor,
    id: 'test-floor', roomIds: ['test'],
    geometry: { ...sourceFloor.geometry, outer, holes },
    transform: { position: [0, 0, 0], rotationY: 0, scale: [1, 1, 1] }
  };
  return {
    ...source,
    rooms: [{ ...room, id: 'room-test', sourceCode: 'test', floorObjectId: floor.id }],
    objects: [floor]
  };
}

const bench: DesignObject = {
  id: 'design-test', name: 'Test', kind: 'bench', roomCode: 'test', origin: 'user',
  position: [0, 0, 0], rotationY: 0, dimensions: [2, 0.45, 1], color: '#729688'
};

describe('manual floor placement', () => {
  test('grounds elevated furniture without changing the supplied object or model', () => {
    const fixture = floorSource();
    const elevated = { ...bench, position: [0, 3, 0] as const };
    const before = JSON.stringify({ fixture, elevated });
    expect(new FloorDragArea(fixture, 'test').position(elevated, 1, 2)).toEqual([1, 0, 2]);
    expect(JSON.stringify({ fixture, elevated })).toBe(before);
  });

  test('accepts actual source room 011 and uses room codes, not catalogue IDs', () => {
    const object = createProject(source).objects[0]!;
    const area = new FloorDragArea(source, '011');
    expect(area.position(object, object.position[0], object.position[2])).toEqual(object.position);
    expect(new FloorDragArea(source, 'room-011').position(object, object.position[0], object.position[2])).toBeNull();
  });

  test('grounds an imported chair and checks its scaled, rotated footprint', () => {
    const chair: DesignObject = {
      ...bench, kind: 'imported', assetId: `asset-${'a'.repeat(64)}`,
      dimensions: [0.67326, 0.889017, 0.640308], position: [0, 2, 0]
    };
    const area = new FloorDragArea(floorSource(), 'test');
    expect(area.position(chair, 3.6, 0)).toEqual([3.6, 0, 0]);
    expect(area.position(chair, 3.7, 0)).toBeNull();
    expect(area.position({ ...chair, dimensions: [2, 0.889017, 0.640308] }, 3.6, 0)).toBeNull();
    expect(area.position({ ...chair, dimensions: [2, 0.889017, 0.640308], rotationY: Math.PI / 2 }, 3.6, 0)).toEqual([3.6, 0, 0]);
  });

  test('preserves the supplied room 011 floor holes', () => {
    const object = { ...createProject(source).objects[0]!, dimensions: [0.05, 0.45, 0.05] as const };
    const area = new FloorDragArea(source, '011');
    const holes = worldFootprint(sourceFloor).holes;
    expect(holes).toHaveLength(13);
    for (const hole of holes) {
      const x = hole.reduce((sum, point) => sum + point[0], 0) / hole.length;
      const z = hole.reduce((sum, point) => sum + point[1], 0) / hole.length;
      expect(area.position(object, x, z)).toBeNull();
    }
  });

  test('keeps the entire rotated and resized footprint on the floor', () => {
    const area = new FloorDragArea(floorSource(), 'test');
    expect(area.position(bench, 3, 0)).toEqual([3, 0, 0]);
    expect(area.position(bench, 3.01, 0)).toBeNull();
    expect(area.position({ ...bench, rotationY: Math.PI / 2 }, 3.4, 0)).toEqual([3.4, 0, 0]);
    expect(area.position({ ...bench, rotationY: Math.PI / 4 }, 3, 0)).toBeNull();
    expect(area.position({ ...bench, dimensions: [8.01, 0.45, 1] }, 0, 0)).toBeNull();
  });

  test('rejects tiny holes enclosed between the nine usual placement samples', () => {
    const hole: readonly Vec2[] = [[0.2, 0.1], [0.3, 0.1], [0.3, 0.2], [0.2, 0.2]];
    const area = new FloorDragArea(floorSource(rectangle, [hole]), 'test');
    expect(area.position(bench, 0, 0)).toBeNull();
    expect(area.position(bench, -2, 0)).toEqual([-2, 0, 0]);
  });

  test('rejects crossing or touching a hole, including collinear edges', () => {
    const hole: readonly Vec2[] = [[1, -1], [2, -1], [2, 1], [1, 1]];
    const area = new FloorDragArea(floorSource(rectangle, [hole]), 'test');
    expect(area.position(bench, 0, 0)).toBeNull();
    expect(area.position(bench, 0.1, 0)).toBeNull();
    expect(area.position(bench, 0, 1.5)).toBeNull();
    expect(area.position(bench, -0.001, 0)).toEqual([-0.001, 0, 0]);
  });

  test('rejects a concave notch even when all furniture corners remain inside', () => {
    const outer: readonly Vec2[] = [[-4, -4], [4, -4], [4, 4], [0.3, 4], [0.3, 0.1], [0.2, 0.1], [0.2, 4], [-4, 4]];
    const area = new FloorDragArea(floorSource(outer), 'test');
    expect(area.position(bench, 0, 0)).toBeNull();
    expect(area.position(bench, -2, 0)).toEqual([-2, 0, 0]);
  });

  test('checks notch crossings at polygon vertices instead of only proper edge intersections', () => {
    const outer: readonly Vec2[] = [[-4, -4], [4, -4], [4, 4], [0.5, 4], [0.5, 0.5], [0, 0.2], [-0.5, 0.5], [-0.5, 4], [-4, 4]];
    const area = new FloorDragArea(floorSource(outer), 'test');
    expect(area.position(bench, 0, 0)).toBeNull();
  });

  test('allows outer-boundary contact, closed rings and source floor transforms', () => {
    const fixture = floorSource([...rectangle, rectangle[0]!]);
    const transformed: Scene = {
      ...fixture,
      objects: [{ ...fixture.objects[0]!, transform: { position: [10, 0, 20], rotationY: Math.PI / 2, scale: [2, 1, 3] } }]
    };
    expect(new FloorDragArea(fixture, 'test').position(bench, 3, 3.5)).toEqual([3, 0, 3.5]);
    expect(new FloorDragArea(transformed, 'test').position(bench, 10, 20)).toEqual([10, 0, 20]);
    expect(new FloorDragArea(transformed, 'test').position(bench, 22, 20)).toBeNull();
  });

  test('refuses missing, disabled, non-floor or non-zero-height floor data', () => {
    const fixture = floorSource();
    const invalid: Scene[] = [
      { ...fixture, objects: [] },
      { ...fixture, objects: [{ ...fixture.objects[0]!, enabled: false }] },
      { ...fixture, objects: [{ ...fixture.objects[0]!, category: 'walls' }] },
      { ...fixture, objects: [{ ...fixture.objects[0]!, transform: { ...fixture.objects[0]!.transform, position: [0, 1, 0] } }] },
      { ...fixture, objects: [{ ...fixture.objects[0]!, geometry: { ...fixture.objects[0]!.geometry, outer: [] } }] }
    ];
    for (const candidate of invalid) {
      expect(new FloorDragArea(candidate, 'test').position(bench, 0, 0)).toBeNull();
    }
  });

  test('rejects invalid coordinates, dimensions, rotations, identities and room changes', () => {
    const area = new FloorDragArea(floorSource(), 'test');
    for (const [x, z] of [[NaN, 0], [0, Infinity], [-Infinity, 0]]) {
      expect(area.position(bench, x!, z!)).toBeNull();
    }
    const invalid: DesignObject[] = [
      { ...bench, dimensions: [0, 0.45, 1] },
      { ...bench, dimensions: [2, NaN, 1] },
      { ...bench, rotationY: Infinity },
      { ...bench, position: [NaN, 0, 0] },
      { ...bench, id: 'test-floor' },
      { ...bench, id: 'design-' },
      { ...bench, roomCode: '011' }
    ];
    for (const object of invalid) {
      expect(area.position(object, 0, 0)).toBeNull();
    }
  });

  test('commits one shared move, restores elevation on undo and rejects stale releases', () => {
    const initial = createProject(source);
    const original = initial.objects[0]!;
    const elevated: DesignObject = { ...original, position: [original.position[0], 1, original.position[2]] };
    const history = new ProjectHistory(source, { ...initial, objects: [elevated, ...initial.objects.slice(1)] });
    const area = new FloorDragArea(source, elevated.roomCode);
    const position = area.position(elevated, elevated.position[0], elevated.position[2])!;
    const beforeSource = JSON.stringify(source);
    const batch = { expectedRevision: history.current.revision, operations: [{ type: 'moveObject', id: elevated.id, position }] };

    history.apply(batch);
    expect(history.current.revision).toBe(1);
    expect(history.current.objects[0]!.position).toEqual(position);
    expect(history.undo().objects[0]!.position).toEqual(elevated.position);
    expect(history.canUndo).toBe(false);
    expect(history.redo().objects[0]!.position).toEqual(position);
    const beforeStale = serializeProject(history.current);
    expect(() => history.apply(batch)).toThrow();
    expect(serializeProject(history.current)).toBe(beforeStale);
    expect(JSON.stringify(source)).toBe(beforeSource);
  });
});
