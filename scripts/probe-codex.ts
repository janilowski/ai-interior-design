import sceneData from '../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../src/lib/model-types.js';
import { applyOperations, createProject } from '../src/lib/project.js';
import { getCodexStatus, runDesignTurn } from '../src/lib/server/codex.js';

const source = sceneData as unknown as Scene;
const status = await getCodexStatus();
console.log(JSON.stringify(status, null, 2));

if (process.argv.includes('--turn') || process.argv.includes('--surfaces')) {
	if (!status.authenticated) {
		throw new Error(status.instruction ?? status.message);
	}
	const project = createProject(source);
	const object = project.objects[0];
	if (!object) {
		throw new Error('Brak obiektu demonstracyjnego.');
	}
	const surfaces = process.argv.includes('--surfaces');
	const walls = source.objects.filter((entry) => entry.category === 'walls' && entry.roomIds.includes(object.roomCode));
	const result = await runDesignTurn(source, {
		message: surfaces
			? 'Niech wszystkie ściany w zaznaczonym pomieszczeniu będą jak w zamku z kamienia. Zmień ich teksturę; zachowaj położenie, wymiary i proporcje.'
			: `Zmień kolor zaznaczonego obiektu ${object.id} na #336699. Wykonaj rzeczywistą zmianę narzędziem sceny i krótko potwierdź.`,
		project, selectedRoomCode: object.roomCode, selectedObjectId: object.id
	});
	console.log(JSON.stringify({ message: result.message, operations: result.operations }, null, 2));
	const changed = applyOperations(source, project, { expectedRevision: result.expectedRevision, operations: result.operations });
	const correctChange = surfaces
		? walls.length > 0 && walls.every((wall) => changed.materialOverrides[wall.id]?.finish === 'stone') && JSON.stringify(changed.objects) === JSON.stringify(project.objects)
		: changed.objects.find((entry) => entry.id === object.id)?.color === '#336699';
	if (changed.revision !== project.revision + 1 || !correctChange) {
		throw new Error('Model nie wykonał oczekiwanej zmiany.');
	}
	console.log(JSON.stringify({ verified: true, model: result.model, operations: result.operations, revisionBefore: project.revision, revisionAfter: changed.revision, message: result.message }, null, 2));
}
