import { describe, expect, test } from 'bun:test';
import { Box3, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import sourceData from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene, SceneObject, Vec2 } from '../model-types';
import { createProject, worldFootprint, type DesignObject } from '../project';
import { designGroup, disposeGroup, sourceGeometry } from './geometry';
import { BODY_RADIUS, EYE_HEIGHT, WalkArea } from './walk';

const source = sourceData as unknown as Scene;
const regions = await Bun.file('MIA02_13_00S-3D-model/space-model/walking-regions.geojson').json() as {
  features: { id: string; properties: { candidateWalkable: boolean }; geometry: { coordinates: number[][][] } }[];
};
const room = source.rooms.find((item) => item.sourceCode === '011')!;
const floor = source.objects.find((item) => item.id === room.floorObjectId)!;

function squareObject(id: string, category: SceneObject['category'], outer: readonly Vec2[], holes: readonly (readonly Vec2[])[] = []): SceneObject {
  return {
    ...floor, id, category, roomIds: ['test'], collision: category !== 'floors',
    geometry: { type: 'extrudedPolygon', outer, holes, baseY: category === 'floors' ? -0.12 : 0, height: category === 'floors' ? 0.12 : 3 },
    transform: { position: [0, 0, 0], rotationY: 0, scale: [1, 1, 1] }
  };
}

const testFloor = squareObject('test-floor', 'floors', [[-4, -4], [4, -4], [4, 4], [-4, 4], [-4, -4]], [[[2, 2], [3, 2], [3, 3], [2, 3], [2, 2]]]);
const wall = squareObject('test-wall', 'walls', [[-0.05, -4], [0.05, -4], [0.05, 4], [-0.05, 4], [-0.05, -4]]);
const testSource: Scene = {
  ...source,
  objects: [testFloor, wall],
  rooms: [{ ...room, id: 'room-test', sourceCode: 'test', floorObjectId: testFloor.id, labelPosition: [-2, 0, 0] }]
};

describe('authoritative JSON rendering', () => {
  test('preserves metre scale, floor elevation and every source footprint bound', () => {
    for (const object of source.objects) {
      const geometry = sourceGeometry(object);
      const box = geometry.boundingBox!;
      const xs = object.geometry.outer.map(([x]) => x);
      const zs = object.geometry.outer.map(([, z]) => z);
      expect(box.min.x).toBeCloseTo(Math.min(...xs), 4);
      expect(box.max.x).toBeCloseTo(Math.max(...xs), 4);
      expect(box.min.z).toBeCloseTo(Math.min(...zs), 4);
      expect(box.max.z).toBeCloseTo(Math.max(...zs), 4);
      expect(box.min.y).toBeCloseTo(object.geometry.baseY, 5);
      expect(box.max.y).toBeCloseTo(object.geometry.baseY + object.geometry.height, 5);
      geometry.dispose();
    }
  });

  test('triangulates floor holes without filling them', () => {
    const geometry = sourceGeometry(testFloor);
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const mesh = new Mesh(geometry, material);
    mesh.updateMatrixWorld();
    const ray = new Raycaster(new Vector3(2.5, 5, 2.5), new Vector3(0, -1, 0));
    expect(ray.intersectObject(mesh)).toHaveLength(0);
    ray.set(new Vector3(-2, 5, 0), new Vector3(0, -1, 0));
    expect(ray.intersectObject(mesh).length).toBeGreaterThan(0);
    geometry.dispose();
    material.dispose();
  });

  test('preserves all source polygon volumes, including the documented touching wall holes', () => {
    const ringArea = (ring: readonly Vec2[]) => Math.abs(ring.reduce((sum, [x, z], index) => {
      const next = ring[(index + 1) % ring.length];
      return sum + x * next[1] - next[0] * z;
    }, 0)) / 2;

    for (const object of source.objects) {
      const geometry = sourceGeometry(object);
      const positions = geometry.getAttribute('position');
      let volume = 0;
      for (let index = 0; index < positions.count; index += 3) {
        const a = new Vector3().fromBufferAttribute(positions, index);
        const b = new Vector3().fromBufferAttribute(positions, index + 1);
        const c = new Vector3().fromBufferAttribute(positions, index + 2);
        volume += a.dot(b.cross(c)) / 6;
      }
      const expected = (ringArea(object.geometry.outer) - object.geometry.holes.reduce((sum, hole) => sum + ringArea(hole), 0)) * object.geometry.height;
      expect(Math.abs(Math.abs(volume) - expected)).toBeLessThan(0.001);
      geometry.dispose();
    }
  });

  test('keeps furniture bases on floor while resizing, rotating and rebuilding', () => {
    const object: DesignObject = { id: 'design-test', name: 'Test', kind: 'showcase', roomCode: '011', origin: 'user', position: [2, 0, 3], rotationY: Math.PI / 2, dimensions: [1.2, 1.5, 0.7], color: '#729688' };
    const group = designGroup(object);
    const box = new Box3().setFromObject(group);
    expect(box.min.y).toBeCloseTo(0);
    expect(box.max.y).toBeCloseTo(1.5);
    expect(box.max.x - box.min.x).toBeCloseTo(0.7);
    expect(box.max.z - box.min.z).toBeCloseTo(1.2);
    expect(group.children.every((child) => child.userData.objectId === object.id)).toBe(true);
    disposeGroup(group);
    expect(group.children).toHaveLength(0);
  });

  test('supplied walking-region coordinates agree with authoritative floor transforms', () => {
    expect(regions.features).toHaveLength(source.rooms.length);
    for (const feature of regions.features) {
      const sourceRoom = source.rooms.find((item) => item.id === feature.id)!;
      const sourceFloor = source.objects.find((item) => item.id === sourceRoom.floorObjectId)!;
      const footprint = worldFootprint(sourceFloor);
      const exportedRings = feature.geometry.coordinates;
      const expectedRings = [footprint.outer, ...footprint.holes];
      expect(exportedRings).toHaveLength(expectedRings.length);
      // Region winding may differ; compare the unique vertex sets in local XZ metres.
      const vertices = (rings: readonly (readonly (readonly number[])[])[]) => rings.flatMap((ring) => ring.map(([x, z]) => `${x.toFixed(5)},${z.toFixed(5)}`));
      expect(new Set(vertices(exportedRings))).toEqual(new Set(vertices(expectedRings)));
      expect(feature.properties.candidateWalkable).toBe(sourceRoom.candidateWalkable);
    }
  });

  test('collision GLB identities and world bounds agree with source geometry', async () => {
    const bytes = await Bun.file('MIA02_13_00S-3D-model/space-model/collision.glb').arrayBuffer();
    const gltf = await new GLTFLoader().parseAsync(bytes, '');
    const sourceColliders = source.objects.filter((object) => object.enabled && object.collision);
    const nodes: Mesh[] = [];
    gltf.scene.traverse((object) => { if (object instanceof Mesh) { nodes.push(object); } });
    expect(nodes).toHaveLength(sourceColliders.length);
    for (const node of nodes) {
      const original = sourceColliders.find((item) => item.id === node.userData.objectId)!;
      expect(original).toBeDefined();
      const mesh = new Mesh(sourceGeometry(original));
      mesh.position.set(...original.transform.position);
      mesh.rotation.y = original.transform.rotationY;
      mesh.scale.set(...original.transform.scale);
      const generated = new Box3().setFromObject(mesh);
      const exported = new Box3().setFromObject(node);
      expect(generated.min.distanceTo(exported.min)).toBeLessThan(0.0001);
      expect(generated.max.distanceTo(exported.max)).toBeLessThan(0.0001);
      mesh.geometry.dispose();
    }
    disposeGroup(gltf.scene);
  });
});

describe('conservative basic walking', () => {
  test('excludes stairs and starts room 011 with verified body clearance', () => {
    const area = new WalkArea(source);
    const demos = createProject(source).objects;
    for (const code of ['004', '025', '026', '013b', '020b', '027', '032', '033']) {
      expect(area.start(code, demos)).toBeNull();
    }
    const start = area.start('011', demos);
    expect(start).not.toBeNull();
    expect(area.canStand(...start!, demos)).toBe(true);
    expect(EYE_HEIGHT).toBe(1.65);
  });

  test('blocks floor edges, holes, walls and resized furniture', () => {
    const area = new WalkArea(testSource);
    expect(area.canStand(-2, 0)).toBe(true);
    expect(area.canStand(4 - BODY_RADIUS / 2, 0)).toBe(false);
    expect(area.canStand(2.5, 2.5)).toBe(false);
    expect(area.canStand(0, 0)).toBe(false);
    expect(area.canStand(-0.05 - BODY_RADIUS / 2, 0)).toBe(false);
    const object: DesignObject = { id: 'design-test', name: 'Test', kind: 'bench', roomCode: 'test', origin: 'user', position: [-2, 0, 0], rotationY: Math.PI / 4, dimensions: [2, 0.45, 0.6], color: '#729688' };
    expect(area.canStand(-2, 0, [object])).toBe(false);
    expect(area.canStand(-2, -2, [object])).toBe(true);
  });

  test('sweeps long moves without tunnelling through thin source walls', () => {
    const area = new WalkArea(testSource);
    const [x, z] = area.move([-2, -2], [4, 2], []);
    expect(x).toBeLessThanOrEqual(-0.05 - BODY_RADIUS);
    expect(z).toBeCloseTo(0);
    expect(area.canStand(x, z)).toBe(true);
  });
});
