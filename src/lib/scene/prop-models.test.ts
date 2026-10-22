import { describe, expect, test } from 'bun:test';
import { Box3, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import type { Scene } from '../model-types.js';
import type { DesignObject } from '../project.js';
import type { ModelAsset, PropMesh } from '../props/types.js';
import type { SurfaceMaterial } from '../materials.js';
import { SceneMaterials } from './materials.js';
import { PropModels } from './prop-models.js';

const material = { name: 'Wood', color: '#805522', opacity: 1, roughness: 0.7, metalness: 0 };
const part = {
  positions: [-1, 0, -0.5, 1, 0, -0.5, 0, 2, 0.5],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
  uvs: [0, 0, 1, 0, 0.5, 1],
  indices: [0, 1, 2],
  material
};
const mesh: PropMesh = { version: 1, parts: [part, { ...part, material: { ...material, name: 'Glass', opacity: 0.25 } }, { ...part, material: { ...material, name: 'Metal', metalness: 0.7 } }] };
const asset: ModelAsset = { id: `asset-${'a'.repeat(64)}`, name: 'Chair', sourceName: 'chair.glb', dimensions: [2, 2, 1], triangleCount: 3, partCount: 3 };
const object = { id: 'design-chair', name: 'Chair', kind: 'imported', assetId: asset.id, roomCode: '011', position: [1, 0, 2], rotationY: 0, dimensions: [2, 2, 1], color: '#ffffff', origin: 'user' } as unknown as DesignObject;
const paint: SurfaceMaterial = { finish: 'paint', color: '#ff0000', roughness: 0.5, textureScale: 1, bumpStrength: 1 };

describe('imported prop renderer', () => {
  test('shares geometry, separates materials and updates transforms without rebuilding', () => {
    const surfaces = new SceneMaterials({ materials: {} } as Scene);
    const models = new PropModels(surfaces);
    const first = models.create(object, asset, mesh);
    const second = models.create({ ...object, id: 'design-copy' }, asset, mesh);
    const a = first.children[0] as Mesh;
    const b = second.children[0] as Mesh;
    expect(a.geometry).toBe(b.geometry);
    expect(a.material).not.toBe(b.material);
    expect(first.userData.objectId).toBe(object.id);
    expect(a.userData.objectId).toBe(object.id);
    expect((a.material as MeshStandardMaterial).color.getHexString()).toBe('805522');
    models.update(first, { ...object, position: [3, 1, 4], dimensions: [4, 3, 2] }, paint);
    expect(a.geometry).toBe(b.geometry);
    expect((a.material as MeshStandardMaterial).color.getHexString()).toBe('ff0000');
    expect((b.material as MeshStandardMaterial).color.getHexString()).toBe('805522');
    expect(first.position.toArray()).toEqual([3, 1, 4]);
    expect(new Box3().setFromObject(first).getSize(new Vector3()).toArray()).toEqual([4, 3, 2]);
    models.dispose();
    surfaces.dispose();
  });

  test('preserves transparency and metal parts, then restores the original palette', () => {
    const surfaces = new SceneMaterials({ materials: {} } as Scene);
    const models = new PropModels(surfaces);
    const group = models.create(object, asset, mesh);
    const [body, glass, metal] = group.children.map((child) => (child as Mesh).material as MeshStandardMaterial);
    models.update(group, object, paint);
    expect(body!.color.getHexString()).toBe('ff0000');
    expect(glass!.opacity).toBe(0.25);
    expect(glass!.transparent).toBe(true);
    expect(glass!.depthWrite).toBe(false);
    expect(glass!.color.getHexString()).toBe('805522');
    expect(metal!.metalness).toBe(0.7);
    expect(metal!.color.getHexString()).toBe('805522');
    models.update(group, object, { ...paint, finish: 'wood' });
    const texture = body!.map!;
    let textureDisposed = 0;
    texture.addEventListener('dispose', () => { textureDisposed += 1; });
    models.update(group, object, null);
    expect(body!.color.getHexString()).toBe('805522');
    expect(body!.roughness).toBe(0.7);
    expect(body!.map).toBeNull();
    models.disposeInstance(group);
    expect(textureDisposed).toBe(0);
    surfaces.dispose();
    expect(textureDisposed).toBe(1);
  });

  test('disposes each instance material and shared geometry exactly once', () => {
    const surfaces = new SceneMaterials({ materials: {} } as Scene);
    const models = new PropModels(surfaces);
    const first = models.create(object, asset, mesh);
    const second = models.create(object, asset, mesh);
    let geometriesDisposed = 0;
    let materialsDisposed = 0;
    for (const child of first.children) {
      (child as Mesh).geometry.addEventListener('dispose', () => { geometriesDisposed += 1; });
      ((child as Mesh).material as MeshStandardMaterial).addEventListener('dispose', () => { materialsDisposed += 1; });
    }
    models.disposeInstance(first);
    models.disposeInstance(first);
    expect(materialsDisposed).toBe(3);
    expect(geometriesDisposed).toBe(0);
    models.dispose();
    models.dispose();
    models.disposeInstance(second);
    expect(geometriesDisposed).toBe(3);
    surfaces.dispose();
  });
});
