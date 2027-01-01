import { GoogleGenAI } from "@google/genai";
import { config } from "../config.ts";

export interface StreamGenerationParams {
  systemInstruction: string;
  userPrompt: string;
  onDelta: (textChunk: string) => void;
  signal?: AbortSignal;
}

export interface AIProvider {
  readonly llmModel: string;
  readonly embeddingModel: string;
  embedTexts(texts: string[]): Promise<number[][]>;
  generateGroundedAnswer(systemInstruction: string, userPrompt: string): Promise<string>;
  generateJson<T>(systemInstruction: string, userPrompt: string, schema: Record<string, any>): Promise<T>;
  streamGroundedAnswer(params: StreamGenerationParams): Promise<string>;
}

let sharedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY || config.geminiApiKey;
  if (!apiKey) {
    throw new Error(
      "AI API key is not configured on the server. Set GEMINI_API_KEY in environment secrets."
    );
  }
  if (!sharedClient) {
    sharedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
  }
  return sharedClient;
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      const status = err?.status ?? err?.statusCode;
      const isTransient = status === 429 || (status >= 500 && status <= 504);
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      const delayMs = 350 * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

export class GeminiAIProvider implements AIProvider {
  readonly llmModel = config.llmModel;
  readonly embeddingModel = config.embeddingModel;

  async embedTexts(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const ai = getGeminiClient();

    const concurrency = 6;
    const allVectors: number[][] = new Array(texts.length);

    for (let i = 0; i < texts.length; i += concurrency) {
      const slice = texts.slice(i, i + concurrency);
      const batchVectors = await Promise.all(
        slice.map(async (text) => {
          const response = await withRetry(() =>
            ai.models.embedContent({
              model: this.embeddingModel,
              contents: text,
            })
          );
          const emb = response.embeddings?.[0];
          if (!emb?.values || emb.values.length === 0) {
            throw new Error("Embedding API returned an empty vector.");
          }
          return Array.from(emb.values);
        })
      );
      batchVectors.forEach((vec, offset) => {
        allVectors[i + offset] = vec;
      });
    }

    return allVectors;
  }

  async generateGroundedAnswer(systemInstruction: string, userPrompt: string): Promise<string> {
    const ai = getGeminiClient();
    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: this.llmModel,
        input: userPrompt,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: "low" },
        store: false,
      })
    );
    return (interaction.output_text || "").trim();
  }

  async generateJson<T>(
    systemInstruction: string,
    userPrompt: string,
    schema: Record<string, any>
  ): Promise<T> {
    const ai = getGeminiClient();
    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: this.llmModel,
        input: userPrompt,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: "low" },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema,
        },
        store: false,
      })
    );
    const raw = (interaction.output_text || "").trim();
    if (!raw) {
      throw new Error("Structured extraction returned an empty response.");
    }
    return JSON.parse(raw) as T;
  }

  async streamGroundedAnswer(params: StreamGenerationParams): Promise<string> {
    const ai = getGeminiClient();
    const stream = await ai.interactions.create({
      model: this.llmModel,
      input: params.userPrompt,
      system_instruction: params.systemInstruction,
      generation_config: { thinking_level: "low" },
      stream: true,
      store: false,
    });

    let fullText = "";
    for await (const event of stream) {
      if (params.signal?.aborted) break;
      if (event.event_type === "step.delta" && event.delta?.type === "text" && event.delta.text) {
        fullText += event.delta.text;
        params.onDelta(event.delta.text);
      }
    }
    return fullText.trim();
  }
}

let activeProvider: AIProvider = new GeminiAIProvider();

export function getAIProvider(): AIProvider {
  return activeProvider;
}

export function setAIProviderForTests(provider: AIProvider) {
  activeProvider = provider;
}
