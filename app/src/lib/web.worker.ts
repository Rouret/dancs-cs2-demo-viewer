// Analyse une démo avec le moteur Rust compilé en WebAssembly (src-tauri/src/web.rs).

// glob plutôt qu'import : l'app Windows se construit sans ce fichier (npm run engine:web).
const [wasmUrl] = Object.values(import.meta.glob<string>("./engine.wasm", { query: "?url", import: "default", eager: true }));

/** Types de messages, miroir de web.rs. */
const [PROGRESS, INFO, ROUND, ERROR] = [0, 1, 2, 3];

interface Engine {
  memory: WebAssembly.Memory;
  demo_alloc(len: number): number;
  demo_parse(ptr: number, len: number): void;
}
export type WebMessage =
  | { kind: "progress" | "info"; json: string }
  | { kind: "round"; frames: ArrayBuffer }
  | { kind: "error"; error: string }
  | { kind: "done" };

const post = (m: WebMessage, transfer: Transferable[] = []) => self.postMessage(m, { transfer });
const CHUNK = 1 << 24;

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  let x: Engine | undefined;
  let failed = false;
  const fail = (error: string) => {
    if (!failed) post({ kind: "error", error });
    failed = true;
  };
  const emit = (kind: number, ptr: number, len: number) => {
    const bytes = new Uint8Array(x!.memory.buffer, ptr >>> 0, len >>> 0);
    if (kind === ROUND) {
      const frames = bytes.slice().buffer;
      return post({ kind: "round", frames }, [frames]);
    }
    const text = new TextDecoder().decode(bytes);
    if (kind === ERROR) fail(text);
    else if (kind === PROGRESS || kind === INFO) post({ kind: kind === INFO ? "info" : "progress", json: text });
  };
  try {
    const source = await fetch(wasmUrl);
    if (!source.ok) throw new Error(`engine.wasm: HTTP ${source.status}`);
    const { instance } = await WebAssembly.instantiate(await source.arrayBuffer(), { env: { emit } });
    x = instance.exports as unknown as Engine;
    // un bloc WebAssembly ne dépasse pas 2 Go
    const ptr = file.size < 2 ** 31 ? x.demo_alloc(file.size) >>> 0 : 0;
    if (!ptr) return fail("webMemory");
    // copie par morceaux : la démo n'est jamais deux fois en mémoire
    for (let at = 0; at < file.size; at += CHUNK) {
      const part = await file.slice(at, at + CHUNK).arrayBuffer();
      new Uint8Array(x.memory.buffer).set(new Uint8Array(part), ptr + at);
    }
    x.demo_parse(ptr, file.size);
    if (!failed) post({ kind: "done" });
  } catch (e) {
    // Rust s'arrête sans message quand la mémoire manque ; une autre panique a déjà émis son erreur
    fail(e instanceof WebAssembly.RuntimeError || e instanceof RangeError ? "webMemory" : String(e));
  }
};
