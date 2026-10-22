import { importPropFiles } from '../src/lib/props/import';

const paths = Bun.argv.slice(2);
if (!paths.length) {
	throw new Error('Usage: bun scripts/prepare-props.ts <export.zip | export.obj export.mtl>');
}

const files = await Promise.all(paths.map(async (path) => ({
	name: path.split('/').at(-1)!,
	data: new Uint8Array(await Bun.file(path).arrayBuffer())
})));
const result = await importPropFiles(files, { upAxis: 'z', unitScale: 1 });
console.log(JSON.stringify({
	sourceName: result.sourceName,
	ignoredGroups: result.ignoredGroups,
	quantity: result.props.reduce((total, prop) => total + prop.quantity, 0),
	encodedCharacters: result.props.reduce((total, prop) => total + prop.data.length, 0),
	props: result.props.map(({ asset, data, quantity }) => ({ ...asset, quantity, encodedCharacters: data.length }))
}, null, 2));
