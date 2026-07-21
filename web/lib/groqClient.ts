// web/lib/groqClient.ts
// Groq API is OpenAI-compatible — reuse the openai npm package with a different baseURL
import "server-only";

import OpenAI from "openai";

const groq = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
});

export const GROQ_CHAT_MODEL = process.env.GROQ_CHAT_MODEL || "llama-3.1-8b-instant";

export async function callGroqStructured(
  systemPrompt: string,
  userMessage: string,
) {
  const response = await groq.chat.completions.create({
    model: GROQ_CHAT_MODEL,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage },
    ],
    response_format: { type: "json_object" },
    temperature: 0.1,
    max_tokens: 1024,
  });
  return JSON.parse(response.choices[0].message.content || "{}");
}
