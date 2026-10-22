import { importPropFiles, type PropFile, type PropImportOptions } from './import';

interface ImportRequest {
	readonly files: readonly PropFile[];
	readonly options: PropImportOptions;
}

self.onmessage = async (event: MessageEvent<ImportRequest>) => {
	try {
		const result = await importPropFiles(event.data.files, event.data.options);
		self.postMessage({ result });
	} catch (error) {
		self.postMessage({ error: error instanceof Error ? error.message : 'The prop import failed.' });
	}
};
