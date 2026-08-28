/**
 * Thin, swappable Claude API wrapper.
 * All business logic lives in the callers; this file only handles transport.
 *
 * • Haiku 4.5 — fast and cheap, right for high-frequency lead ops
 * • 15 s timeout  (overridable per call)
 * • 1 automatic retry with 1 s delay — handles transient 529/503s
 */
import Anthropic from "@anthropic-ai/sdk";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

const MODEL = "claude-haiku-4-5-20251001";
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TOKENS = 512;

// One client per process — safe to share across concurrent calls.
let _client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  return (_client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }));
}

export interface CallOptions {
  timeoutMs?: number;
}

/**
 * Call Claude with a system prompt + user content, return the text response.
 * Throws on unrecoverable error so callers (via pg-boss) can retry the job.
 */
export async function callClaude(
  systemPrompt: string,
  userContent: string,
  { timeoutMs = DEFAULT_TIMEOUT_MS }: CallOptions = {}
): Promise<string> {
  let lastErr: unknown;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await withTimeout((signal) => invoke(systemPrompt, userContent, signal), timeoutMs);
    } catch (err) {
      lastErr = err;
      logger.warn({ attempt, err: String(err) }, "llmClient: call failed");
      if (attempt === 1) await sleep(1_000);
    }
  }

  throw lastErr;
}

async function invoke(system: string, user: string, signal?: AbortSignal): Promise<string> {
  // The signal is what makes the timeout mean something. Without it, racing the
  // promise against a timer only stopped US waiting — the request kept running to
  // completion on Anthropic's side and was billed in full, and then the retry
  // above sent a SECOND one. Every timeout cost two calls and produced no answer.
  const res = await getClient().messages.create(
    {
      model:      MODEL,
      max_tokens: MAX_TOKENS,
      system,
      messages: [{ role: "user", content: user }],
    },
    { signal },
  );
  const block = res.content[0];
  if (block.type !== "text") throw new Error("Claude returned a non-text block");
  return block.text;
}

/**
 * Run one LLM call with a deadline, ABORTING it when the deadline passes.
 *
 * `run` receives the signal and must hand it to the SDK; otherwise this degrades
 * back into "stop waiting, keep paying".
 */
function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      controller.abort();
      reject(new Error(`LLM call timed out after ${ms} ms`));
    }, ms);
    run(controller.signal).then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
