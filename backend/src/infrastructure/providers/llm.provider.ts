import { ChatMessage, LlmProvider, LlmRequest, LlmResponse, MockLlmProvider, ToolCall } from '../../ai-engine/llm.provider';

/** Chat Completions API (OpenAI and compatible servers) with function calling. */
export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name = 'openai-compatible';
  readonly simulated = false;
  /** Some models reject `max_tokens` (they want `max_completion_tokens`) or any temperature but the default. */
  private useMaxCompletionTokens = false;
  private sendTemperature = true;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly modelName: string,
    private readonly timeoutMs: number,
    private readonly maxOutputTokens: number,
    private readonly retries = 1,
  ) {}

  async chat(request: LlmRequest): Promise<LlmResponse> {
    const messages = [...(request.system ? [{ role: 'system', content: request.system }] : []), ...request.messages.map(toWireMessage)];
    const tools = request.tools.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
          body: JSON.stringify({
            model: this.modelName,
            messages,
            ...(this.sendTemperature ? { temperature: 0 } : {}),
            ...(this.useMaxCompletionTokens ? { max_completion_tokens: this.maxOutputTokens } : { max_tokens: this.maxOutputTokens }),
            ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
          }),
          signal: controller.signal,
        });
      } catch (error) {
        clearTimeout(timer);
        // Network failure or timeout: worth one more try.
        if (attempt < this.retries) {
          await delay(backoff(attempt));
          continue;
        }
        throw new Error(`LLM provider request failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      try {
        if (response.ok) {
          const json = (await response.json()) as any;
          const message = json?.choices?.[0]?.message;
          if (!message) throw new Error('LLM provider returned no message');
          return { text: String(message.content ?? ''), language: request.language ?? 'en', toolCalls: parseToolCalls(message.tool_calls) };
        }
        const detail = (await response.text().catch(() => '')).slice(0, 500);
        if (response.status === 400 && this.adapt(detail)) {
          attempt--; // a parameter fix is not a retry
          continue;
        }
        if ((response.status === 429 || response.status >= 500) && attempt < this.retries) {
          const retryAfter = Number(response.headers.get('retry-after'));
          await delay(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 5000) : backoff(attempt));
          continue;
        }
        throw new Error(`LLM provider failed: ${response.status} ${detail.replace(/\s+/g, ' ')}`.trim());
      } finally {
        clearTimeout(timer);
      }
    }
  }

  /** Adjusts the request for a model that rejected a parameter. Returns false when there is nothing to adjust. */
  private adapt(errorBody: string): boolean {
    if (/max_tokens/.test(errorBody) && /max_completion_tokens/.test(errorBody) && !this.useMaxCompletionTokens) {
      this.useMaxCompletionTokens = true;
      return true;
    }
    if (/temperature/.test(errorBody) && this.sendTemperature) {
      this.sendTemperature = false;
      return true;
    }
    return false;
  }
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const backoff = (attempt: number) => 500 * 2 ** attempt;

function toWireMessage(message: ChatMessage) {
  if (message.role === 'tool') return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  if (message.role === 'assistant' && message.toolCalls?.length) {
    return {
      role: 'assistant',
      content: message.content || null,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      })),
    };
  }
  return { role: message.role, content: message.content };
}

/** Tool calls from the response; malformed arguments become `{}` so the tool reports what is missing. */
export function parseToolCalls(raw: unknown): ToolCall[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((call) => call?.function?.name)
    .map((call, index) => {
      let args: unknown;
      try {
        args = typeof call.function.arguments === 'string' ? JSON.parse(call.function.arguments || '{}') : (call.function.arguments ?? {});
      } catch {
        args = {};
      }
      return {
        id: String(call.id ?? `call_${index}`),
        name: String(call.function.name),
        arguments: args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {},
      };
    });
}

export function createLlmProvider(): LlmProvider {
  const env = process.env;
  if (env.LLM_PROVIDER === 'openai-compatible' && env.LLM_API_KEY && env.LLM_BASE_URL && env.LLM_MODEL) {
    return new OpenAiCompatibleProvider(
      env.LLM_BASE_URL,
      env.LLM_API_KEY,
      env.LLM_MODEL,
      Number(env.AI_REQUEST_TIMEOUT_MS ?? 30000),
      Number(env.AI_MAX_OUTPUT_TOKENS ?? 1000),
      Number(env.AI_PROVIDER_RETRIES ?? 1),
    );
  }
  // Also enforced by env validation; repeated here so no code path can serve scripted answers in production.
  if (env.NODE_ENV === 'production') throw new Error('A real LLM provider is required in production (LLM_PROVIDER=openai-compatible)');
  return new MockLlmProvider();
}
