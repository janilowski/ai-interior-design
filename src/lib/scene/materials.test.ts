import { describe, expect, test } from 'bun:test';
import { Color, DataTexture, Mesh, NoColorSpace, RepeatWrapping, SRGBColorSpace, Vector3 } from 'three';
import sourceData from '../../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { SurfaceMaterial } from '../materials.js';
import type { Scene } from '../model-types.js';
import { sourceGeometry } from './geometry.js';
import { SceneMaterials } from './materials.js';

const source = sourceData as unknown as Scene;
const wall = source.objects.find((object) => object.category === 'walls')!;
const stone: SurfaceMaterial = { finish: 'stone', color: '#a59d89', roughness: 0.92, textureScale: 1.5 };

describe('architectural surface rendering', () => {
  test('applies and removes textured finishes without modifying source geometry or transforms', () => {
    const surfaces = new SceneMaterials(source);
    const material = surfaces.create(wall);
    const geometry = sourceGeometry(wall);
    const mesh = new Mesh(geometry, material);
    mesh.position.set(...wall.transform.position);
    mesh.rotation.y = wall.transform.rotationY;
    mesh.scale.set(...wall.transform.scale);
    const positions = geometry.getAttribute('position').array.slice();
    const normals = geometry.getAttribute('normal').array.slice();
    const bounds = geometry.boundingBox!.clone();
    const originalColor = material.color.clone();
    const originalRoughness = material.roughness;
    const originalMetalness = material.metalness;
    const transform = mesh.matrix.clone();

    surfaces.apply(material, wall, stone);
    expect(material.map).not.toBeNull();
    expect(material.bumpMap).not.toBeNull();
    expect(material.displacementMap).toBeNull();
    expect(material.color.getHexString()).toBe('a59d89');
    expect(material.roughness).toBe(stone.roughness);
    expect(geometry.getAttribute('position').array).toEqual(positions);
    expect(geometry.getAttribute('normal').array).toEqual(normals);
    expect(geometry.boundingBox).toEqual(bounds);
    expect(mesh.matrix).toEqual(transform);
    expect(source.objects.find((object) => object.id === wall.id)).toBe(wall);

    surfaces.apply(material, wall);
    expect(material.color).toEqual(originalColor);
    expect(material.roughness).toBe(originalRoughness);
    expect(material.metalness).toBe(originalMetalness);
    expect(material.map).toBeNull();
    expect(material.bumpMap).toBeNull();
    geometry.dispose();
    material.dispose();
    surfaces.dispose();
  });

  test('preserves source transparency and the original wall and room 011 floor display', () => {
    const surfaces = new SceneMaterials(source);
    for (const object of [wall, source.objects.find((candidate) => candidate.category === 'floors' && candidate.roomIds.includes('011'))!, source.objects.find((candidate) => candidate.category === 'glazing')!]) {
      const original = source.materials[object.materialId];
      const material = surfaces.create(object);
      const expected = new Color().setRGB(...original.baseColor.slice(0, 3) as [number, number, number]);
      if (object.category === 'walls') {
        expected.lerp(new Color('#faf9f3'), 0.35);
      }
      if (object.category === 'floors') {
        expected.set('#c1cdc2');
      }
      expect(material.color.getHexString()).toBe(expected.getHexString());
      const transparency = [material.opacity, material.transparent, material.depthWrite];
      surfaces.apply(material, object, stone);
      expect([material.opacity, material.transparent, material.depthWrite]).toEqual(transparency);
      surfaces.apply(material, object);
      expect(material.color.getHexString()).toBe(expected.getHexString());
      material.dispose();
    }
    surfaces.dispose();
  });

  test('generates deterministic, distinct local color and height maps for every textured finish', () => {
    const surfaces = new SceneMaterials(source);
    const second = new SceneMaterials(source);
    const material = surfaces.create(wall);
    const other = second.create(wall);
    const signatures = new Set<string>();
    for (const finish of ['stone', 'brick', 'wood', 'concrete'] as const) {
      surfaces.apply(material, wall, { ...stone, finish });
      second.apply(other, wall, { ...stone, finish });
      const map = material.map as DataTexture;
      const bump = material.bumpMap as DataTexture;
      expect(map.image.data).toEqual((other.map as DataTexture).image.data);
      expect(new Set(map.image.data as Uint8Array).size).toBeGreaterThan(30);
      expect(new Set(bump.image.data as Uint8Array).size).toBeGreaterThan(20);
      expect(map.colorSpace).toBe(SRGBColorSpace);
      expect(bump.colorSpace).toBe(NoColorSpace);
      expect(map.wrapS).toBe(RepeatWrapping);
      expect(map.wrapT).toBe(RepeatWrapping);
      expect(map.generateMipmaps).toBe(true);
      signatures.add(Bun.hash(map.image.data as Uint8Array).toString());
    }
    expect(signatures.size).toBe(4);
    surfaces.apply(material, wall, { ...stone, finish: 'paint' });
    expect(material.map).toBeNull();
    expect(material.bumpMap).toBeNull();
    material.dispose();
    other.dispose();
    surfaces.dispose();
    second.dispose();
  });

  test('shares textures by finish and physical scale and releases unused GPU resources', () => {
    const surfaces = new SceneMaterials(source);
    const first = surfaces.create(wall);
    const second = surfaces.create(wall);
    surfaces.apply(first, wall, stone);
    surfaces.apply(second, wall, { ...stone, color: '#abcdef', roughness: 0.5 });
    expect(first.map).toBe(second.map);
    expect(first.bumpMap).toBe(second.bumpMap);
    expect(first.map!.repeat.x).toBeCloseTo(1 / stone.textureScale);
    expect(first.map!.repeat.y).toBeCloseTo(1 / stone.textureScale);
    let disposed = 0;
    first.map!.addEventListener('dispose', () => { disposed += 1; });
    first.bumpMap!.addEventListener('dispose', () => { disposed += 1; });
    surfaces.releaseUnused({ [wall.id]: stone });
    expect(disposed).toBe(0);
    surfaces.apply(second, wall, { ...stone, textureScale: 2 });
    expect(second.map).not.toBe(first.map);
    expect(second.map!.repeat.x).toBe(0.5);
    surfaces.releaseUnused({ [wall.id]: { ...stone, textureScale: 2 } });
    expect(disposed).toBe(2);
    surfaces.dispose();
    expect(disposed).toBe(2);
    first.dispose();
    second.dispose();
  });

  test('uses metre UVs without stretching diagonal wall faces', () => {
    const diagonal = {
      ...wall,
      geometry: { ...wall.geometry, outer: [[0, 0], [2, 2], [1.9, 2.1], [-0.1, 0.1]] as const, holes: [] }
    };
    const geometry = sourceGeometry(diagonal);
    const positions = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    const a = new Vector3();
    const b = new Vector3();
    for (const group of geometry.groups) {
      for (let index = group.start; index < group.start + group.count; index += 3) {
        a.fromBufferAttribute(positions, index);
        b.fromBufferAttribute(positions, index + 1);
        const uvLength = Math.hypot(uv.getX(index) - uv.getX(index + 1), uv.getY(index) - uv.getY(index + 1));
        expect(uvLength).toBeCloseTo(a.distanceTo(b), 4);
      }
    }
    geometry.dispose();
  });
});
