import { describe, expect, test } from 'bun:test';
import { Group, Vector3 } from 'three';
import sourceData from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene, SceneObject, Vec2, Vec3 } from '#lib/model-types.js';
import { createProject, type DesignObject } from '#lib/project.js';
import { BODY_RADIUS, EYE_HEIGHT, WalkArea } from './walk.js';
import { VrNavigation } from './vr-navigation.js';

const source = sourceData as unknown as Scene;
const room = source.rooms.find((entry) => entry.sourceCode === '011')!;
const sourceFloor = source.objects.find((entry) => entry.id === room.floorObjectId)!;

function fixtureObject(id: string, category: SceneObject['category'], outer: readonly Vec2[], holes: readonly (readonly Vec2[])[] = []): SceneObject {
  return {
    ...sourceFloor, id, category, enabled: true, collision: category !== 'floors', roomIds: ['test'],
    geometry: { type: 'extrudedPolygon', outer, holes, baseY: category === 'floors' ? -0.12 : 0, height: category === 'floors' ? 0.12 : 3 },
    transform: { position: [0, 0, 0], rotationY: 0, scale: [1, 1, 1] }
  };
}

const floor = fixtureObject('test-floor', 'floors', [[-4, -4], [4, -4], [4, 4], [-4, 4]], [[[2, 2], [3, 2], [3, 3], [2, 3]]]);
const wall = fixtureObject('test-wall', 'walls', [[-0.05, -4], [0.05, -4], [0.05, 4], [-0.05, 4]]);
const testSource: Scene = {
  ...source,
  rooms: [{ ...room, id: 'room-test', sourceCode: 'test', floorObjectId: floor.id, labelPosition: [-2, 0, 0] }],
  objects: [floor, wall]
};
const bench: DesignObject = {
  id: 'design-test', name: 'Test', kind: 'bench', roomCode: 'test', origin: 'user',
  position: [-2, 0, 2], rotationY: 0, dimensions: [1, 0.45, 0.5], color: '#729688'
};

describe('VR floor-space navigation', () => {
  test('anchors the real model safe start without adding desktop eye height', () => {
    const furniture = createProject(source).objects;
    const area = new WalkArea(source, 2.2);
    const start = area.start('011', furniture)!;
    const rig = new Group();
    const navigation = new VrNavigation(rig, area, () => furniture, start);
    const localHead: Vec3 = [2, 1.7, -3];

    expect(navigation.updateHead(localHead)).toBe(true);
    expect(navigation.getHeadPosition()).toEqual([start[0], 1.7, start[1]]);
    expect(rig.position.y).toBe(0);
    rig.updateMatrixWorld();
    const worldHead = rig.localToWorld(new Vector3(...localHead));
    expect(worldHead.x).toBeCloseTo(start[0]);
    expect(worldHead.y).toBeCloseTo(1.7);
    expect(worldHead.z).toBeCloseTo(start[1]);
  });

  test('uses tracked height and sweeps room-scale motion under rig yaw', () => {
    const rig = new Group();
    rig.rotation.y = Math.PI / 2;
    const navigation = new VrNavigation(rig, new WalkArea(testSource), () => [], [-2, 0]);
    navigation.updateHead([1, 1.7, 2]);
    navigation.updateHead([1.3, 1.4, 2.5]);

    const [x, y, z] = navigation.getHeadPosition();
    expect(x).toBeCloseTo(-1.5);
    expect(y).toBe(1.4);
    expect(z).toBeCloseTo(-0.3);
    expect(rig.position.y).toBe(0);
  });

  test('blocks room-scale tracking through thin walls, even after a large tracking jump', () => {
    const rig = new Group();
    const area = new WalkArea(testSource);
    const navigation = new VrNavigation(rig, area, () => [], [-2, 0]);
    navigation.updateHead([0, 1.7, 0]);
    navigation.updateHead([4, 1.7, 0]);
    expect(navigation.getHeadPosition()[0]).toBeLessThanOrEqual(-0.05 - BODY_RADIUS);
    navigation.updateHead([100_000, 1.7, 0]);
    expect(navigation.getHeadPosition()[0]).toBeLessThanOrEqual(-0.05 - BODY_RADIUS);
    expect(area.canStand(navigation.getHeadPosition()[0], navigation.getHeadPosition()[2])).toBe(true);
  });

  test('teleports the head to the target while preserving height and tracked origin', () => {
    const rig = new Group();
    const navigation = new VrNavigation(rig, new WalkArea(testSource), () => [], [-2, 0]);
    const localHead: Vec3 = [1.2, 1.7, 0.7];
    navigation.updateHead(localHead);
    navigation.snapTurn(1);
    expect(navigation.teleport([-3, 0, -2])).toBe(true);
    expect(navigation.getHeadPosition()).toEqual([-3, 1.7, -2]);
    rig.updateMatrixWorld();
    const worldHead = rig.localToWorld(new Vector3(...localHead));
    expect(worldHead.distanceTo(new Vector3(-3, 1.7, -2))).toBeLessThan(1e-10);
    expect(rig.position.y).toBe(0);
    navigation.updateHead(localHead);
    expect(navigation.getHeadPosition()[0]).toBeCloseTo(-3);
    expect(navigation.getHeadPosition()[1]).toBe(1.7);
    expect(navigation.getHeadPosition()[2]).toBeCloseTo(-2);
  });

  test('rejects walls, floor holes, edges, non-floor targets and non-finite targets atomically', () => {
    const rig = new Group();
    const navigation = new VrNavigation(rig, new WalkArea(testSource), () => [], [-2, 0]);
    navigation.updateHead([0.2, 1.7, -0.3]);
    const before = rig.position.clone();
    const headBefore = navigation.getHeadPosition();
    const invalid: Vec3[] = [[0, 0, 0], [2.5, 0, 2.5], [3.95, 0, 0], [-2, 1, 0], [NaN, 0, 0], [-2, 0, Infinity]];

    for (const target of invalid) {
      expect(navigation.teleport(target)).toBe(false);
      expect(rig.position.equals(before)).toBe(true);
      expect(navigation.getHeadPosition()).toEqual(headBefore);
    }
  });

  test('keeps excluded stairs out of VR navigation', () => {
    const area = new WalkArea(source, 2.2);
    for (const code of ['004', '025', '026', '013b', '020b', '027', '032', '033']) {
      expect(area.start(code, [])).toBeNull();
    }

    const stairsOnly: Scene = { ...testSource, rooms: [{ ...testSource.rooms[0]!, flatStairPlaceholder: true }] };
    expect(() => new VrNavigation(new Group(), new WalkArea(stairsOnly), () => [], [-2, 0])).toThrow();
  });

  test('snap-turns 30 degrees around the head without moving it', () => {
    const rig = new Group();
    const navigation = new VrNavigation(rig, new WalkArea(testSource), () => [], [-2, 0]);
    const localHead: Vec3 = [1.3, 1.72, -0.8];
    navigation.updateHead(localHead);
    const before = navigation.getHeadPosition();

    navigation.snapTurn(1);
    expect(rig.rotation.y).toBeCloseTo(Math.PI / 6);
    rig.updateMatrixWorld();
    expect(rig.localToWorld(new Vector3(...localHead)).distanceTo(new Vector3(...before))).toBeLessThan(1e-10);
    navigation.snapTurn(-1);
    expect(rig.rotation.y).toBeCloseTo(0);
    expect(navigation.getHeadPosition()).toEqual(before);
  });

  test('checks live furniture edits for teleport and room-scale movement', () => {
    let furniture: readonly DesignObject[] = [];
    const area = new WalkArea(testSource);
    const navigation = new VrNavigation(new Group(), area, () => furniture, [-2, 0]);
    navigation.updateHead([0, 1.7, 0]);
    expect(navigation.teleport([-2, 0, 2])).toBe(true);
    expect(navigation.teleport([-2, 0, 0])).toBe(true);
    furniture = [{ ...bench, dimensions: [2, 1.5, 2] }];

    expect(navigation.teleport([-2, 0, 2])).toBe(false);
    navigation.updateHead([0, 1.7, 3]);
    expect(navigation.getHeadPosition()[2]).toBeLessThan(1 - BODY_RADIUS);
    expect(area.canStand(navigation.getHeadPosition()[0], navigation.getHeadPosition()[2], furniture)).toBe(true);
  });

  test('keeps desktop clearance unchanged while VR can reserve more overhead space', () => {
    const overhead: SceneObject = { ...wall, id: 'overhead', geometry: { ...wall.geometry, outer: [[-3, -1], [-1, -1], [-1, 1], [-3, 1]], baseY: 2, height: 0.1 } };
    const lowCeiling: Scene = { ...testSource, objects: [floor, overhead] };
    expect(new WalkArea(lowCeiling).canStand(-2, 0)).toBe(true);
    expect(new WalkArea(lowCeiling, 2.2).canStand(-2, 0)).toBe(false);
    const highFurniture: DesignObject = { ...bench, position: [-2, 2, 0], dimensions: [1, 0.1, 1] };
    const empty: Scene = { ...testSource, objects: [floor] };
    expect(new WalkArea(empty).canStand(-2, 0, [highFurniture])).toBe(true);
    expect(new WalkArea(empty, 2.2).canStand(-2, 0, [highFurniture])).toBe(false);
    expect(EYE_HEIGHT).toBe(1.65);
  });

  test('rejects invalid tracking samples without changing the rig or tracked height', () => {
    const rig = new Group();
    const navigation = new VrNavigation(rig, new WalkArea(testSource), () => [], [-2, 0]);
    navigation.updateHead([0, 1.7, 0]);
    const before = rig.position.clone();
    expect(navigation.updateHead([NaN, 1.7, 0])).toBe(false);
    expect(navigation.updateHead([0, Infinity, 0])).toBe(false);
    expect(rig.position.equals(before)).toBe(true);
    expect(navigation.getHeadPosition()).toEqual([-2, 1.7, 0]);
  });
});
