import { expect, test } from 'bun:test';
import { BoxGeometry } from 'three';
import sourceData from '../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from './model-types.js';
import { applyOperations, createProject, PROJECT_STORAGE_KEY } from './project.js';
import { encodeAsset } from './props/codec.js';
import type { PropMesh } from './props/types.js';
import { loadProjectFile, parseProjectFile, saveProjectFile, serializeProjectFile } from './project-file.js';

const source = sourceData as unknown as Scene;

async function importedProject() {
  const geometry = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const mesh: PropMesh = { version: 1, parts: [{
    positions: Array.from(geometry.getAttribute('position').array),
    normals: Array.from(geometry.getAttribute('normal').array),
    uvs: Array.from(geometry.getAttribute('uv').array),
    indices: Array.from(geometry.index!.array),
    material: { name: 'Wood', color: '#90613c', opacity: 1, roughness: 0.7, metalness: 0 }
  }] };
  geometry.dispose();
  const { asset, data } = await encodeAsset('Table', 'Furniture.obj', mesh);
  const project = applyOperations(source, createProject(source), { expectedRevision: 0, operations: [
    { type: 'registerAsset', asset },
    { type: 'addObject', object: {
      id: 'design-imported', kind: 'imported', assetId: asset.id, name: asset.name,
      roomCode: '011', position: [-14.5, 0, -2], dimensions: asset.dimensions,
      rotationY: 0, color: '#ffffff', origin: 'user'
    } }
  ] });
  return { project, asset, data, mesh };
}

test('portable project carries each verified mesh once and keeps AI metadata separate', async () => {
  const { project, asset, data, mesh } = await importedProject();
  const text = serializeProjectFile(project, { [asset.id]: data });
  const loaded = await parseProjectFile(source, JSON.parse(text));
  expect(loaded.project).toEqual(project);
  expect(loaded.meshes[asset.id]).toEqual(mesh);
  expect(loaded.assetData).toEqual({ [asset.id]: data });
  expect(JSON.stringify(project)).not.toContain(data);
  expect(text.split(data)).toHaveLength(2);
});

test('missing, extra and tampered mesh data cannot produce a partial project', async () => {
  const { project, asset, data } = await importedProject();
  await expect(parseProjectFile(source, project)).rejects.toThrow();
  await expect(parseProjectFile(source, { ...project, assetData: {} })).rejects.toThrow();
  await expect(parseProjectFile(source, { ...project, assetData: { [asset.id]: data, unexpected: data } })).rejects.toThrow();
  await expect(parseProjectFile(source, { ...project, assetData: { [asset.id]: `${data.slice(0, 30)}AAAA` } })).rejects.toThrow();
  expect(() => serializeProjectFile(project, {})).toThrow();
});

test('one local write is portable; corrupt storage is retained and quota failures are explicit', async () => {
  const { project, asset, data } = await importedProject();
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); }
  };
  expect(saveProjectFile(storage, project, { [asset.id]: data })).toEqual({ ok: true });
  const loaded = await loadProjectFile(source, storage);
  expect(loaded.project).toEqual(project);
  expect(loaded.restored).toBe(true);
  expect(loaded.assetData[asset.id]).toBe(data);
  values.set(PROJECT_STORAGE_KEY, '{');
  const corrupt = await loadProjectFile(source, storage);
  expect(corrupt.restored).toBe(false);
  expect(corrupt.error).toBeString();
  expect(values.get(PROJECT_STORAGE_KEY)).toBe('{');
  expect(saveProjectFile({ setItem: () => { throw new Error('QuotaExceeded'); } }, project, { [asset.id]: data }).ok).toBe(false);
});

test('plain older project files retain their furniture without asset data', async () => {
  const current = createProject(source);
  const { assets: _assets, ...metadata } = current;
  const loaded = await parseProjectFile(source, { ...metadata, version: 3 });
  expect(loaded.project.objects).toEqual(current.objects);
  expect(loaded.project.assets).toEqual([]);
  expect(loaded.assetData).toEqual({});
  expect(loaded.meshes).toEqual({});
});

test('legacy files cannot silently discard an unexpected asset payload', async () => {
  const { assets: _assets, ...metadata } = createProject(source);
  await expect(parseProjectFile(source, { ...metadata, version: 3, assetData: {} })).rejects.toThrow();
});
