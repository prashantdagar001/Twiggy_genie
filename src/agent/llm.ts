import OpenAI from 'openai';
import type { ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat/completions';
import { config } from '../config.ts';

export type Message = ChatCompletionMessageParam;
export type Tool = ChatCompletionTool;
export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export interface Reply {
  text: string;
  toolCalls: ToolCall[];
  usage: { input: number; output: number };
}
/** One model call. Text is reported as it arrives. Tests pass a scripted stand-in. */
export type Llm = (messages: Message[], tools: Tool[], onText: (delta: string) => void) => Promise<Reply>;

/** Any OpenAI-compatible provider: Gemini, Groq, OpenRouter and others. Returns undefined when no key is configured. */
export function createLlm(): Llm | undefined {
  const { apiKey, baseUrl, models } = config.llm;
  if (!apiKey || !models.length) return undefined;
  // Short, because a stuck or overloaded model should hand over to the next one while the user is still waiting.
  const client = new OpenAI({ apiKey, baseURL: baseUrl, timeout: 20_000 });
  /** Models that are rate limited or down, and when to try them first again. */
  const resting = new Map<string, number>();

  return async (messages, tools, onText) => {
    let lastError: unknown;
    const isResting = (model: string) => (resting.get(model) ?? 0) > Date.now();
    const order = [...models.filter((m) => !isResting(m)), ...models.filter(isResting)];
    for (const [i, model] of order.entries()) {
      const reply: Reply = { text: '', toolCalls: [], usage: { input: 0, output: 0 } };
      try {
        const stream = await client.chat.completions.create({
          model, messages, temperature: 0.2, stream: true, stream_options: { include_usage: true },
          ...(tools.length ? { tools } : {}),
        }, { maxRetries: i < order.length - 1 ? 0 : 2 });
        const slots = new Map<number, ToolCall>();
        for await (const chunk of stream) {
          if (chunk.usage) reply.usage = { input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens };
          const delta = chunk.choices[0]?.delta;
          if (delta?.content) {
            reply.text += delta.content;
            onText(delta.content);
          }
          for (const part of delta?.tool_calls ?? []) {
            const { index, function: fn, ...rest } = part;
            let call = slots.get(index);
            // Some providers send parallel calls under one index; a new id means a new call.
            if (!call || (part.id && call.id && part.id !== call.id)) {
              call = { id: part.id ?? `call_${reply.toolCalls.length}`, type: 'function', function: { name: '', arguments: '' } };
              slots.set(index, call);
              reply.toolCalls.push(call);
            }
            // Keeps provider extras: Gemini needs its thought signature sent back with the call.
            Object.assign(call, { ...rest, id: call.id, type: 'function' });
            call.function.name += fn?.name ?? '';
            call.function.arguments += fn?.arguments ?? '';
          }
        }
        return reply;
      } catch (error) {
        lastError = error;
        // Once the user has seen text, starting over with another model would repeat it.
        if (reply.text) break;
        resting.set(model, Date.now() + 30_000);
        console.warn(`Model ${model} failed, resting it for 30 s:`, String(error instanceof Error ? error.message : error).slice(0, 160));
      }
    }
    throw lastError;
  };
}
