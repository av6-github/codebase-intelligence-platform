declare module "openai" {
  class OpenAI {
    constructor(options?: {
      apiKey?: string;
      baseURL?: string;
    });
    chat: {
      completions: {
        create: (options: {
          model: string;
          messages: Array<{ role: string; content: string }>;
          response_format?: { type: string; json_schema?: object };
          temperature?: number;
          max_tokens?: number;
        }) => Promise<{
          choices: Array<{ message: { content: string | null } }>;
        }>;
      };
    };
    embeddings: {
      create: (options: unknown) => Promise<{ data: Array<{ embedding?: number[] }> }>;
    };
    responses: {
      create: (options: unknown) => Promise<{ output_text?: string }>;
    };
  }

  export default OpenAI;
}
