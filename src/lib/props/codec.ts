import { gzipSync } from 'fflate';
import type { Vec3 } from '#lib/model-types.js';
import {
  ASSET_ID, MAX_ASSET_DATA_CHARS, MAX_ASSET_JSON_BYTES, MAX_ASSET_PARTS,
  MAX_ASSET_TRIANGLES, MAX_ASSET_VERTICES,
  type ModelAsset, type PropMaterial, type PropMesh, type PropPart
} from './types.js';

const MAX_NAME_LENGTH = 100;
const MAX_SOURCE_NAME_LENGTH = 240;
const MAX_DIMENSION = 20;
const MAX_UV = 1_000_000;
const NORMAL_TOLERANCE = 0.001;
const BOUNDS_TOLERANCE = 0.000002;
const COMPRESSED_CHUNK_BYTES = 1_024;
const BASE64_CHUNK_BYTES = 32_768;
const HEX_COLOR = /^#[a-fA-F0-9]{6}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function record(input: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error(`${label} must be an object.`);
  }
  const value = input as Record<string, unknown>;
  const actual = Object.keys(value);
  if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) {
    throw new Error(`${label} has invalid fields.`);
  }
  return value;
}

function text(input: unknown, maximum: number, label: string): string {
  if (typeof input !== 'string' || input.trim().length === 0 || input.length > maximum || /[\u0000-\u001f\u007f]/.test(input)) {
    throw new Error(`${label} must be a nonempty bounded name.`);
  }
  return input;
}

function number(input: unknown, minimum: number, maximum: number, label: string): number {
  if (typeof input !== 'number' || !Number.isFinite(input) || input < minimum || input > maximum) {
    throw new Error(`${label} must be a finite number between ${minimum} and ${maximum}.`);
  }
  return input;
}

function material(input: unknown): PropMaterial {
  const value = record(input, ['name', 'color', 'opacity', 'roughness', 'metalness'], 'Material');
  if (typeof value.color !== 'string' || !HEX_COLOR.test(value.color)) {
    throw new Error('Material color must be a six-digit hex color.');
  }
  return Object.freeze({
    name: text(value.name, MAX_NAME_LENGTH, 'Material name'),
    color: value.color.toLowerCase(),
    opacity: number(value.opacity, 0, 1, 'Opacity'),
    roughness: number(value.roughness, 0, 1, 'Roughness'),
    metalness: number(value.metalness, 0, 1, 'Metalness')
  });
}

/** Copy only supported static attributes, then derive bounds from the actual vertices. */
function validateMesh(input: unknown): { mesh: PropMesh; dimensions: Vec3; triangleCount: number } {
  const value = record(input, ['version', 'parts'], 'Mesh');
  if (value.version !== 1 || !Array.isArray(value.parts) || value.parts.length === 0 || value.parts.length > MAX_ASSET_PARTS) {
    throw new Error('Mesh version or part count is invalid.');
  }

  const minimum = [Infinity, Infinity, Infinity];
  const maximum = [-Infinity, -Infinity, -Infinity];
  const parts: PropPart[] = [];
  let vertices = 0;
  let triangleCount = 0;
  for (const inputPart of value.parts) {
    const part = record(inputPart, ['positions', 'normals', 'uvs', 'indices', 'material'], 'Mesh part');
    if (!Array.isArray(part.positions) || part.positions.length === 0 || part.positions.length % 3 !== 0) {
      throw new Error('Positions must contain complete vertices.');
    }
    const vertexCount = part.positions.length / 3;
    vertices += vertexCount;
    if (vertices > MAX_ASSET_VERTICES) {
      throw new Error('Mesh vertex limit exceeded.');
    }
    if (!Array.isArray(part.normals) || part.normals.length !== part.positions.length || !Array.isArray(part.uvs) || part.uvs.length !== vertexCount * 2) {
      throw new Error('Normals and UVs must match the vertex count.');
    }
    if (!Array.isArray(part.indices) || part.indices.length === 0 || part.indices.length % 3 !== 0) {
      throw new Error('Indices must contain complete triangles.');
    }
    triangleCount += part.indices.length / 3;
    if (triangleCount > MAX_ASSET_TRIANGLES) {
      throw new Error('Mesh triangle limit exceeded.');
    }

    const positions = Array.from(part.positions, (coordinate, index) => {
      const axis = index % 3;
      const coordinateValue = number(coordinate, -MAX_DIMENSION, MAX_DIMENSION, 'Position');
      minimum[axis] = Math.min(minimum[axis]!, coordinateValue);
      maximum[axis] = Math.max(maximum[axis]!, coordinateValue);
      return coordinateValue;
    });
    const normals = Array.from(part.normals, (coordinate) => number(coordinate, -1 - NORMAL_TOLERANCE, 1 + NORMAL_TOLERANCE, 'Normal'));
    for (let index = 0; index < normals.length; index += 3) {
      if (Math.abs(Math.hypot(normals[index]!, normals[index + 1]!, normals[index + 2]!) - 1) > NORMAL_TOLERANCE) {
        throw new Error('Normals must be unit vectors.');
      }
    }
    const uvs = Array.from(part.uvs, (coordinate) => number(coordinate, -MAX_UV, MAX_UV, 'UV'));
    const indices = Array.from(part.indices, (index) => {
      if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= vertexCount) {
        throw new Error('Triangle index is outside the vertex range.');
      }
      return index;
    });
    if (new Set(indices).size !== vertexCount) {
      throw new Error('Mesh parts must not contain unreferenced vertices.');
    }
    parts.push(Object.freeze({ positions: Object.freeze(positions), normals: Object.freeze(normals), uvs: Object.freeze(uvs), indices: Object.freeze(indices), material: material(part.material) }));
  }

  const dimensions = maximum.map((coordinate, axis) => coordinate - minimum[axis]!) as [number, number, number];
  for (const dimension of dimensions) {
    if (dimension <= 0 || dimension > MAX_DIMENSION) {
      throw new Error('Mesh dimensions must be positive and at most 20 metres.');
    }
  }
  const tolerance = Math.max(1, ...dimensions) * BOUNDS_TOLERANCE;
  if (Math.abs(minimum[0]! + maximum[0]!) > tolerance || Math.abs(minimum[2]! + maximum[2]!) > tolerance || Math.abs(minimum[1]!) > tolerance) {
    throw new Error('Mesh bounds must be centered in XZ with their base at zero.');
  }
  return { mesh: Object.freeze({ version: 1, parts: Object.freeze(parts) }), dimensions: Object.freeze(dimensions), triangleCount };
}

function validateAsset(input: unknown): ModelAsset {
  const value = record(input, ['id', 'name', 'sourceName', 'dimensions', 'triangleCount', 'partCount'], 'Asset');
  if (typeof value.id !== 'string' || !ASSET_ID.test(value.id)) {
    throw new Error('Asset ID must contain its SHA-256 hash.');
  }
  if (!Array.isArray(value.dimensions) || value.dimensions.length !== 3) {
    throw new Error('Asset dimensions must contain three values.');
  }
  const dimensions = Array.from(value.dimensions, (dimension) => {
    const result = number(dimension, 0, MAX_DIMENSION, 'Asset dimension');
    if (result === 0) {
      throw new Error('Asset dimensions must be positive.');
    }
    return result;
  }) as [number, number, number];
  for (const [key, limit] of [['triangleCount', MAX_ASSET_TRIANGLES], ['partCount', MAX_ASSET_PARTS]] as const) {
    if (!Number.isSafeInteger(value[key]) || (value[key] as number) < 1 || (value[key] as number) > limit) {
      throw new Error(`Asset ${key} is invalid.`);
    }
  }
  return Object.freeze({
    id: value.id, name: text(value.name, MAX_NAME_LENGTH, 'Asset name'),
    sourceName: text(value.sourceName, MAX_SOURCE_NAME_LENGTH, 'Source name'),
    dimensions: Object.freeze(dimensions), triangleCount: value.triangleCount as number, partCount: value.partCount as number
  });
}

function meshBytes(mesh: PropMesh): Uint8Array<ArrayBuffer> {
  const bytes = new TextEncoder().encode(JSON.stringify(mesh));
  if (bytes.byteLength > MAX_ASSET_JSON_BYTES) {
    throw new Error('Mesh JSON size limit exceeded.');
  }
  return bytes;
}

async function assetId(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return `asset-${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Stream bounded input and output; never trust a gzip trailer's advertised size. */
async function decompress(data: string): Promise<unknown> {
  if (typeof data !== 'string' || data.length === 0 || data.length > MAX_ASSET_DATA_CHARS || !BASE64.test(data)) {
    throw new Error('Compressed asset is invalid or exceeds its size limit.');
  }
  const compressed = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  let offset = 0;
  const input = new ReadableStream<BufferSource>({
    pull(controller) {
      if (offset === compressed.byteLength) {
        controller.close();
        return;
      }
      controller.enqueue(compressed.subarray(offset, offset + COMPRESSED_CHUNK_BYTES));
      offset = Math.min(offset + COMPRESSED_CHUNK_BYTES, compressed.byteLength);
    }
  });
  const reader = input.pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let total = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      total += chunk.value.byteLength;
      if (total > MAX_ASSET_JSON_BYTES) {
        throw new RangeError('Decompressed asset size limit exceeded.');
      }
      chunks.push(decoder.decode(chunk.value, { stream: true }));
    }
    chunks.push(decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof RangeError) {
      throw error;
    }
    throw new Error('Invalid gzip-compressed asset.');
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(chunks.join(''));
  } catch {
    throw new Error('Asset must contain valid JSON.');
  }
}

export async function encodeAsset(name: string, sourceName: string, input: PropMesh): Promise<{ asset: ModelAsset; data: string }> {
  const validated = validateMesh(input);
  const bytes = meshBytes(validated.mesh);
  const asset = validateAsset({
    id: await assetId(bytes), name, sourceName, dimensions: validated.dimensions,
    triangleCount: validated.triangleCount, partCount: validated.mesh.parts.length
  });
  const compressed = gzipSync(bytes, { mtime: 0 });
  let binary = '';
  for (let offset = 0; offset < compressed.byteLength; offset += BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...compressed.subarray(offset, offset + BASE64_CHUNK_BYTES));
  }
  const data = btoa(binary);
  if (data.length > MAX_ASSET_DATA_CHARS) {
    throw new Error('Compressed asset size limit exceeded.');
  }
  return { asset, data };
}

export async function decodeAsset(input: ModelAsset, data: string): Promise<PropMesh> {
  const asset = validateAsset(input);
  const validated = validateMesh(await decompress(data));
  const tolerance = Math.max(1, ...validated.dimensions) * BOUNDS_TOLERANCE;
  if (asset.dimensions.some((dimension, axis) => Math.abs(dimension - validated.dimensions[axis]!) > tolerance)) {
    throw new Error('Asset dimensions do not match its mesh.');
  }
  if (asset.triangleCount !== validated.triangleCount || asset.partCount !== validated.mesh.parts.length) {
    throw new Error('Asset counts do not match its mesh.');
  }
  if (asset.id !== await assetId(meshBytes(validated.mesh))) {
    throw new Error('Asset hash does not match its mesh.');
  }
  return validated.mesh;
}
