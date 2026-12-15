/**
 * Pure helpers for extracting a Honda order number ("N° Orden") from OCR text.
 */

function scoreOrderCandidate(run: string, line: string): number {
  let score = 0;

  if (run.length === 6) {
    // Honda work orders in the reference forms are 6 digits.
    score += 100;
  } else if (run.length >= 4 && run.length <= 8) {
    score += 50 + run.length;
  } else if (run.length >= 3 && run.length <= 12) {
    score += 10 - Math.abs(run.length - 6) * 2;
  }

  if (run.length > 8) {
    score -= (run.length - 8) * 8;
  }

  // Prefer a run that is the only numeric content on its line, e.g. "N° Orden 872128".
  const lineDigits = line.replace(/\D/g, "");
  if (lineDigits === run) {
    score += 6;
  }

  return score;
}

/**
 * Extracts the most likely order number from raw OCR text.
 * Returns only digits, or an empty string when nothing plausible was found.
 */
export function parseOrderNumber(text: string): string {
  if (!text) return "";

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const candidates: { value: string; score: number }[] = [];

  for (const line of lines) {
    const runs = Array.from(line.matchAll(/\d+/g));
    for (const match of runs) {
      const run = match[0];
      if (run.length < 3 || run.length > 14) continue;
      candidates.push({ value: run, score: scoreOrderCandidate(run, line) });
    }

    // Join digit groups that are only separated by spaces/dashes/dots, e.g.
    // "872 128" or "872-128", which machine reading sometimes produces for a
    // single number split across whitespace.
    for (let i = 0; i < runs.length - 1; i++) {
      let joined = runs[i]![0];
      let endIndex = runs[i]!.index! + runs[i]![0].length;
      for (let j = i + 1; j < runs.length; j++) {
        const next = runs[j]!;
        const between = line.slice(endIndex, next.index!);
        if (!/^[\s.\-]+$/.test(between)) break;
        joined += next[0];
        endIndex = next.index! + next[0].length;
        if (joined.length > 8) break;
        if (joined.length >= 4) {
          candidates.push({
            value: joined,
            score: scoreOrderCandidate(joined, line) - 1,
          });
        }
      }
    }
  }

  if (candidates.length > 0) {
    candidates.sort(
      (a, b) => b.score - a.score || b.value.length - a.value.length,
    );
    const best = candidates[0]!.value;
    // Label noise ("N°") often leaks a leading zero into a 6-digit Honda
    // order number, producing 7 digits like "0872128".
    if (best.length === 7 && best.startsWith("0")) {
      return best.slice(1);
    }
    return best;
  }

  return "";
}
