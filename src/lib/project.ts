import type { Scene, SceneObject, Vec2, Vec3 } from './model-types';
import { MATERIAL_FINISHES, MAX_TEXTURE_SCALE, MIN_TEXTURE_SCALE, type SurfaceMaterial } from './materials';

export type { MaterialFinish, SurfaceMaterial } from './materials';

export type ObjectKind = 'showcase' | 'pedestal' | 'panel' | 'bench';
export type ObjectOrigin = 'demo' | 'user' | 'ai';

export interface DesignObject {
	readonly id: string;
	readonly name: string;
	readonly kind: ObjectKind;
	readonly roomCode: string;
	/** Centre in XZ, with the base (not the centre) at Y. All distances are metres. */
	readonly position: Vec3;
	readonly rotationY: number;
	readonly dimensions: Vec3;
	readonly color: string;
	readonly origin: ObjectOrigin;
}

export interface Project {
	readonly version: 2;
	readonly sourceId: string;
	readonly sourceRevision: number;
	readonly revision: number;
	readonly objects: readonly DesignObject[];
	/** Appearance only; source geometry, identity and provenance remain immutable. */
	readonly materialOverrides: Readonly<Record<string, SurfaceMaterial>>;
}

export type Operation =
	| { readonly type: 'addObject'; readonly object: DesignObject }
	| { readonly type: 'moveObject'; readonly id: string; readonly position: Vec3 }
	| { readonly type: 'rotateObject'; readonly id: string; readonly rotationY: number }
	| { readonly type: 'resizeObject'; readonly id: string; readonly dimensions: Vec3 }
	| { readonly type: 'setMaterial'; readonly id: string; readonly color: string }
	| { readonly type: 'setSurfaceMaterial'; readonly ids: readonly string[]; readonly material: SurfaceMaterial | null }
	| { readonly type: 'removeObject'; readonly id: string };

export interface OperationBatch {
	readonly expectedRevision: number;
	readonly operations: readonly Operation[];
}

export const PROJECT_STORAGE_KEY = 'mia02-interior-project:v1';
export const MAX_OPERATIONS = 100;
export const MAX_OBJECTS = 200;
export const OBJECT_NAMES: Readonly<Record<ObjectKind, string>> = {
	showcase: 'Gablota',
	pedestal: 'Postument',
	panel: 'Panel wystawowy',
	bench: 'Ławka'
};

const MAX_COORDINATE = 100;
const MAX_DIMENSION = 20;
const MIN_DIMENSION = 0.05;
const MAX_ROTATION = Math.PI * 200;
const MAX_NAME_LENGTH = 100;
const POSITION_STEP = 0.5;
const GEOMETRY_EPSILON = 1e-7;
const MAX_HISTORY = 100;
const DESIGN_ID = /^design-[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const KINDS: readonly string[] = ['showcase', 'pedestal', 'panel', 'bench'];
const ORIGINS: readonly string[] = ['demo', 'user', 'ai'];
const DEFAULTS: Readonly<Record<ObjectKind, { dimensions: Vec3; color: string }>> = {
	showcase: { dimensions: [1.2, 1.5, 0.7], color: '#749b94' },
	pedestal: { dimensions: [0.7, 0.9, 0.7], color: '#e0d7c4' },
	panel: { dimensions: [2, 2.1, 0.16], color: '#c2a185' },
	bench: { dimensions: [1.8, 0.45, 0.55], color: '#a67d58' }
};

function record(value: unknown, label: string): Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new Error(`${label}: oczekiwano obiektu.`);
	}

	return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
	const actual = Object.keys(value);
	if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) {
		throw new Error(`${label}: nieprawidłowe pola.`);
	}
}

function boundedNumber(value: unknown, minimum: number, maximum: number, label: string): number {
	if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
		throw new Error(`${label}: wymagana liczba od ${minimum} do ${maximum}.`);
	}

	return value;
}

function vector(value: unknown, minimum: number, maximum: number, label: string): Vec3 {
	if (!Array.isArray(value) || value.length !== 3) {
		throw new Error(`${label}: wymagane trzy współrzędne.`);
	}

	return Object.freeze([
		boundedNumber(value[0], minimum, maximum, label),
		boundedNumber(value[1], minimum, maximum, label),
		boundedNumber(value[2], minimum, maximum, label)
	]);
}

function revision(value: unknown): number {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
		throw new Error('Rewizja musi być nieujemną liczbą całkowitą.');
	}

	return value;
}

function nextRevision(value: number): number {
	if (value === Number.MAX_SAFE_INTEGER) {
		throw new Error('Osiągnięto maksymalną rewizję projektu.');
	}

	return value + 1;
}

function parseObject(source: Scene, input: unknown): DesignObject {
	const value = record(input, 'Obiekt');
	exactKeys(
		value,
		['id', 'name', 'kind', 'roomCode', 'position', 'rotationY', 'dimensions', 'color', 'origin'],
		'Obiekt'
	);
	if (typeof value.id !== 'string' || !DESIGN_ID.test(value.id)) {
		throw new Error('Nowy obiekt wymaga identyfikatora design-…');
	}
	if (source.objects.some((object) => object.id === value.id)) {
		throw new Error('Architektura źródłowa jest zablokowana.');
	}
	if (
		typeof value.name !== 'string' ||
		value.name.trim().length === 0 ||
		value.name.length > MAX_NAME_LENGTH ||
		/[\u0000-\u001f]/.test(value.name)
	) {
		throw new Error('Nazwa obiektu wymaga od 1 do 100 znaków bez znaków sterujących.');
	}
	if (typeof value.kind !== 'string' || !KINDS.includes(value.kind)) {
		throw new Error('Nieznany rodzaj obiektu.');
	}
	if (typeof value.origin !== 'string' || !ORIGINS.includes(value.origin)) {
		throw new Error('Nieprawidłowe pochodzenie obiektu.');
	}
	if (
		typeof value.roomCode !== 'string' ||
		!source.rooms.some((room) => room.sourceCode === value.roomCode)
	) {
		throw new Error('Nieznany kod pomieszczenia; użyj np. 011, a nie room-011.');
	}
	if (typeof value.color !== 'string' || !HEX_COLOR.test(value.color)) {
		throw new Error('Kolor wymaga formatu #rrggbb.');
	}

	const position = vector(value.position, -MAX_COORDINATE, MAX_COORDINATE, 'Pozycja');
	const dimensions = vector(value.dimensions, MIN_DIMENSION, MAX_DIMENSION, 'Wymiary');
	if (position[1] < 0 || position[1] + dimensions[1] > source.assumptions.ceilingUndersideM) {
		throw new Error('Obiekt musi znajdować się między podłogą a założonym sufitem.');
	}

	return Object.freeze({
		id: value.id,
		name: value.name.trim(),
		kind: value.kind as ObjectKind,
		roomCode: value.roomCode,
		position,
		rotationY: boundedNumber(value.rotationY, -MAX_ROTATION, MAX_ROTATION, 'Obrót'),
		dimensions,
		color: value.color.toLowerCase(),
		origin: value.origin as ObjectOrigin
	});
}

function parseSurfaceMaterial(input: unknown): SurfaceMaterial {
	const value = record(input, 'Materiał powierzchni');
	exactKeys(value, ['finish', 'color', 'roughness', 'textureScale'], 'Materiał powierzchni');
	const finish = MATERIAL_FINISHES.find((item) => item.value === value.finish)?.value;
	if (!finish) {
		throw new Error('Nieznane wykończenie powierzchni.');
	}
	if (typeof value.color !== 'string' || !HEX_COLOR.test(value.color)) {
		throw new Error('Kolor wymaga formatu #rrggbb.');
	}

	return Object.freeze({
		finish,
		color: value.color.toLowerCase(),
		roughness: boundedNumber(value.roughness, 0, 1, 'Chropowatość'),
		textureScale: boundedNumber(value.textureScale, MIN_TEXTURE_SCALE, MAX_TEXTURE_SCALE, 'Skala tekstury')
	});
}

/** Transform the source footprint once; coordinates are already metres and Y-up. */
export function worldFootprint(object: SceneObject): { outer: Vec2[]; holes: Vec2[][] } {
	const { position, rotationY, scale } = object.transform;
	const cosine = Math.cos(rotationY);
	const sine = Math.sin(rotationY);
	const rings = [object.geometry.outer, ...object.geometry.holes].map((ring) =>
		ring.map(([x, z]): Vec2 => [
			position[0] + x * scale[0] * cosine + z * scale[2] * sine,
			position[2] - x * scale[0] * sine + z * scale[2] * cosine
		])
	);

	return { outer: rings[0]!, holes: rings.slice(1) };
}

function pointInRing(ring: readonly Vec2[], x: number, z: number): boolean {
	let inside = false;
	for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
		const start = ring[previous]!;
		const end = ring[index]!;
		const cross = (x - start[0]) * (end[1] - start[1]) - (z - start[1]) * (end[0] - start[0]);
		const onSegment =
			Math.abs(cross) < GEOMETRY_EPSILON &&
			x >= Math.min(start[0], end[0]) - GEOMETRY_EPSILON &&
			x <= Math.max(start[0], end[0]) + GEOMETRY_EPSILON &&
			z >= Math.min(start[1], end[1]) - GEOMETRY_EPSILON &&
			z <= Math.max(start[1], end[1]) + GEOMETRY_EPSILON;
		if (onSegment) {
			return true;
		}
		if (
			start[1] > z !== end[1] > z &&
			x < ((end[0] - start[0]) * (z - start[1])) / (end[1] - start[1]) + start[0]
		) {
			inside = !inside;
		}
	}

	return inside;
}

export function pointInRoom(source: Scene, roomCode: string, x: number, z: number): boolean {
	if (!Number.isFinite(x) || !Number.isFinite(z)) {
		return false;
	}

	const room = source.rooms.find((item) => item.sourceCode === roomCode);
	const floor = source.objects.find((item) => item.id === room?.floorObjectId);
	if (!floor) {
		return false;
	}

	const footprint = worldFootprint(floor);
	return (
		pointInRing(footprint.outer, x, z) &&
		!footprint.holes.some((ring) => pointInRing(ring, x, z))
	);
}

function fitsRoom(source: Scene, object: DesignObject): boolean {
	const cosine = Math.cos(object.rotationY);
	const sine = Math.sin(object.rotationY);
	// A nine-point check keeps default placement away from boundaries and floor exclusions.
	for (const x of [-object.dimensions[0] / 2, 0, object.dimensions[0] / 2]) {
		for (const z of [-object.dimensions[2] / 2, 0, object.dimensions[2] / 2]) {
			const worldX = object.position[0] + x * cosine + z * sine;
			const worldZ = object.position[2] - x * sine + z * cosine;
			if (!pointInRoom(source, object.roomCode, worldX, worldZ)) {
				return false;
			}
		}
	}

	return true;
}

export function createObject(
	source: Scene,
	roomCode: string,
	kind: ObjectKind,
	origin: ObjectOrigin = 'user'
): DesignObject {
	const room = source.rooms.find((item) => item.sourceCode === roomCode);
	const floor = source.objects.find((item) => item.id === room?.floorObjectId);
	if (!room || !floor || !KINDS.includes(kind)) {
		throw new Error('Nieznane pomieszczenie lub rodzaj obiektu.');
	}

	const object: DesignObject = {
		id: `design-${crypto.randomUUID()}`,
		name: OBJECT_NAMES[kind],
		kind,
		roomCode,
		position: [room.labelPosition[0], 0, room.labelPosition[2]],
		rotationY: 0,
		dimensions: DEFAULTS[kind].dimensions,
		color: DEFAULTS[kind].color,
		origin
	};
	if (fitsRoom(source, object)) {
		return parseObject(source, object);
	}

	const { outer } = worldFootprint(floor);
	const minimumX = Math.min(...outer.map(([x]) => x));
	const maximumX = Math.max(...outer.map(([x]) => x));
	const minimumZ = Math.min(...outer.map(([, z]) => z));
	const maximumZ = Math.max(...outer.map(([, z]) => z));
	for (let x = minimumX + POSITION_STEP; x < maximumX; x += POSITION_STEP) {
		for (let z = minimumZ + POSITION_STEP; z < maximumZ; z += POSITION_STEP) {
			const candidate = { ...object, position: [x, 0, z] as Vec3 };
			if (fitsRoom(source, candidate)) {
				return parseObject(source, candidate);
			}
		}
	}

	throw new Error('Pomieszczenie jest za małe dla domyślnych wymiarów tego obiektu.');
}

export function createProject(source: Scene): Project {
	const objects: DesignObject[] = [];
	if (source.rooms.some((room) => room.sourceCode === '011')) {
		const seeds: readonly { kind: ObjectKind; position: Vec3 }[] = [
			{ kind: 'showcase', position: [-16, 0, 0.7] },
			{ kind: 'showcase', position: [-13, 0, 0.7] },
			{ kind: 'pedestal', position: [-14.5, 0, -2] },
			{ kind: 'bench', position: [-14.5, 0, 3] }
		];
		for (const [index, seed] of seeds.entries()) {
			const object = createObject(source, '011', seed.kind, 'demo');
			const placed: DesignObject = {
				...object,
				id: `design-demo-${index + 1}`,
				name: `${OBJECT_NAMES[seed.kind]} · demo`,
				position: seed.position
			};
			objects.push(fitsRoom(source, placed) ? placed : { ...object, id: placed.id, name: placed.name });
		}
	}

	return parseProject(source, {
		version: 2,
		sourceId: source.id,
		sourceRevision: source.revision,
		revision: 0,
		objects,
		materialOverrides: {}
	});
}

export function parseProject(source: Scene, input: unknown): Project {
	const value = record(input, 'Projekt');
	const legacy = value.version === 1;
	exactKeys(value, legacy
		? ['version', 'sourceId', 'sourceRevision', 'revision', 'objects']
		: ['version', 'sourceId', 'sourceRevision', 'revision', 'objects', 'materialOverrides'], 'Projekt');
	if ((value.version !== 1 && value.version !== 2) || value.sourceId !== source.id || value.sourceRevision !== source.revision) {
		throw new Error('Projekt nie pasuje do wersji dostarczonego modelu.');
	}
	if (!Array.isArray(value.objects) || value.objects.length > MAX_OBJECTS) {
		throw new Error(`Projekt może zawierać najwyżej ${MAX_OBJECTS} obiektów aranżacji.`);
	}

	const objects = value.objects.map((object) => parseObject(source, object));
	if (new Set(objects.map((object) => object.id)).size !== objects.length) {
		throw new Error('Identyfikatory obiektów muszą być unikalne.');
	}
	const overrides = legacy ? {} : record(value.materialOverrides, 'Materiały powierzchni');
	const sourceIds = new Set(source.objects.map((object) => object.id));
	const materialOverrides: Record<string, SurfaceMaterial> = {};
	for (const [id, material] of Object.entries(overrides)) {
		if (!sourceIds.has(id)) {
			throw new Error(`Nie istnieje powierzchnia źródłowa ${id}.`);
		}
		materialOverrides[id] = parseSurfaceMaterial(material);
	}

	return Object.freeze({
		version: 2,
		sourceId: source.id,
		sourceRevision: source.revision,
		revision: revision(value.revision),
		objects: Object.freeze(objects),
		materialOverrides: Object.freeze(materialOverrides)
	});
}

export function serializeProject(project: Project): string {
	return JSON.stringify(project, null, 2);
}

/** Validate an entire batch on a copy, publishing exactly one new revision on success. */
export function applyOperations(source: Scene, project: Project, input: unknown): Project {
	const batch = record(input, 'Zestaw operacji');
	exactKeys(batch, ['expectedRevision', 'operations'], 'Zestaw operacji');
	if (revision(batch.expectedRevision) !== project.revision) {
		throw new Error('Projekt zmienił się od odczytu. Odczytaj aktualną rewizję i spróbuj ponownie.');
	}
	if (
		!Array.isArray(batch.operations) ||
		batch.operations.length === 0 ||
		batch.operations.length > MAX_OPERATIONS
	) {
		throw new Error(`Zestaw wymaga od 1 do ${MAX_OPERATIONS} operacji.`);
	}

	const validated = parseProject(source, project);
	const objects = [...validated.objects];
	const materialOverrides = { ...validated.materialOverrides };
	for (const inputOperation of batch.operations) {
		const operation = record(inputOperation, 'Operacja');
		if (operation.type === 'addObject') {
			exactKeys(operation, ['type', 'object'], 'addObject');
			const object = parseObject(source, operation.object);
			if (objects.some((item) => item.id === object.id)) {
				throw new Error(`Obiekt ${object.id} już istnieje.`);
			}
			objects.push(object);
			continue;
		}
		if (operation.type === 'setSurfaceMaterial') {
			exactKeys(operation, ['type', 'ids', 'material'], 'setSurfaceMaterial');
			if (
				!Array.isArray(operation.ids) || operation.ids.length === 0 ||
				operation.ids.length > source.objects.length || new Set(operation.ids).size !== operation.ids.length
			) {
				throw new Error('Materiał wymaga niepustej listy unikalnych powierzchni źródłowych.');
			}
			const sourceIds = new Set(source.objects.map((object) => object.id));
			const material = operation.material === null ? null : parseSurfaceMaterial(operation.material);
			for (const id of operation.ids) {
				if (typeof id !== 'string' || !sourceIds.has(id)) {
					throw new Error(`Nie istnieje powierzchnia źródłowa ${String(id)}.`);
				}
				if (material === null) {
					delete materialOverrides[id];
					continue;
				}
				materialOverrides[id] = material;
			}
			continue;
		}
		if (typeof operation.id !== 'string') {
			throw new Error('Operacja wymaga identyfikatora obiektu.');
		}
		if (source.objects.some((object) => object.id === operation.id)) {
			throw new Error('Architektura źródłowa jest zablokowana.');
		}

		const index = objects.findIndex((object) => object.id === operation.id);
		const object = objects[index];
		if (!object) {
			throw new Error(`Nie istnieje obiekt ${operation.id}.`);
		}

		switch (operation.type) {
			case 'moveObject':
				exactKeys(operation, ['type', 'id', 'position'], 'moveObject');
				objects[index] = parseObject(source, { ...object, position: operation.position });
				break;
			case 'rotateObject':
				exactKeys(operation, ['type', 'id', 'rotationY'], 'rotateObject');
				objects[index] = parseObject(source, { ...object, rotationY: operation.rotationY });
				break;
			case 'resizeObject':
				exactKeys(operation, ['type', 'id', 'dimensions'], 'resizeObject');
				objects[index] = parseObject(source, { ...object, dimensions: operation.dimensions });
				break;
			case 'setMaterial':
				exactKeys(operation, ['type', 'id', 'color'], 'setMaterial');
				objects[index] = parseObject(source, { ...object, color: operation.color });
				break;
			case 'removeObject':
				exactKeys(operation, ['type', 'id'], 'removeObject');
				objects.splice(index, 1);
				break;
			default:
				throw new Error('Nieznana operacja sceny.');
		}
	}

	return parseProject(source, { ...validated, revision: nextRevision(project.revision), objects, materialOverrides });
}

export class ProjectHistory {
	readonly #source: Scene;
	#current: Project;
	#undo: Project[] = [];
	#redo: Project[] = [];

	constructor(source: Scene, initial: Project) {
		this.#source = source;
		this.#current = parseProject(source, initial);
	}

	get current(): Project {
		return this.#current;
	}

	get canUndo(): boolean {
		return this.#undo.length > 0;
	}

	get canRedo(): boolean {
		return this.#redo.length > 0;
	}

	apply(batch: unknown): Project {
		const next = applyOperations(this.#source, this.#current, batch);
		this.#undo.push(this.#current);
		this.#undo = this.#undo.slice(-MAX_HISTORY);
		this.#redo = [];
		this.#current = next;
		return next;
	}

	undo(): Project {
		const previous = this.#undo.at(-1);
		if (!previous) {
			return this.#current;
		}

		const next = parseProject(this.#source, {
			...previous,
			revision: nextRevision(this.#current.revision)
		});
		this.#undo.pop();
		this.#redo.push(this.#current);
		this.#current = next;
		return next;
	}

	redo(): Project {
		const previous = this.#redo.at(-1);
		if (!previous) {
			return this.#current;
		}

		const next = parseProject(this.#source, {
			...previous,
			revision: nextRevision(this.#current.revision)
		});
		this.#redo.pop();
		this.#undo.push(this.#current);
		this.#current = next;
		return next;
	}

	/** Import and reset are themselves undoable; imported revisions never rewind the clock. */
	replace(project: Project): Project {
		const next = parseProject(this.#source, {
			...project,
			revision: nextRevision(this.#current.revision)
		});
		this.#undo.push(this.#current);
		this.#undo = this.#undo.slice(-MAX_HISTORY);
		this.#redo = [];
		this.#current = next;
		return next;
	}
}

interface ProjectStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

export function loadProject(
	source: Scene,
	storage: Pick<ProjectStorage, 'getItem'>
): { project: Project; error: string | null; restored: boolean } {
	try {
		const saved = storage.getItem(PROJECT_STORAGE_KEY);
		if (saved === null) {
			return { project: createProject(source), error: null, restored: false };
		}

		return { project: parseProject(source, JSON.parse(saved)), error: null, restored: true };
	} catch (error) {
		return {
			project: createProject(source),
			error: `Nie udało się odczytać zapisu lokalnego: ${error instanceof Error ? error.message : String(error)}`,
			restored: false
		};
	}
}

export function saveProject(
	storage: Pick<ProjectStorage, 'setItem'>,
	project: Project
): { ok: true } | { ok: false; error: string } {
	try {
		storage.setItem(PROJECT_STORAGE_KEY, serializeProject(project));
		return { ok: true };
	} catch (error) {
		return {
			ok: false,
			error: `Nie udało się zapisać projektu: ${error instanceof Error ? error.message : String(error)}`
		};
	}
}
