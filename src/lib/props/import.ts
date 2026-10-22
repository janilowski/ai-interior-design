import { unzipSync, type UnzipFileInfo } from 'fflate';
import {
	Box3,
	BufferGeometry,
	Float32BufferAttribute,
	Mesh,
	MeshPhongMaterial,
	Vector3
} from 'three';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { encodeAsset } from './codec';
import { MAX_ASSETS, MAX_PROP_TRIANGLES, type PropImport, type PropMesh, type PropPart } from './types';

export interface PropFile {
	readonly name: string;
	readonly data: Uint8Array;
}

export interface PropImportOptions {
	readonly upAxis: 'z' | 'y';
	readonly unitScale: number;
}

const MAX_INPUT_BYTES = 160 * 1024 * 1024;
const MAX_OBJ_BYTES = 64 * 1024 * 1024;
const MAX_MTL_BYTES = 2 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 1024;
const MAX_INPUT_FILES = 16;
const MAX_PATH_LENGTH = 512;
const MAX_SOURCE_VERTICES = 500_000;
const MAX_SOURCE_GROUPS = 4096;
const MAX_FACE_VERTICES = 64;
const MAX_COORDINATE = 1_000_000;
const MIN_UNIT_SCALE = 0.000001;
const MAX_UNIT_SCALE = 1000;
const ATTRIBUTE_PRECISION = 1_000_000;
const VERTEX_TOLERANCE = 0.000001;
const INSTANCE_TOLERANCE = 0.00001;
const NORMAL_TOLERANCE = 0.000001;
const DEFAULT_ROUGHNESS = 0.7;
const DEFAULT_METALNESS = 0;
const MAX_MATERIALS = 256;
const UNDEFINED_REVIT_MATERIAL = 'MATERIAL_NOT_DEFINED';
const QUARTER_TURNS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

// Autodesk ATF exports these families as consecutive component groups. The
// suffix counts components, not objects: Chair-Task:13 starts the next chair.
// Other Revit family layouts need an explicit grouping contract before import.
const REVIT_FAMILIES: Readonly<Record<string, { readonly parts: number; readonly name: string }>> = {
	'Chair-Task': { parts: 13, name: 'Chair-Task' },
	'Chair-Task Arms': { parts: 16, name: 'Chair-Task Arms' },
	'Chair-Kinder': { parts: 6, name: 'Chair-Kinder' },
	'48" x 144"': { parts: 3, name: 'Table-Conference2 48" x 144"' },
	'40" x 90"': { parts: 3, name: 'Table-Conference2 40" x 90"' },
	'48" x 22" x 84"': { parts: 4, name: 'Cabinet-Storage 48" x 22" x 84"' },
	'1220 x 560 x 2100mm': { parts: 4, name: 'Cabinet-Storage 1220 x 560 x 2100mm' }
};

interface Furniture {
	readonly name: string;
	readonly meshes: readonly Mesh<BufferGeometry, MeshPhongMaterial | MeshPhongMaterial[]>[];
	quantity: number;
}

function validatePath(name: string): void {
	if (
		!name || name.length > MAX_PATH_LENGTH || name.startsWith('/') ||
		/[\\:\u0000-\u001f\u007f]/.test(name) ||
		name.replace(/\/$/, '').split('/').some((part) => !part || part === '.' || part === '..')
	) {
		throw new Error('Unsafe or unsupported file path.');
	}
}

function decodeText(file: PropFile): string {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(file.data);
	} catch {
		throw new Error(`${file.name}: expected UTF-8 OBJ or MTL text.`);
	}
}

function materialReference(text: string): string | undefined {
	const references = [...text.matchAll(/^\s*mtllib\s+(.+?)\s*$/gm)].map((match) => match[1]!.trim());
	if (references.length > 1) {
		throw new Error('Only one MTL library per OBJ is supported.');
	}
	const reference = references[0];
	if (reference) {
		validatePath(reference);
		if (!reference.toLowerCase().endsWith('.mtl')) {
			throw new Error('The OBJ material library must be an MTL file.');
		}
	}
	return reference;
}

function selectArchive(file: PropFile): { obj: PropFile; mtl?: PropFile } {
	const entries: UnzipFileInfo[] = [];
	const names = new Set<string>();
	let declaredBytes = 0;
	// A metadata-only pass prevents native RVT files and alternate exports from
	// being inflated. Only the chosen OBJ and its declared MTL are ever expanded.
	unzipSync(file.data, {
		filter(entry) {
			validatePath(entry.name);
			const key = entry.name.toLowerCase();
			declaredBytes += entry.originalSize;
			if (
				entries.length >= MAX_ARCHIVE_ENTRIES || names.has(key) ||
				!Number.isSafeInteger(entry.originalSize) || entry.originalSize < 0 ||
				!Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > file.data.byteLength ||
				declaredBytes > MAX_ARCHIVE_BYTES
			) {
				throw new Error('ZIP metadata exceeds the import limits or contains duplicate paths.');
			}
			names.add(key);
			entries.push(entry);
			return false;
		}
	});
	const chosen = entries.filter((entry) => entry.name.toLowerCase().endsWith('.obj'))
		.sort((a, b) => b.originalSize - a.originalSize)[0];
	if (!chosen) {
		throw new Error('The ZIP contains no OBJ export. Export the Revit view as OBJ with MTL first.');
	}
	if (chosen.originalSize > MAX_OBJ_BYTES) {
		throw new Error('The selected OBJ exceeds 64 MiB.');
	}
	const objData = unzipSync(file.data, { filter: (entry) => entry.name === chosen.name })[chosen.name];
	if (!objData || objData.byteLength !== chosen.originalSize) {
		throw new Error('The OBJ does not match its ZIP size metadata.');
	}
	const obj = { name: chosen.name, data: objData };
	const reference = materialReference(decodeText(obj));
	if (!reference) {
		return { obj };
	}
	const directory = chosen.name.slice(0, chosen.name.lastIndexOf('/') + 1);
	const mtlEntry = entries.find((entry) => entry.name.toLowerCase() === `${directory}${reference}`.toLowerCase());
	if (!mtlEntry || mtlEntry.originalSize > MAX_MTL_BYTES) {
		throw new Error('The OBJ needs its matching MTL file, limited to 2 MiB.');
	}
	const mtlData = unzipSync(file.data, { filter: (entry) => entry.name === mtlEntry.name })[mtlEntry.name];
	if (!mtlData || mtlData.byteLength !== mtlEntry.originalSize) {
		throw new Error('The MTL does not match its ZIP size metadata.');
	}
	return { obj, mtl: { name: mtlEntry.name, data: mtlData } };
}

function validateObj(text: string): void {
	const attributes = { v: 0, vn: 0, vt: 0 };
	let triangles = 0;
	let groups = 0;
	for (const match of text.matchAll(/^\s*(\S+)\s+([^\r\n]*)/gm)) {
		const command = match[1]!;
		const value = match[2]!.trim();
		if (command === 'v' || command === 'vn' || command === 'vt') {
			const numbers = value.split(/\s+/).map(Number);
			const required = command === 'vt' ? 2 : 3;
			const maximum = command === 'v' ? 4 : 3;
			if (numbers.length < required || numbers.length > maximum || numbers.some((n) => !Number.isFinite(n) || Math.abs(n) > MAX_COORDINATE)) {
				throw new Error('The OBJ contains invalid or excessive vertex attributes.');
			}
			attributes[command] += 1;
			if (attributes[command] > MAX_SOURCE_VERTICES) {
				throw new Error('The OBJ geometry exceeds the import limits.');
			}
		} else if (command === 'f') {
			const count = value.split(/\s+/).length;
			if (count < 3 || count > MAX_FACE_VERTICES) {
				throw new Error('The OBJ contains an unsupported face.');
			}
			triangles += count - 2;
		} else if (command === 'g' || command === 'o') {
			groups += 1;
		} else if (command === 'usemap' || command === 'call' || command === 'csh') {
			throw new Error('External OBJ resources and commands are unsupported.');
		}
		if (triangles > MAX_PROP_TRIANGLES || groups > MAX_SOURCE_GROUPS) {
			throw new Error('The OBJ geometry exceeds the import limits.');
		}
	}
	if (!attributes.v || !triangles) {
		throw new Error('The OBJ contains no triangle geometry.');
	}
}

function parseMaterials(text: string, objText: string): MTLLoader.MaterialCreator {
	if (/^\s*(?:map_\S+|bump|disp|norm|refl)\s+/im.test(text)) {
		throw new Error('Texture files and external material resources are unsupported. Use flat-colour MTL materials.');
	}
	const names = new Set<string>();
	for (const match of text.matchAll(/^\s*newmtl\s+(.+?)\s*$/gm)) {
		const name = match[1]!.trim();
		if (names.has(name) || Object.hasOwn(Object.prototype, name) || names.size >= MAX_MATERIALS) {
			throw new Error('The MTL contains duplicate, reserved or excessive material names.');
		}
		names.add(name);
	}
	for (const match of objText.matchAll(/^\s*usemtl\s+(.+?)\s*$/gm)) {
		// ATF emits this explicit placeholder for an unassigned building face.
		if (!names.has(match[1]!.trim()) && match[1]!.trim() !== UNDEFINED_REVIT_MATERIAL) {
			throw new Error(`The MTL is missing material ${match[1]!.trim()}.`);
		}
	}
	for (const match of text.matchAll(/^\s*(Kd|Ka|Ks|Ke|d|Tr)\s+([^\r\n]+)/gim)) {
		const values = match[2]!.trim().split(/\s+/).map(Number);
		const expected = match[1]!.toLowerCase().startsWith('k') ? 3 : 1;
		if (values.length !== expected || values.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
			throw new Error('The MTL contains invalid colour or opacity values.');
		}
	}
	return new MTLLoader().parse(text, '');
}

function matchesInstanceGeometry(
	source: Furniture['meshes'], instance: Furniture['meshes'],
	before: Box3, after: Box3, options: PropImportOptions
): boolean {
	const sourceCenter = before.getCenter(new Vector3()).toArray();
	const targetCenter = after.getCenter(new Vector3()).toArray();
	const horizontal = options.upAxis === 'z' ? [0, 1] : [0, 2];
	const vertical = options.upAxis === 'z' ? 2 : 1;
	const firstAxis = horizontal[0]!;
	const secondAxis = horizontal[1]!;
	const tolerance = INSTANCE_TOLERANCE / options.unitScale;
	// These exports retain face ordering across instances. Compare every vertex
	// under the four authored orientations before reusing the first geometry.
	return QUARTER_TURNS.some(([cos, sin]) => source.every((mesh, partIndex) => {
		const a = mesh.geometry.getAttribute('position').array;
		const b = instance[partIndex]!.geometry.getAttribute('position').array;
		const sourceNormals = mesh.geometry.getAttribute('normal');
		const targetNormals = instance[partIndex]!.geometry.getAttribute('normal');
		for (let index = 0; index < a.length; index += 3) {
			const x = b[index + firstAxis]! - targetCenter[firstAxis]!;
			const y = b[index + secondAxis]! - targetCenter[secondAxis]!;
			if (
				Math.abs(a[index + firstAxis]! - sourceCenter[firstAxis]! - (cos * x - sin * y)) > tolerance ||
				Math.abs(a[index + secondAxis]! - sourceCenter[secondAxis]! - (sin * x + cos * y)) > tolerance ||
				Math.abs(a[index + vertical]! - sourceCenter[vertical]! - (b[index + vertical]! - targetCenter[vertical]!)) > tolerance
			) {
				return false;
			}
			if (sourceNormals && targetNormals) {
				const nx = targetNormals.array[index + firstAxis]!;
				const ny = targetNormals.array[index + secondAxis]!;
				if (
					Math.abs(sourceNormals.array[index + firstAxis]! - (cos * nx - sin * ny)) > INSTANCE_TOLERANCE ||
					Math.abs(sourceNormals.array[index + secondAxis]! - (sin * nx + cos * ny)) > INSTANCE_TOLERANCE ||
					Math.abs(sourceNormals.array[index + vertical]! - targetNormals.array[index + vertical]!) > INSTANCE_TOLERANCE
				) {
					return false;
				}
			}
		}
		return true;
	}));
}

function groupFurniture(meshes: Furniture['meshes'], objText: string, filename: string, options: PropImportOptions): {
	furniture: Furniture[];
	ignoredGroups: number;
} {
	const recognized = meshes.some((mesh) => Object.hasOwn(REVIT_FAMILIES, mesh.name.replace(/:\d+$/, '')));
	if (!recognized) {
		if (meshes.length !== 1) {
			throw new Error('Ambiguous OBJ groups. Export one complete prop, or a supported Autodesk furniture family.');
		}
		return { furniture: [{ name: meshes[0]!.name || filename.replace(/\.obj$/i, ''), meshes, quantity: 1 }], ignoredGroups: 0 };
	}
	if (!objText.includes('generated by Autodesk ATF')) {
		if (meshes.length === 1) {
			return { furniture: [{ name: meshes[0]!.name, meshes, quantity: 1 }], ignoredGroups: 0 };
		}
		throw new Error('These furniture component names require an Autodesk ATF export.');
	}
	const furniture = new Map<string, Furniture>();
	let ignoredGroups = 0;
	for (let index = 0; index < meshes.length;) {
		const mesh = meshes[index]!;
		const family = mesh.name.replace(/:\d+$/, '');
		const definition = Object.hasOwn(REVIT_FAMILIES, family) ? REVIT_FAMILIES[family] : undefined;
		if (!definition) {
			if (/chair|table|cabinet/i.test(family)) {
				throw new Error(`Unsupported furniture component layout: ${family}. Export it separately as one prop.`);
			}
			ignoredGroups += 1;
			index += 1;
			continue;
		}
		const suffix = mesh.name.match(/:(\d+)$/);
		const firstPart = suffix ? Number(suffix[1]) : 0;
		const instance = meshes.slice(index, index + definition.parts);
		if (
			firstPart % definition.parts !== 0 || instance.length !== definition.parts ||
			instance.some((part, partIndex) => part.name !== (firstPart + partIndex === 0 ? family : `${family}:${firstPart + partIndex}`))
		) {
			throw new Error(`Incomplete or ambiguous ${family} component sequence.`);
		}
		const previous = furniture.get(family);
		if (previous) {
			// Same-named families may contain changed geometry. Never discard a
			// variant merely because its family name matches a previous instance.
			const before = new Box3();
			const after = new Box3();
			for (let partIndex = 0; partIndex < instance.length; partIndex += 1) {
				const source = previous.meshes[partIndex]!;
				const next = instance[partIndex]!;
				if (source.geometry.getAttribute('position').count !== next.geometry.getAttribute('position').count) {
					throw new Error(`Different geometry shares the ${family} name. Export each variant separately.`);
				}
				const sourceMaterials = Array.isArray(source.material) ? source.material : [source.material];
				const nextMaterials = Array.isArray(next.material) ? next.material : [next.material];
				if (
					JSON.stringify(sourceMaterials.map((material) => [material.name, material.color.getHexString(), material.opacity])) !==
					JSON.stringify(nextMaterials.map((material) => [material.name, material.color.getHexString(), material.opacity]))
				) {
					throw new Error(`Different materials share the ${family} name. Export each variant separately.`);
				}
				before.union(new Box3().setFromObject(source));
				after.union(new Box3().setFromObject(next));
			}
			const a = before.getSize(new Vector3()).toArray().sort((x, y) => x - y);
			const b = after.getSize(new Vector3()).toArray().sort((x, y) => x - y);
			if (a.some((size, axis) => Math.abs(size - b[axis]!) > INSTANCE_TOLERANCE / options.unitScale)) {
				throw new Error(`Different dimensions share the ${family} name. Export each variant separately.`);
			}
			if (!matchesInstanceGeometry(previous.meshes, instance, before, after, options)) {
				throw new Error(`Different geometry shares the ${family} name. Export each variant separately.`);
			}
			previous.quantity += 1;
		} else {
			furniture.set(family, { name: definition.name, meshes: instance, quantity: 1 });
		}
		index += definition.parts;
	}
	return { furniture: [...furniture.values()], ignoredGroups };
}

function normalizeFurniture(furniture: Furniture, options: PropImportOptions): PropMesh {
	const materialGroups = new Map<string, { material: MeshPhongMaterial; geometries: BufferGeometry[] }>();
	const bounds = new Box3();
	for (const mesh of furniture.meshes) {
		const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
		const ranges = Array.isArray(mesh.material) ? mesh.geometry.groups : [{ start: 0, count: mesh.geometry.getAttribute('position').count, materialIndex: 0 }];
		for (const range of ranges) {
			const material = materials[range.materialIndex ?? 0];
			if (!material) {
				throw new Error('The OBJ references a missing material.');
			}
			const geometry = new BufferGeometry();
			for (const attributeName of ['position', 'normal', 'uv']) {
				const attribute = mesh.geometry.getAttribute(attributeName);
				if (!attribute) {
					continue;
				}
				const values = new Float32Array(range.count * attribute.itemSize);
				for (let index = 0; index < values.length; index += 1) {
					values[index] = attribute.array[range.start * attribute.itemSize + index]!;
				}
				geometry.setAttribute(attributeName, new Float32BufferAttribute(values, attribute.itemSize));
			}
			if (options.upAxis === 'z') {
				geometry.rotateX(-Math.PI / 2);
			}
			geometry.scale(options.unitScale, options.unitScale, options.unitScale);
			geometry.computeBoundingBox();
			bounds.union(geometry.boundingBox!);
			const key = JSON.stringify([material.name, material.color.getHexString(), material.opacity]);
			const group = materialGroups.get(key) ?? { material, geometries: [] };
			group.geometries.push(geometry);
			materialGroups.set(key, group);
		}
	}
	const center = bounds.getCenter(new Vector3());
	const size = bounds.getSize(new Vector3());
	const parts: PropPart[] = [];
	for (const { material, geometries } of materialGroups.values()) {
		for (const geometry of geometries) {
			geometry.translate(-center.x, -bounds.min.y, -center.z);
			let normals = geometry.getAttribute('normal');
			if (!normals || Array.from(normals.array).some((n) => !Number.isFinite(n))) {
				geometry.computeVertexNormals();
				normals = geometry.getAttribute('normal');
			}
			for (let index = 0; index < normals.count; index += 1) {
				if (Math.hypot(normals.getX(index), normals.getY(index), normals.getZ(index)) < NORMAL_TOLERANCE) {
					throw new Error('The prop contains degenerate faces with invalid normals.');
				}
			}
			if (!geometry.hasAttribute('uv')) {
				const positions = geometry.getAttribute('position');
				const uvs = new Float32Array(positions.count * 2);
				for (let index = 0; index < positions.count; index += 1) {
					uvs[index * 2] = positions.getX(index) / Math.max(size.x, VERTEX_TOLERANCE);
					uvs[index * 2 + 1] = positions.getZ(index) / Math.max(size.z, VERTEX_TOLERANCE);
				}
				geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
			}
		}
		const merged = mergeGeometries(geometries);
		if (!merged) {
			throw new Error('The prop components have incompatible attributes.');
		}
		const indexed = mergeVertices(merged, VERTEX_TOLERANCE);
		parts.push({
			positions: Array.from(indexed.getAttribute('position').array, (value) => Math.round(value * ATTRIBUTE_PRECISION) / ATTRIBUTE_PRECISION),
			normals: Array.from(indexed.getAttribute('normal').array, (value) => Math.round(value * ATTRIBUTE_PRECISION) / ATTRIBUTE_PRECISION),
			uvs: Array.from(indexed.getAttribute('uv').array, (value) => Math.round(value * ATTRIBUTE_PRECISION) / ATTRIBUTE_PRECISION),
			indices: Array.from(indexed.index!.array),
			material: {
				name: material.name || 'Default', color: `#${material.color.getHexString()}`,
				opacity: material.opacity, roughness: DEFAULT_ROUGHNESS, metalness: DEFAULT_METALNESS
			}
		});
		for (const geometry of geometries) {
			geometry.dispose();
		}
		merged.dispose();
		indexed.dispose();
	}
	return { version: 1, parts };
}

/** Imports static OBJ/MTL exports; RVT, FBX and external resources are not read. */
export async function importPropFiles(files: readonly PropFile[], options: PropImportOptions): Promise<PropImport> {
	if (
		!files.length || files.length > MAX_INPUT_FILES ||
		files.reduce((sum, file) => sum + file.data.byteLength, 0) > MAX_INPUT_BYTES
	) {
		throw new Error('Select up to 16 files, totalling at most 160 MiB.');
	}
	if (
		(options.upAxis !== 'y' && options.upAxis !== 'z') || !Number.isFinite(options.unitScale) ||
		options.unitScale < MIN_UNIT_SCALE || options.unitScale > MAX_UNIT_SCALE
	) {
		throw new Error('Choose Y-up or Z-up and a valid scale in metres.');
	}
	for (const file of files) {
		validatePath(file.name);
	}
	const archive = files.find((file) => file.name.toLowerCase().endsWith('.zip'));
	let selected: { obj: PropFile; mtl?: PropFile };
	if (archive) {
		if (files.length !== 1) {
			throw new Error('Select one ZIP, or select an OBJ and its MTL together.');
		}
		selected = selectArchive(archive);
	} else {
		if (files.some((file) => !/\.(obj|mtl)$/i.test(file.name))) {
			throw new Error('Select an OBJ with its MTL, or a ZIP containing those exports.');
		}
		const objects = files.filter((file) => file.name.toLowerCase().endsWith('.obj'));
		if (objects.length !== 1) {
			throw new Error('Select exactly one OBJ export.');
		}
		const obj = objects[0]!;
		if (obj.data.byteLength > MAX_OBJ_BYTES) {
			throw new Error('The selected OBJ exceeds 64 MiB.');
		}
		const reference = materialReference(decodeText(obj));
		const mtl = reference ? files.find((file) => file.name.toLowerCase() === reference.toLowerCase()) : undefined;
		if (reference && (!mtl || mtl.data.byteLength > MAX_MTL_BYTES)) {
			throw new Error('Select the matching MTL file with the OBJ, limited to 2 MiB.');
		}
		selected = { obj, mtl };
	}
	const objText = decodeText(selected.obj);
	validateObj(objText);
	const loader = new OBJLoader();
	if (selected.mtl) {
		loader.setMaterials(parseMaterials(decodeText(selected.mtl), objText));
	} else if (/^\s*usemtl\s+/m.test(objText)) {
		throw new Error('The OBJ uses materials but has no matching MTL library.');
	}
	const object = loader.parse(objText);
	const meshes = object.children.filter((child): child is Furniture['meshes'][number] => child instanceof Mesh);
	if (meshes.length !== object.children.length) {
		throw new Error('Only triangle meshes are supported; remove line and point objects.');
	}
	const { furniture, ignoredGroups } = groupFurniture(meshes, objText, selected.obj.name, options);
	if (!furniture.length || furniture.length > MAX_ASSETS) {
		throw new Error(`The selection must contain between 1 and ${MAX_ASSETS} furniture types.`);
	}
	const sourceName = archive ? `${archive.name} / ${selected.obj.name}` : selected.obj.name;
	const props = [];
	try {
		for (const item of furniture) {
			const mesh = normalizeFurniture(item, options);
			const encoded = await encodeAsset(item.name, sourceName, mesh);
			props.push({ ...encoded, quantity: item.quantity });
		}
	} finally {
		for (const mesh of meshes) {
			mesh.geometry.dispose();
			for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
				material.dispose();
			}
		}
	}
	return { sourceName, props, ignoredGroups };
}
