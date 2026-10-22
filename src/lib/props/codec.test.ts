import { describe, expect, test } from 'bun:test';
import { gzipSync } from 'fflate';
import { decodeAsset, encodeAsset } from './codec.js';
import { MAX_ASSET_DATA_CHARS, MAX_ASSET_JSON_BYTES, MAX_ASSET_PARTS, MAX_ASSET_TRIANGLES, MAX_ASSET_VERTICES, type PropMesh } from './types.js';

const mesh: PropMesh = {
  version: 1,
  parts: [{
    positions: [-1, 0, -0.5, 1, 0, -0.5, 0, 2, 0.5],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    uvs: [0, 0, 1, 0, 0.5, 1],
    indices: [0, 1, 2],
    material: { name: 'Body', color: '#805522', opacity: 1, roughness: 0.7, metalness: 0 }
  }]
};

function compressed(value: unknown): string {
  const bytes = gzipSync(new TextEncoder().encode(JSON.stringify(value)), { mtime: 0 });
  return btoa(String.fromCharCode(...bytes));
}

describe('embedded prop asset codec', () => {
  test('round trips a deterministic content-addressed immutable mesh', async () => {
    const first = await encodeAsset('Chair', 'chair.glb', mesh);
    const second = await encodeAsset('Copy', 'chair-copy.glb', mesh);
    expect(first.asset.id).toMatch(/^asset-[a-f0-9]{64}$/);
    expect(first.asset.id).toBe(second.asset.id);
    expect(first.data).toBe(second.data);
    expect(first.asset.dimensions).toEqual([2, 2, 1]);
    expect(first.asset.triangleCount).toBe(1);
    expect(first.asset.partCount).toBe(1);
    const decoded = await decodeAsset(first.asset, first.data);
    expect(decoded).toEqual(mesh);
    expect(Object.isFrozen(decoded.parts[0]!.positions)).toBe(true);
    expect(Object.isFrozen(decoded.parts[0]!.material)).toBe(true);
    expect(mesh.parts[0]!.positions).toEqual([-1, 0, -0.5, 1, 0, -0.5, 0, 2, 0.5]);
  });

  test('rejects unknown fields, invalid geometry, normals and material values', async () => {
    const invalid = [
      { ...mesh, uri: 'https://example.com/model.glb' },
      { ...mesh, version: 2 },
      { ...mesh, parts: [] },
      { ...mesh, parts: Array(MAX_ASSET_PARTS + 1).fill(mesh.parts[0]) },
      { ...mesh, parts: [{ ...mesh.parts[0], positions: [NaN, ...mesh.parts[0]!.positions.slice(1)] }] },
      { ...mesh, parts: [{ ...mesh.parts[0], normals: [0, 0, 0, 0, 0, 1, 0, 0, 1] }] },
      { ...mesh, parts: [{ ...mesh.parts[0], normals: [] }] },
      { ...mesh, parts: [{ ...mesh.parts[0], normals: Array(9) }] },
      { ...mesh, parts: [{ ...mesh.parts[0], uvs: [0, 0] }] },
      { ...mesh, parts: [{ ...mesh.parts[0], uvs: [Infinity, 0, 1, 0, 0.5, 1] }] },
      { ...mesh, parts: [{ ...mesh.parts[0], indices: Array(3) }] },
      { ...mesh, parts: [{ ...mesh.parts[0], indices: [0, 1, 3] }] },
      { ...mesh, parts: [{ ...mesh.parts[0], indices: [0, 1, 1.5] }] },
      { ...mesh, parts: [{ ...mesh.parts[0], material: { ...mesh.parts[0]!.material, roughness: Infinity } }] },
      { ...mesh, parts: [{ ...mesh.parts[0], material: { ...mesh.parts[0]!.material, opacity: 1.01 } }] },
      { ...mesh, parts: [{ ...mesh.parts[0], material: { ...mesh.parts[0]!.material, map: 'file:///secret' } }] }
    ];
    for (const value of invalid) {
      await expect(encodeAsset('Chair', 'chair.glb', value as PropMesh)).rejects.toThrow();
    }
  });

  test('enforces vertex and triangle budgets before copying attributes', async () => {
    const tooManyVertices = { ...mesh, parts: [{ ...mesh.parts[0]!, positions: Array((MAX_ASSET_VERTICES + 1) * 3) }] };
    await expect(encodeAsset('Chair', 'chair.glb', tooManyVertices)).rejects.toThrow(/vertex limit/i);
    const tooManyTriangles = { ...mesh, parts: [{ ...mesh.parts[0]!, indices: Array((MAX_ASSET_TRIANGLES + 1) * 3) }] };
    await expect(encodeAsset('Chair', 'chair.glb', tooManyTriangles)).rejects.toThrow(/triangle limit/i);
  });

  test('rejects unreferenced vertices in each mesh part', async () => {
    const part = mesh.parts[0]!;
    const unusedVertex = {
      ...part,
      positions: [...part.positions, 0, 1, 0],
      normals: [...part.normals, 0, 0, 1],
      uvs: [...part.uvs, 0.5, 0.5]
    };
    const unreferenced: PropMesh = { ...mesh, parts: [part, unusedVertex] };
    await expect(encodeAsset('Chair', 'chair.obj', unreferenced)).rejects.toThrow(/unreferenced|unused/i);

    const encoded = await encodeAsset('Chair', 'chair.obj', mesh);
    await expect(decodeAsset(encoded.asset, compressed({ ...mesh, parts: [unusedVertex] }))).rejects.toThrow(/unreferenced|unused/i);
  });

  test('rejects shifted and degenerate bounds but tolerates Float32 centering errors', async () => {
    const shifted = { ...mesh, parts: [{ ...mesh.parts[0]!, positions: mesh.parts[0]!.positions.map((value, index) => value + (index % 3 === 0 ? 0.1 : 0)) }] };
    await expect(encodeAsset('Chair', 'chair.glb', shifted)).rejects.toThrow(/cent|bound/i);
    const almostCentered = { ...mesh, parts: [{ ...mesh.parts[0]!, positions: mesh.parts[0]!.positions.map((value, index) => value + (index % 3 === 0 ? 1e-8 : 0)) }] };
    await expect(encodeAsset('Chair', 'chair.glb', almostCentered)).resolves.toBeDefined();
    const flat = { ...mesh, parts: [{ ...mesh.parts[0]!, positions: mesh.parts[0]!.positions.map((value, index) => index % 3 === 2 ? 0 : value) }] };
    await expect(encodeAsset('Chair', 'chair.glb', flat)).rejects.toThrow(/dimension|bound/i);
  });

  test('rejects changed hashes, metadata, malformed gzip and trailing corruption', async () => {
    const encoded = await encodeAsset('Chair', 'chair.glb', mesh);
    await expect(decodeAsset({ ...encoded.asset, id: `asset-${'0'.repeat(64)}` }, encoded.data)).rejects.toThrow(/hash|match/i);
    await expect(decodeAsset({ ...encoded.asset, dimensions: [2, 3, 1] }, encoded.data)).rejects.toThrow(/dimension|match/i);
    await expect(decodeAsset({ ...encoded.asset, triangleCount: 2 }, encoded.data)).rejects.toThrow(/count|match/i);
    await expect(decodeAsset({ ...encoded.asset, script: 'alert(1)' } as typeof encoded.asset, encoded.data)).rejects.toThrow();
    await expect(decodeAsset(encoded.asset, 'bad gzip')).rejects.toThrow();
    await expect(decodeAsset(encoded.asset, btoa('not gzip'))).rejects.toThrow(/gzip|compress/i);
    const bytes = Uint8Array.from(atob(encoded.data), (character) => character.charCodeAt(0));
    bytes[bytes.length - 8] ^= 1;
    await expect(decodeAsset(encoded.asset, btoa(String.fromCharCode(...bytes)))).rejects.toThrow(/gzip|compress/i);
    await expect(decodeAsset(encoded.asset, compressed({ ...mesh, script: 'bad' }))).rejects.toThrow();
  });

  test('bounds compressed input and decompressed output, including forged gzip size', async () => {
    const encoded = await encodeAsset('Chair', 'chair.glb', mesh);
    await expect(decodeAsset(encoded.asset, 'A'.repeat(MAX_ASSET_DATA_CHARS + 1))).rejects.toThrow(/limit|large/i);
    const bomb = gzipSync(new Uint8Array(MAX_ASSET_JSON_BYTES + 1), { mtime: 0 });
    await expect(decodeAsset(encoded.asset, btoa(String.fromCharCode(...bomb)))).rejects.toThrow(/limit|large/i);
    bomb.fill(0, bomb.length - 4);
    await expect(decodeAsset(encoded.asset, btoa(String.fromCharCode(...bomb)))).rejects.toThrow(/limit|large|gzip/i);
  });
});
