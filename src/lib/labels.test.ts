import { expect, test } from 'bun:test';
import sourceData from '../../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from './model-types.js';
import { categoryLabel, finishLabel, kindLabel, objectLabel, lightKindLabel, lightLabel } from './labels.js';
import { createLight, createProject } from './project.js';
import { cookieName, type Locale } from './paraglide/runtime.js';
import { paraglideMiddleware } from './paraglide/server.js';

const source = sourceData as unknown as Scene;

test('translates built-in labels per request without rewriting saved or CAD names', async () => {
	const initialSource = JSON.stringify(source);
	const project = createProject(source);
	const initialProject = JSON.stringify(project);
	const wall = source.objects.find((object) => object.category === 'walls')!;
	const floor = source.objects.find((object) => object.name === 'Space 018 / AULA T.0.4')!;
	const ceiling = source.objects.find((object) => object.name === 'Assumed ceiling / 011')!;
	const showcase = project.objects.find((object) => object.kind === 'showcase')!;
	const light = createLight(source, '011', 'ceiling');
	const lightNames = { pl: 'Lampa sufitowa', en: 'Ceiling light', it: 'Lampada a soffitto' };
	const expected: Record<Locale, readonly [string, string, string]> = {
		pl: ['Gablota', 'Ściany', 'Kamień'],
		en: ['Display case', 'Walls', 'Stone'],
		it: ['Vetrina', 'Pareti', 'Pietra']
	};
	const wallNames: Record<Locale, string> = {
		pl: 'Ściana / element konstrukcyjny',
		en: 'Wall / structural element',
		it: 'Parete / elemento strutturale'
	};

	for (const locale of ['pl', 'en', 'it'] as const) {
		await paraglideMiddleware(new Request('http://localhost/', {
			headers: { cookie: `${cookieName}=${locale}` }
		}), () => {
			expect([kindLabel('showcase'), categoryLabel('walls'), finishLabel('stone')]).toEqual([...expected[locale]]);
			expect(objectLabel(showcase)).toBe(`${expected[locale][0]} · demo`);
			expect(objectLabel({ ...showcase, name: 'Gablota' })).toBe(expected[locale][0]);
			expect(objectLabel({ ...showcase, name: 'Custom display · 011' })).toBe('Custom display · 011');
			expect(objectLabel({ ...wall, name: 'CAD element AB12' })).toBe('CAD element AB12');
			expect(objectLabel(floor)).toEndWith('018 / AULA T.0.4');
			expect(objectLabel(ceiling)).toEndWith(' / 011');
			expect(objectLabel(wall)).toBe(wallNames[locale]);
			expect(lightKindLabel('ceiling')).toBe(lightNames[locale]);
			expect(lightLabel(light)).toBe(lightNames[locale]);
			expect(lightLabel({ ...light, name: 'Custom luminaire' })).toBe('Custom luminaire');

			return new Response();
		});
	}

	expect(JSON.stringify(source)).toBe(initialSource);
	expect(JSON.stringify(project)).toBe(initialProject);
});
