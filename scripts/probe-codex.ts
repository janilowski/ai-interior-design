import sceneData from '../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../src/lib/model-types.js';
import { applyOperations, createImportedObject, createLight, createProject, type DesignObject } from '../src/lib/project.js';
import { importPropFiles } from '../src/lib/props/import.js';
import { getCodexStatus, runDesignTurn } from '../src/lib/server/codex.js';

const EXPECTED_PROP_COUNT = 7;
const PROP_NAME = 'Chair-Task';
const PROP_ROOM = '011';
const source = sceneData as unknown as Scene;
const props = process.argv.includes('--props');
const status = await getCodexStatus();
console.log(JSON.stringify(status, null, 2));

if (process.argv.includes('--turn') || process.argv.includes('--surfaces') || process.argv.includes('--details') || process.argv.includes('--lights') || props) {
	if (!status.authenticated) {
		throw new Error(status.instruction ?? status.message);
	}
	if (props && [status.rateLimits?.primary, status.rateLimits?.secondary].some((limit) => limit && limit.usedPercent >= 100)) {
		throw new Error(status.message);
	}
	const sourceBefore = JSON.stringify(source);
	let project = createProject(source);
	let importedObject: DesignObject | undefined;
	if (props) {
		const archive = Bun.file(process.env.PROP_ARCHIVE ?? 'Revit files.zip');
		const imported = await importPropFiles([{ name: 'Revit files.zip', data: new Uint8Array(await archive.arrayBuffer()) }], { upAxis: 'z', unitScale: 1 });
		const asset = imported.props.find((prop) => prop.asset.name === PROP_NAME)?.asset;
		if (imported.props.length !== EXPECTED_PROP_COUNT || !asset) {
			throw new Error(`Expected ${EXPECTED_PROP_COUNT} supplied Revit assets including ${PROP_NAME}.`);
		}
		project = applyOperations(source, project, { expectedRevision: project.revision, operations: imported.props.map((prop) => ({ type: 'registerAsset', asset: prop.asset })) });
		importedObject = createImportedObject(source, PROP_ROOM, asset, 'ai');
		console.log(JSON.stringify({ importedAssets: project.assets.length, selectedAssetId: asset.id, nativeDimensions: asset.dimensions }));
	}
	const object = importedObject ?? project.objects[0];
	if (!object) {
		throw new Error('Brak obiektu demonstracyjnego.');
	}
	const surfaces = process.argv.includes('--surfaces');
	const details = process.argv.includes('--details');
	const lights = process.argv.includes('--lights');
	const light = createLight(source, object.roomCode, 'ceiling', 'ai');
	const walls = source.objects.filter((entry) => entry.category === 'walls' && entry.roomIds.includes(object.roomCode));
	const result = await runDesignTurn(source, {
		message: props
			? `Dodaj dokładnie jedną instancję zarejestrowanego modelu ${PROP_NAME} do ${PROP_ROOM}. Użyj dokładnie tego zweryfikowanego opisu obiektu: ${JSON.stringify(object)}. Wywołaj applySceneChanges raz, z jedną operacją addObject. Nie wykonuj innych zmian i krótko potwierdź.`
			: lights
			? `Dodaj dokładnie jedną lampę sufitową w zaznaczonym pomieszczeniu. Użyj tego zweryfikowanego opisu: ${JSON.stringify(light)}. Ustaw też światło dzienne na 0.35. Nie zmieniaj istniejącego wyposażenia ani materiałów. Wykonaj obie zmiany narzędziami sceny i potwierdź.`
			: surfaces
			? 'Niech wszystkie ściany w zaznaczonym pomieszczeniu będą jak w zamku z kamienia. Zmień ich teksturę; zachowaj położenie, wymiary i proporcje.'
			: details ? `Zmień wyłącznie materiał nieprzezroczystych części zaznaczonego wyposażenia ${object.id} na drewno. Ustaw kolor #b5946a, szorstkość 0.7, rozmiar wzoru 1 m i siłę wypukłości bumpStrength dokładnie 1.4. Nie zmieniaj geometrii, szkła ani ram. Wykonaj narzędziem sceny i potwierdź.`
			: `Zmień kolor zaznaczonego obiektu ${object.id} na #336699. Wykonaj rzeczywistą zmianę narzędziem sceny i krótko potwierdź.`,
		project, selectedRoomCode: object.roomCode, selectedObjectId: props ? undefined : object.id
	});
	console.log(JSON.stringify({ message: result.message, operations: result.operations }, null, 2));
	const changed = applyOperations(source, project, { expectedRevision: result.expectedRevision, operations: result.operations });
	const added = changed.objects.find((entry) => entry.id === object.id);
	const correctChange = props
		? result.operations.length === 1 && result.operations[0]?.type === 'addObject'
			&& added?.kind === 'imported' && object.kind === 'imported' && added.assetId === object.assetId
			&& added.origin === 'ai' && added.roomCode === PROP_ROOM
			&& JSON.stringify(added.position) === JSON.stringify(object.position) && JSON.stringify(added.dimensions) === JSON.stringify(object.dimensions)
			&& changed.objects.length === project.objects.length + 1
			&& JSON.stringify(changed.objects.slice(0, -1)) === JSON.stringify(project.objects)
			&& JSON.stringify(changed.assets) === JSON.stringify(project.assets)
			&& JSON.stringify(source) === sourceBefore
		: lights
		? changed.lights.length === 1 && changed.lights[0]?.kind === 'ceiling' && changed.lights[0].origin === 'ai' && changed.lighting.daylight === 0.35 && JSON.stringify(changed.objects) === JSON.stringify(project.objects) && JSON.stringify(changed.materialOverrides) === JSON.stringify(project.materialOverrides)
		: surfaces
		? walls.length > 0 && walls.every((wall) => changed.materialOverrides[wall.id]?.finish === 'stone') && JSON.stringify(changed.objects) === JSON.stringify(project.objects)
		: details ? changed.materialOverrides[object.id]?.finish === 'wood' && changed.materialOverrides[object.id]?.bumpStrength === 1.4 && JSON.stringify(changed.objects) === JSON.stringify(project.objects)
		: changed.objects.find((entry) => entry.id === object.id)?.color === '#336699';
	if (changed.revision !== project.revision + 1 || !correctChange) {
		throw new Error('Model nie wykonał oczekiwanej zmiany.');
	}
	console.log(JSON.stringify({ verified: true, model: result.model, operations: result.operations, revisionBefore: project.revision, revisionAfter: changed.revision, message: result.message }, null, 2));
}
