// web/lib/embeddings.ts
// IMPORTANT: This MUST produce identical vectors to Track A's ingestion/src/local_embeddings.py
// MODEL: sentence-transformers/all-MiniLM-L6-v2
// OUTPUT: 384-dim raw, zero-padded to 1536-dim
//
// Uses @xenova/transformers (WASM-backed, runs in Node.js)
// NOTE: Xenova/all-MiniLM-L6-v2 may produce slightly different outputs than the Python
// sentence-transformers/all-MiniLM-L6-v2 due to quantization. If vectors don't match,
// use a Python sidecar that wraps Track A's local_embeddings.py.

let embedder: unknown = null;

export async function embedTexts(texts: string[]): Promise<number[][]> {
  // Dynamic import so the WASM module only loads server-side
  const { pipeline } = await import("@xenova/transformers");

  if (!embedder) {
    embedder = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2");
  }

  const model = embedder as {
    (text: string, options: { pooling: string; normalize: boolean }): Promise<{ data: Float32Array }>;
  };

  const results: number[][] = [];
  for (const text of texts) {
    const output = await model(text, { pooling: "mean", normalize: true });
    // output.data is Float32Array of length 384
    const vec = Array.from(output.data).map(Number);
    // Zero-pad to 1536
    while (vec.length < 1536) {
      vec.push(0.0);
    }
    results.push(vec);
  }
  return results;
}

export async function embedText(text: string): Promise<number[]> {
  return (await embedTexts([text]))[0];
}
