export function localTlsCertDirectory(): string
export function localEngineOrigin(): string
export function readLocalEndpoint(value: string, timeoutMs?: number): Promise<{ ok: boolean; text: string }>
