import { BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import type { SurfaceMaterial } from '#lib/materials.js';
import type { DesignObject } from '#lib/project.js';
import type { ModelAsset, PropMaterial, PropMesh } from '#lib/props/types.js';
import type { SceneMaterials } from './materials.js';

interface CachedAsset {
  asset: ModelAsset;
  geometries: readonly BufferGeometry[];
  materials: readonly PropMaterial[];
  instances: number;
}

interface PropInstance {
  asset: CachedAsset;
  meshes: readonly Mesh<BufferGeometry, MeshStandardMaterial>[];
  override: SurfaceMaterial | null;
}

/** Each viewport owns shared asset geometry; instances own only their materials. */
export class PropModels {
  private readonly assets = new Map<string, CachedAsset>();
  private readonly instances = new Map<Group, PropInstance>();

  constructor(private readonly surfaces: SceneMaterials) {}

  create(object: DesignObject, asset: ModelAsset, mesh: PropMesh): Group {
    let cached = this.assets.get(asset.id);
    if (!cached) {
      const geometries = mesh.parts.map((part) => {
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new Float32BufferAttribute(part.positions, 3));
        geometry.setAttribute('normal', new Float32BufferAttribute(part.normals, 3));
        geometry.setAttribute('uv', new Float32BufferAttribute(part.uvs, 2));
        geometry.setIndex(Array.from(part.indices));
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        return geometry;
      });
      cached = { asset, geometries, materials: mesh.parts.map((part) => part.material), instances: 0 };
      this.assets.set(asset.id, cached);
    }

    const group = new Group();
    group.userData.objectId = object.id;
    const meshes = cached.geometries.map((geometry, index) => {
      const original = cached.materials[index]!;
      const material = new MeshStandardMaterial({
        name: original.name, color: original.color, opacity: original.opacity,
        transparent: original.opacity < 1, depthWrite: original.opacity === 1,
        roughness: original.roughness, metalness: original.metalness, side: DoubleSide
      });
      const part = new Mesh(geometry, material);
      part.userData.objectId = object.id;
      part.castShadow = !material.transparent;
      part.receiveShadow = true;
      group.add(part);
      return part;
    });
    cached.instances += 1;
    this.instances.set(group, { asset: cached, meshes, override: null });
    this.update(group, object, null);
    return group;
  }

  update(group: Group, object: DesignObject, override: SurfaceMaterial | null): void {
    const instance = this.instances.get(group);
    if (!instance) {
      return;
    }
    group.position.set(...object.position);
    group.rotation.y = object.rotationY;
    group.scale.set(...object.dimensions.map((dimension, axis) => dimension / instance.asset.asset.dimensions[axis]!) as [number, number, number]);

    if (instance.override === override) {
      return;
    }
    instance.override = override;
    for (let index = 0; index < instance.meshes.length; index += 1) {
      const original = instance.asset.materials[index]!;
      if (original.opacity < 1 || original.metalness > 0) {
        continue;
      }
      const material = instance.meshes[index]!.material;
      if (override) {
        this.surfaces.applyDesign(material, object, override);
        continue;
      }

      const hadTexture = material.map !== null;
      material.color.set(original.color);
      material.roughness = original.roughness;
      material.metalness = original.metalness;
      material.map = null;
      material.bumpMap = null;
      material.roughnessMap = null;
      material.bumpScale = 0;
      if (hadTexture) {
        material.needsUpdate = true;
      }
    }
  }

  disposeInstance(group: Group): void {
    const instance = this.instances.get(group);
    if (!instance) {
      return;
    }
    for (const mesh of instance.meshes) {
      mesh.material.dispose();
    }
    group.clear();
    this.instances.delete(group);
    instance.asset.instances -= 1;
    if (instance.asset.instances === 0) {
      for (const geometry of instance.asset.geometries) {
        geometry.dispose();
      }
      this.assets.delete(instance.asset.asset.id);
    }
  }

  dispose(): void {
    for (const group of this.instances.keys()) {
      this.disposeInstance(group);
    }
  }
}
