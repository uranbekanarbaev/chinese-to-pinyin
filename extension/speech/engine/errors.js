export class SpeechEngineError extends Error {
    code;
    detail;
    constructor(code, message, detail) { super(message); this.name = 'SpeechEngineError'; this.code = code; this.detail = detail; }
}
export function abortError() { const e = new Error('Aborted'); e.name = 'AbortError'; return e; }
export function isAbort(e) { return !!e && e.name === 'AbortError'; }
