import { describe, expect, test } from 'bun:test';
import { CodexRpc } from './codex-rpc.js';

const FAKE_SERVER = `
let buffer = '';
for await (const chunk of Bun.stdin.stream()) {
 buffer += new TextDecoder().decode(chunk);
 let index;
 while ((index = buffer.indexOf('\\n')) >= 0) {
  const line = buffer.slice(0,index); buffer = buffer.slice(index+1);
  const message = JSON.parse(line);
  if (message.method === 'initialize') { console.log(JSON.stringify({id:message.id,result:{}})); }
  if (message.method === 'echo') { console.log(JSON.stringify({id:message.id,result:message.params})); }
  if (message.method === 'invalid') { console.log('{bad JSON'); }
  if (message.method === 'exit') { process.exit(1); }
  if (message.method === 'fail') { console.log(JSON.stringify({id:message.id,error:{code:401,message:'private-secret-do-not-forward'}})); }
  if (message.method === 'askShell') { console.log(JSON.stringify({id:'shell-1',method:'item/commandExecution/requestApproval',params:{}})); }
  if (message.id === 'shell-1') { console.log(JSON.stringify({method:'approvalResult',params:{denied:message.error?.code===-32601}})); }
 }
}`;

describe('Codex JSONL transport', () => {
	test('initializes and matches response ids', async () => {
		const rpc = new CodexRpc(process.execPath, ['-e', FAKE_SERVER], '/tmp');
		try {
			await rpc.initialize();
			expect(await rpc.request('echo', { value: 42 })).toEqual({ value: 42 });
		} finally { rpc.close(); }
	});

	test('fails closed for commands and approval requests', async () => {
		const rpc = new CodexRpc(process.execPath, ['-e', FAKE_SERVER], '/tmp');
		try {
			await rpc.initialize();
			const result = new Promise<unknown>((resolve) => rpc.onMessage((message) => { if (message.method === 'approvalResult') { resolve(message.params); } }));
			rpc.notify('askShell', {});
			expect(await result).toEqual({ denied: true });
		} finally { rpc.close(); }
	});

	test('bounds timeouts and sanitizes server error details', async () => {
		const rpc = new CodexRpc(process.execPath, ['-e', FAKE_SERVER], '/tmp');
		try {
			await rpc.initialize();
			await expect(rpc.request('noResponse', {}, 20)).rejects.toThrow('czasie');
			await expect(rpc.request('fail', {})).rejects.toThrow('Codex odrzucił żądanie');
		} finally { rpc.close(); }
	});

	for (const method of ['invalid', 'exit']) {
		test(`rejects pending calls on ${method}`, async () => {
			const rpc = new CodexRpc(process.execPath, ['-e', FAKE_SERVER], '/tmp');
			try {
				await rpc.initialize();
				await expect(rpc.request(method, {})).rejects.toThrow();
			} finally { rpc.close(); }
		});
	}
});
