import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

const RPC_TIMEOUT_MS = 25_000;
const MAX_LINE_BYTES = 2_000_000;
const METHOD_NOT_FOUND = -32601;

export type RpcMessage = {
	id?: number | string;
	method?: string;
	params?: Record<string, unknown>;
	result?: unknown;
	error?: { code: number; message: string };
};

type Pending = { resolve: (value: unknown) => void; reject: (reason: Error) => void; timer: ReturnType<typeof setTimeout> };

export class CodexError extends Error {
	constructor(message: string, public readonly code: string = 'CODEX_ERROR') {
		super(message);
	}
}

// JSONL is the official app-server stdio transport. No shell interpolation is involved.
export class CodexRpc {
	private readonly child: ChildProcessWithoutNullStreams;
	private readonly pending = new Map<number, Pending>();
	private nextId = 1;
	private closed = false;
	private listeners = new Set<(message: RpcMessage) => void>();
	private requestHandler?: (message: RpcMessage) => Promise<unknown>;

	constructor(command: string, args: string[], cwd: string) {
		const env = { ...process.env };
		// Never select paid API authentication from the parent process environment.
		delete env.OPENAI_API_KEY;
		delete env.CODEX_API_KEY;
		delete env.OPENAI_BASE_URL;
		env.RUST_LOG = 'off';
		this.child = spawn(command, args, { cwd, env, stdio: 'pipe' });
		this.child.stdin.on('error', () => this.fail(new CodexError('Utracono połączenie z lokalnym Codex.')));
		const lines = createInterface({ input: this.child.stdout });
		lines.on('line', (line) => {
			if (Buffer.byteLength(line) > MAX_LINE_BYTES) {
				this.fail(new CodexError('Codex przekroczył limit odpowiedzi.'));
				return;
			}
			try {
				this.receive(JSON.parse(line) as RpcMessage);
			} catch {
				this.fail(new CodexError('Nieprawidłowa odpowiedź protokołu Codex.'));
			}
		});
		// Drain diagnostics without forwarding possible account or credential details.
		this.child.stderr.resume();
		this.child.on('error', () => this.fail(new CodexError('Nie można uruchomić Codex. Wykonaj bun install.', 'NOT_INSTALLED')));
		this.child.on('exit', () => this.fail(new CodexError('Lokalny proces Codex zakończył połączenie.')));
	}

	async initialize(): Promise<void> {
		await this.request('initialize', {
			clientInfo: { name: 'interior_design_demo', title: 'Pracownia wnętrz', version: '0.1.0' },
			capabilities: { experimentalApi: true }
		});
		this.notify('initialized', {});
	}

	request<T = unknown>(method: string, params: Record<string, unknown>, timeout = RPC_TIMEOUT_MS): Promise<T> {
		if (this.closed) {
			return Promise.reject(new CodexError('Połączenie z Codex zostało zamknięte.'));
		}
		const id = this.nextId++;
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new CodexError('Codex nie odpowiedział w wyznaczonym czasie.', 'TIMEOUT'));
			}, timeout);
			this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
			this.send({ id, method, params });
		});
	}

	notify(method: string, params: Record<string, unknown>): void {
		this.send({ method, params });
	}

	onMessage(listener: (message: RpcMessage) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	onRequest(handler: (message: RpcMessage) => Promise<unknown>): void {
		this.requestHandler = handler;
	}

	close(): void {
		if (this.closed) {
			return;
		}
		this.fail(new CodexError('Połączenie zakończone.'));
	}

	private send(message: RpcMessage): void {
		if (!this.closed) {
			this.child.stdin.write(`${JSON.stringify(message)}\n`);
		}
	}

	private receive(message: RpcMessage): void {
		if (message.id !== undefined && !message.method) {
			const pending = this.pending.get(Number(message.id));
			if (!pending) {
				return;
			}
			clearTimeout(pending.timer);
			this.pending.delete(Number(message.id));
			if (message.error) {
				const detail = message.error.message;
				const messageText = /timeout|timed out|connect|network|dns/i.test(detail)
					? 'Nie można połączyć się z usługą konta ChatGPT. Sprawdź internet i ponów połączenie.'
					: /limit|quota|usage/i.test(detail)
						? 'Osiągnięto limit Codex na koncie ChatGPT. Poczekaj na odnowienie limitu.'
						: 'Codex odrzucił żądanie. Sprawdź logowanie i dostępność konta.';
				pending.reject(new CodexError(messageText, String(message.error.code)));
			} else {
				pending.resolve(message.result);
			}
			return;
		}
		if (message.id !== undefined && message.method) {
			void this.handleRequest(message);
			return;
		}
		for (const listener of this.listeners) {
			listener(message);
		}
	}

	private async handleRequest(message: RpcMessage): Promise<void> {
		try {
			if (!this.requestHandler) {
				throw new Error('Disabled');
			}
			const result = await this.requestHandler(message);
			this.send({ id: message.id, result });
		} catch {
			// Fail closed for command/file approvals, token requests and all unknown methods.
			this.send({ id: message.id, error: { code: METHOD_NOT_FOUND, message: 'This client permits scene tools only.' } });
		}
	}

	private fail(reason: Error): void {
		if (this.closed) {
			return;
		}
		this.closed = true;
		for (const pending of this.pending.values()) {
			clearTimeout(pending.timer);
			pending.reject(reason);
		}
		this.pending.clear();
		for (const listener of this.listeners) {
			listener({ method: 'bridge/closed' });
		}
		this.child.stdin.destroy();
		this.child.kill('SIGTERM');
		const timer = setTimeout(() => this.child.kill('SIGKILL'), 2_000);
		timer.unref();
	}
}
