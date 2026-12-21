import OpenAI from "openai";
import { compilePromptToAcousticOpenUI, estimateEquivalentJsonBytes } from "@/lib/acousticCompiler";
import { buildAcousticSystemPrompt } from "@/lib/acousticPrompt";
import { auditAcousticProgram } from "@/lib/modemSecurity";
import { ACOUSTIC_PRESETS } from "@/lib/payloads";

export const runtime = "nodejs";

function isAllowedOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  if (origin === "null") return false;
  let normalized: string;
  try {
    normalized = new URL(origin).origin;
  } catch {
    return false;
  }
  if (normalized !== origin) return false;

  const allowed = new Set<string>();
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host");
  if (host) {
    const fwdProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    if (fwdProto === "http" || fwdProto === "https") {
      allowed.add(`${fwdProto}://${host}`);
    } else {
      allowed.add(`http://${host}`);
      allowed.add(`https://${host}`);
    }
  }
  for (const entry of [process.env.NEXT_PUBLIC_SITE_URL, ...(process.env.ALLOWED_ORIGINS ?? "").split(",")]) {
    try {
      if (entry?.trim()) allowed.add(new URL(entry.trim()).origin);
    } catch {
      // Ignore malformed env entries instead of broadening access.
    }
  }
  return allowed.has(normalized);
}

export async function POST(req: Request) {
  if (!isAllowedOrigin(req)) {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    prompt?: string;
    chirpAction?: string;
    presetId?: string;
    llmApiKey?: string;
    llmProvider?: "openai" | "gemini" | "nebius" | "thesys";
  };

  const preset =
    ACOUSTIC_PRESETS.find((p) => p.id === body.presetId) ?? ACOUSTIC_PRESETS[0]!;

  const validProviders = new Set(["openai", "gemini", "nebius", "thesys"]);
  const provider =
    (typeof body.llmProvider === "string" && validProviders.has(body.llmProvider) ? body.llmProvider : "") ||
    (process.env.OPENAI_API_KEY
      ? "openai"
      : process.env.GEMINI_API_KEY
        ? "gemini"
        : process.env.NEBIUS_API_KEY
          ? "nebius"
          : process.env.THESYS_API_KEY
            ? "thesys"
            : "openai");

  const apiKey = (
    (typeof body.llmApiKey === "string" && body.llmApiKey.trim() ? body.llmApiKey : "") ||
    (provider === "gemini"
      ? process.env.GEMINI_API_KEY
      : provider === "nebius"
        ? process.env.NEBIUS_API_KEY
        : provider === "thesys"
          ? process.env.THESYS_API_KEY
          : process.env.OPENAI_API_KEY) ||
    ""
  ).trim();

  const boundedPrompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 2000) : "";
  const safeChirpAction = typeof body.chirpAction === "string" ? body.chirpAction.trim().slice(0, 120) : "";

  if (!apiKey) {
    if (boundedPrompt) {
      const compiled = compilePromptToAcousticOpenUI(boundedPrompt, preset);
      return Response.json({
        program: safeChirpAction ? compiled.followUpProgram : compiled.openuiProgram,
        followUpProgram: compiled.followUpProgram,
        equivalentJsonBytes: compiled.equivalentJsonBytes,
        mode: "zero-key-compiler",
      });
    }
    const program = safeChirpAction ? preset.chirpFollowUpProgram : preset.openuiProgram;
    return Response.json({
      program,
      followUpProgram: preset.chirpFollowUpProgram,
      equivalentJsonBytes: preset.equivalentJsonBytes,
      mode: "zero-key-preset",
    });
  }

  const client =
    provider === "gemini"
      ? new OpenAI({ apiKey, baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/" })
      : provider === "nebius"
        ? new OpenAI({ apiKey, baseURL: "https://api.tokenfactory.nebius.com/v1" })
        : provider === "thesys"
          ? new OpenAI({ apiKey, baseURL: "https://api.thesys.dev/v1/embed" })
          : new OpenAI({ apiKey });

  const model =
    provider === "gemini"
      ? "gemini-2.5-flash"
      : provider === "nebius"
        ? "deepseek-ai/DeepSeek-V4.1-Flash-1017"
        : provider === "thesys"
          ? "c1/openai/gpt-4.1-mini/v-20250617"
          : "gpt-4.1-mini";

  const userPrompt = safeChirpAction
    ? `The air-gapped receiver just chirped back acoustic action "${safeChirpAction}" in response to "${boundedPrompt || preset.title}". Generate the updated compact confirmation Deck.`
    : boundedPrompt || `Build an interactive acoustic UI for: ${preset.title}`;

  try {
    const completion = await client.chat.completions.create(
      {
        model,
        messages: [
          { role: "system", content: buildAcousticSystemPrompt() },
          { role: "user", content: userPrompt },
        ],
      },
      { timeout: 15_000, maxRetries: 1 },
    );

    const raw = completion.choices[0]?.message?.content?.trim() || "";
    const fencedMatch = raw.match(/```[\w-]*\s*\n([\s\S]*?)```/);
    const unfenced = (fencedMatch?.[1] ?? raw)
      .replace(/^```[\w-]*\s*\n?/i, "")
      .replace(/\n?```\s*$/i, "")
      .trim();
    const fallbackProgram = safeChirpAction ? preset.chirpFollowUpProgram : preset.openuiProgram;
    const candidate = /\bDeck\s*\(/.test(unfenced) ? unfenced : fallbackProgram;
    const audit = auditAcousticProgram(candidate);
    const program = audit.safe ? candidate : fallbackProgram;
    return Response.json({
      program,
      equivalentJsonBytes: estimateEquivalentJsonBytes(program),
      mode: audit.safe ? `live-${provider}` : "fallback-shield-blocked",
      ...(audit.safe ? {} : { warning: `Blocked untrusted component(s) from LLM response: ${audit.unknownComponents.join(", ")}` }),
    });
  } catch (err) {
    const compiled = boundedPrompt
      ? compilePromptToAcousticOpenUI(boundedPrompt, preset)
      : {
          openuiProgram: preset.openuiProgram,
          followUpProgram: preset.chirpFollowUpProgram,
          equivalentJsonBytes: preset.equivalentJsonBytes,
        };
    return Response.json({
      program: safeChirpAction ? compiled.followUpProgram : compiled.openuiProgram,
      followUpProgram: compiled.followUpProgram,
      equivalentJsonBytes: compiled.equivalentJsonBytes,
      mode: "fallback-zero-key",
      warning: err instanceof Error ? err.message : "LLM call failed; used zero-key acoustic compiler.",
    });
  }
}
