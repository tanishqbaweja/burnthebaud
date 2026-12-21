import type { AcousticPreset } from "./payloads";

/**
 * Deterministic zero-key compiler converting any free-form prompt into an ultra-compact
 * OpenUI Lang 1.0 Deck tailored to the prompt's numbers, alert severity, and action verbs.
 */
export function compilePromptToAcousticOpenUI(
  prompt: string,
  fallback: AcousticPreset,
): { openuiProgram: string; equivalentJsonBytes: number; followUpProgram: string } {
  const clean = prompt.trim();
  if (!clean) {
    return {
      openuiProgram: fallback.openuiProgram,
      equivalentJsonBytes: fallback.equivalentJsonBytes,
      followUpProgram: fallback.chirpFollowUpProgram,
    };
  }

  const titleWords = clean
    .replace(/[^A-Za-z0-9, %$.:/_-]/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join(" ");
  const title = titleWords ? `${titleWords} · SoundLink` : fallback.title;

  const isCritical = /\b(?:critical|down|alert|outage|overheat|error|spike|fail|alarm|emergency)\b/i.test(clean);
  const isInfo = !isCritical && /\b(?:info|status|update|brief|note|summary|check|schedule|notice)\b/i.test(clean);
  const bannerLevel = isCritical ? "critical" : isInfo ? "info" : "ok";
  const bannerMsg = clean.replace(/\s+/g, " ").slice(0, 52);

  // Extract up to 3 metrics from standalone number tokens (avoid splitting identifiers like "v2" or "P1")
  const LABEL_STOPWORDS = new Set([
    "and", "are", "at", "by", "down", "for", "from", "in", "is", "of",
    "on", "or", "over", "per", "the", "to", "under", "up", "was", "with",
  ]);
  const pairs: Array<{ label: string; value: string; num: number }> = [];
  const regex = /(?:([A-Za-z]{2,12})\s*[:=]?\s*)?(?<![A-Za-z0-9])(\$?\d+(?:,\d{3})*(?:\.\d+)?(?:%|ms|s|gb|mb|c|f|k|bps)?)(?![A-Za-z0-9])/gi;
  for (const m of clean.matchAll(regex)) {
    const rawNum = m[2];
    if (!rawNum) continue;
    const rawLabel = m[1] || "";
    const lbl = (LABEL_STOPWORDS.has(rawLabel.toLowerCase()) ? `SIG-${pairs.length + 1}` : rawLabel || `SIG-${pairs.length + 1}`).slice(0, 10);
    const parsedNum = Number(rawNum.replace(/[^0-9.]/g, ""));
    if (Number.isFinite(parsedNum)) {
      pairs.push({ label: lbl.toUpperCase(), value: rawNum, num: parsedNum });
    }
    if (pairs.length >= 3) break;
  }

  while (pairs.length < 2) {
    pairs.push({
      label: pairs.length === 0 ? "LINK" : "CRC-16",
      value: pairs.length === 0 ? "143 bps" : "VALID",
      num: pairs.length === 0 ? 143 : 100,
    });
  }

  const metricCalls = pairs.map((p, idx) => `Metric(${JSON.stringify(p.label)}, ${JSON.stringify(p.value)}, "${idx === 0 ? "live" : "audio"}")`);
  const labels = pairs.map((p) => JSON.stringify(p.label.slice(0, 8)));
  const vals = pairs.map((p) => Math.max(1, Math.min(999, Math.round(p.num))));

  const verbMatch = clean.match(/\b(restart|deploy|rollback|confirm|launch|abort|vote|approve|purge|reset|ack)\b/i);
  const actionVerb = verbMatch ? verbMatch[1]!.toUpperCase() : "CONFIRM";
  const actionLabel = `Chirp ${actionVerb[0] + actionVerb.slice(1).toLowerCase()}`;

  const openuiProgram = [
    `root = Deck(${JSON.stringify(title)}, "Compiled zero-key for 4-FSK sound wave", [b, kpis, chart, btn])`,
    `b = Banner(${JSON.stringify(bannerLevel)}, ${JSON.stringify(bannerMsg)})`,
    `kpis = Row([${metricCalls.join(", ")}])`,
    `chart = Bar("Audio Telemetry", [${labels.join(", ")}], [${vals.join(", ")}])`,
    `btn = ChirpBtn(${JSON.stringify(actionLabel)}, ${JSON.stringify(actionVerb)}, ${JSON.stringify(isCritical ? "danger" : "primary")})`,
  ].join("\n");

  const followUpProgram = [
    `root = Deck(${JSON.stringify(`${actionVerb} · Verified via Sound`)}, "Chirp-back packet passed CRC-16", [b, kpis])`,
    `b = Banner("ok", ${JSON.stringify(`Executed acoustic command "${actionVerb}" for ${titleWords || "deck"}`)})`,
    `kpis = Row([Metric("Ack Action", ${JSON.stringify(actionVerb)}, "sound"), Metric("Status", "LOCKED", "0 CRC err")])`,
  ].join("\n");

  return {
    openuiProgram,
    equivalentJsonBytes: estimateEquivalentJsonBytes(openuiProgram),
    followUpProgram,
  };
}

/**
 * Estimate equivalent verbose JSON UI schema bytes for any OpenUI Lang program
 * so the Baud-Rate Race stays accurate even for custom LLM or compiled payloads.
 */
export function estimateEquivalentJsonBytes(openuiProgram: string): number {
  const lines = openuiProgram
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//") && !l.startsWith("#"));
  const astNodes = lines.map((line) => {
    const m = line.match(/^(\$?[A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\((.*)\)$/);
    if (!m) return { raw: line };
    return { id: m[1], type: m[2], props: { arguments: m[3] } };
  });
  return new TextEncoder().encode(JSON.stringify({ schemaVersion: "1.0", root: "root", components: astNodes }, null, 2)).length;
}
