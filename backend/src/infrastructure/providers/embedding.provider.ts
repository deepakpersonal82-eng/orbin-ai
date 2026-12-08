export interface EmbeddingProvider {
  embed(text: string): Promise<number[]>;
  model(): string;
  dimensions(): number;
}
export class MockEmbeddingProvider implements EmbeddingProvider {
  model() {
    return 'mock-embedding-v1';
  }
  dimensions() {
    return 8;
  }
  async embed(text: string) {
    const vector = new Array(8).fill(0);
    for (let i = 0; i < text.length; i++) vector[i % 8] += text.charCodeAt(i) / 100000;
    return vector;
  }
}
export class OpenAiCompatibleEmbeddingProvider implements EmbeddingProvider {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly modelName: string,
    private readonly dimension: number,
  ) {}
  model() {
    return this.modelName;
  }
  dimensions() {
    return this.dimension;
  }
  async embed(text: string) {
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/embeddings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({ model: this.modelName, input: text }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Embedding provider failed: ${response.status}`);
      const json = (await response.json()) as any;
      const vector = json.data?.[0]?.embedding;
      if (!Array.isArray(vector) || vector.length !== this.dimension) throw new Error('Embedding provider returned an incompatible vector');
      return vector.map(Number);
    } finally {
      clearTimeout(timer);
    }
  }
}
export function createEmbeddingProvider(): EmbeddingProvider {
  if (
    process.env.EMBEDDING_PROVIDER === 'openai-compatible' &&
    process.env.EMBEDDING_API_KEY &&
    process.env.LLM_BASE_URL &&
    process.env.EMBEDDING_MODEL
  ) {
    return new OpenAiCompatibleEmbeddingProvider(
      process.env.LLM_BASE_URL,
      process.env.EMBEDDING_API_KEY,
      process.env.EMBEDDING_MODEL,
      Number(process.env.EMBEDDING_DIMENSIONS ?? 1536),
    );
  }
  return new MockEmbeddingProvider();
}
