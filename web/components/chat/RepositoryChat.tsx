"use client";

import { useState } from "react";

interface Citation {
  evidence_node_id?: string;
  node_id?: string;
  url: string | null;
  title: string | null;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
  confidence?: string;
}

interface RepositoryChatProps {
  repoId: string;
}

export default function RepositoryChat({ repoId }: RepositoryChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeCitation, setActiveCitation] = useState<Citation | null>(null);

  async function sendMessage(event: React.FormEvent) {
    event.preventDefault();
    if (!draft.trim()) {
      return;
    }

    const userMessage = draft.trim();
    setDraft("");
    setLoading(true);
    setError(null);
    setMessages((current) => [...current, { role: "user", content: userMessage }]);

    try {
      const response = await fetch(`/api/repos/${repoId}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, message: userMessage }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || "Unable to send message.");
      }

      const assistantMessage = payload.message as ChatMessage;
      setSessionId(payload.sessionId ?? sessionId);
      setMessages((current) => [...current, assistantMessage]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unexpected error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">Repository chat</h2>
          <p className="text-sm text-zinc-600">Ask questions about rationale, history, structure, or the repository at a glance.</p>
        </div>
      </div>

      <div className="space-y-3">
        {messages.map((message, index) => (
          <div key={`${message.role}-${index}`} className={`rounded-2xl p-4 ${message.role === "assistant" ? "bg-zinc-950 text-white" : "bg-zinc-100 text-zinc-900"}`}>
            <div className="mb-2 text-xs uppercase tracking-[0.2em] opacity-70">{message.role}</div>
            <div className="whitespace-pre-wrap text-sm leading-7">{message.content}</div>
            {message.role === "assistant" && message.citations && message.citations.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {message.citations.map((citation, citationIndex) => (
                  citation.url ? (
                    <a
                      key={`${citation.title ?? citation.evidence_node_id ?? citation.node_id ?? "citation"}-${citationIndex}`}
                      href={citation.url}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-full border border-white/30 bg-white/10 px-3 py-1 text-xs font-medium text-white underline-offset-2 hover:underline"
                    >
                      {citation.title ?? "Source"}
                    </a>
                  ) : (
                    <button
                      key={`${citation.title ?? citation.evidence_node_id ?? citation.node_id ?? "citation"}-${citationIndex}`}
                      type="button"
                      onClick={() => setActiveCitation(citation)}
                      className="rounded-full border border-white/30 bg-white/10 px-3 py-1 text-xs font-medium text-white"
                    >
                      {citation.title ?? "Source"}
                    </button>
                  )
                ))}
              </div>
            ) : null}
          </div>
        ))}

        {loading ? <div className="rounded-2xl bg-zinc-100 p-4 text-sm text-zinc-600">Thinking...</div> : null}
        {error ? <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div> : null}
      </div>

      {activeCitation ? (
        <div className="mt-4 rounded-2xl border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-700">
          <div className="font-semibold text-zinc-900">{activeCitation.title ?? "Source"}</div>
          {activeCitation.url ? (
            <a href={activeCitation.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex text-sm font-medium text-blue-700 underline">
              Open source
            </a>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={sendMessage} className="mt-6 flex gap-3">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Ask about rationale, history, or architecture"
          className="flex-1 rounded-2xl border border-zinc-300 px-4 py-3 text-sm text-zinc-900"
        />
        <button type="submit" className="rounded-2xl bg-zinc-900 px-4 py-3 text-sm font-semibold text-white">
          Send
        </button>
      </form>
    </div>
  );
}
