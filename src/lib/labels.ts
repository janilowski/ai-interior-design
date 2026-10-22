import type { MaterialFinish } from './materials.js';
import type { ObjectCategory, SceneObject } from './model-types.js';
import { OBJECT_NAMES, type DesignObject, type ObjectKind } from './project.js';
import { m } from './paraglide/messages.js';
import { LIGHT_NAMES, type DesignLight, type LightKind } from './lights.js';
import type { VrStatus } from './scene/vr.js';

export function vrStatusLabel(status: VrStatus): string {
	switch (status) {
		case 'checking': return m.vr_checking();
		case 'insecure': return m.vr_insecure();
		case 'unsupported': return m.vr_unsupported();
		case 'ready': return m.vr_ready();
		case 'entering': return m.vr_starting();
		case 'active': return m.vr_help();
	}
}

export function lightKindLabel(kind: LightKind): string {
	switch (kind) {
		case 'ceiling': return m.light_ceiling();
		case 'spot': return m.light_spot();
		case 'point': return m.light_point();
	}
}

export function lightLabel(light: DesignLight): string {
	return light.name === LIGHT_NAMES[light.kind] ? lightKindLabel(light.kind) : light.name;
}

export function kindLabel(kind: ObjectKind): string {
	switch (kind) {
		case 'showcase': return m.label_showcase();
		case 'pedestal': return m.label_pedestal();
		case 'panel': return m.label_panel();
		case 'bench': return m.label_bench();
		case 'imported': return m.prop_imported();
	}
}

export function categoryLabel(category: ObjectCategory): string {
	switch (category) {
		case 'floors': return m.label_floors();
		case 'walls': return m.label_walls();
		case 'columns': return m.label_columns();
		case 'sills': return m.label_sills();
		case 'glazing': return m.label_glazing();
		case 'doors': return m.label_doors();
		case 'partitions': return m.label_partitions();
		case 'railings': return m.label_railings();
		case 'ceilings': return m.label_ceilings();
		case 'unresolved': return m.label_unresolved();
		case 'furniture': return m.label_furniture();
		case 'exhibits': return m.label_exhibits();
	}
}

export function finishLabel(finish: MaterialFinish): string {
	switch (finish) {
		case 'paint': return m.label_paint();
		case 'stone': return m.label_stone();
		case 'brick': return m.label_brick();
		case 'wood': return m.label_wood();
		case 'concrete': return m.label_concrete();
	}
}

/** Translate built-in display names without changing CAD data or saved user names. */
export function objectLabel(object: DesignObject | SceneObject): string {
	if ('kind' in object) {
		if (object.kind === 'imported') { return object.name; }
		if (object.name === OBJECT_NAMES[object.kind]) {
			return kindLabel(object.kind);
		}
		if (object.name === `${OBJECT_NAMES[object.kind]} · demo`) {
			return m.label_demo_object({ name: kindLabel(object.kind) });
		}
		return object.name;
	}

	const floor = /^Space ([0-9]{3}[a-z]?)( \/ AULA T\.0\.[1-4])?$/.exec(object.name);
	if (object.category === 'floors' && floor && object.roomIds.includes(floor[1]!)) {
		return `${m.label_space({ code: floor[1]! })}${floor[2] ?? ''}`;
	}
	if (object.category === 'ceilings' && object.name === `Assumed ceiling / ${object.roomIds[0]}`) {
		return m.label_assumed_ceiling({ code: object.roomIds[0]! });
	}

	switch (object.name) {
		case 'Structural obstruction / source floor exclusion': return m.label_structural_obstruction();
		case 'Door leaf / open as drawn': return m.label_door_leaf();
		case 'Glazing / inferred from FINESTRE': return m.label_inferred_glazing();
		case 'Railing top bar / schematic': return m.label_railing_top_bar();
		case 'Wall / structural element': return m.label_structural_wall();
		case 'Thin source partition': return m.label_thin_partition();
		case 'Window sill / low wall': return m.label_window_sill();
		default: return object.name;
	}
}
