import { parseOrderNumber } from "./orderNumber";

/**
 * Removes the «N° Orden» label (and common OCR variants) from text.
 */
export function stripOrderLabel(text: string): string {
  return text
    .replace(/n\s*[°ºo]?\s*\.?\s*orden/gi, " ")
    .replace(/n[uú]mero\s+de\s+orden/gi, " ")
    .replace(/no\.?\s*orden/gi, " ")
    .replace(/orden\s*(?:n\s*[°ºo]?\s*\.?)?/gi, " ")
    .replace(/n\s*[°º]\s*\.?/gi, " ")
    .replace(/[°º]/g, " ")
    .replace(/^[\s:;.,|/-]+|[\s:;.,|/-]+$/g, "")
    .trim();
}

function extractDigits(text: string): string {
  if (!text) return "";
  const stripped = stripOrderLabel(text);
  const parsed = parseOrderNumber(stripped);
  if (parsed) return parsed;

  // Fallback for text where parsing rules were too strict (e.g. a 3-digit run
  // glued to words). Prefer the longest run, with 6 digits winning ties.
  const runs = (stripped.match(/\d+/g) ?? []).filter(
    (run) => run.length >= 3 && run.length <= 12,
  );
  if (runs.length === 0) return "";
  runs.sort((a, b) => {
    const score = (run: string) =>
      run.length === 6
        ? 1000
        : run.length >= 4 && run.length <= 8
          ? 100 + run.length
          : run.length;
    return score(b) - score(a);
  });
  const best = runs[0]!;
  return best.length === 7 && best.startsWith("0") ? best.slice(1) : best;
}

/**
 * Extracts the order number from recognized OCR text: removes the
 * «N° Orden» label programmatically and returns the best digit candidate.
 */
export function extractOrderNumberFromText(text: string): string {
  return extractDigits(text ?? "");
}
