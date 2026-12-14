// Deterministic word-boundary-safe refusal / opt-out detector for English, Banglish & Bangla Unicode.
// Designed to prevent substring false positives (e.g., "apnar", "china", "know", "আপনার").

const EN_OPT_OUT_RE =
  /\b(no|nope|not interested|cancel|stop|unsubscribe|no thanks|no need|don'?t message|do not message|don'?t want|spam|block)\b/i;

const BANGLISH_OPT_OUT_RE =
  /\b(na|nah|lagbe\s*na|lagbena|dorkar\s*(nai|nei)|order\s*korbo\s*na|order\s*korbona|kinbo\s*na|kinbona|nibo\s*na|nibona|nite\s*chai\s*na|chai\s*na|chaina|bad\s*den|baad\s*den|bondho\s*koren|(ar\s*)?(msg|message)\s*(diben|korben)\s*na)\b/i;

const BANGLA_OPT_OUT_RE =
  /(^|\s)(না|লাগবে\s*না|দরকার\s*(নাই|নেই)|অর্ডার\s*করব[ো]?\s*না|কিনব[ো]?\s*না|নিব[ো]?\s*না|নিতে\s*চাই\s*না|চাই\s*না|বাদ\s*দেন|বন্ধ\s*করেন|(আর\s*)?মেসেজ\s*(দিবেন|করবেন)\s*না)(\s|[।!?.,]|$)/;

export interface OptOutMatch {
  matched: boolean;
  layer?: "english" | "banglish" | "bangla";
  trigger?: string;
}

export function detectDeterministicOptOut(text: string | null | undefined): OptOutMatch {
  if (!text) return { matched: false };
  const normalized = text.trim();
  if (!normalized) return { matched: false };

  const en = normalized.match(EN_OPT_OUT_RE);
  if (en) return { matched: true, layer: "english", trigger: en[0] };

  const banglish = normalized.match(BANGLISH_OPT_OUT_RE);
  if (banglish) return { matched: true, layer: "banglish", trigger: banglish[0] };

  const bangla = normalized.match(BANGLA_OPT_OUT_RE);
  if (bangla) return { matched: true, layer: "bangla", trigger: bangla[2] ?? bangla[0].trim() };

  return { matched: false };
}

export const EXCLUDED_FOLLOWUP_STATUSES = [
  "ordered",
  "converted",
  "not_interested",
  "not_potential",
] as const;

export type DaysAgoBucket = "all" | "24h" | "day_2" | "day_4" | "day_5_6" | "all_7d";

/**
 * Compute UTC ISO bounds on `last_interaction` for a given idle day bucket or custom idle-hour range.
 * - gte: oldest allowed `last_interaction` (now - maxHoursIdle)
 * - lte: newest allowed `last_interaction` (now - minHoursIdle)
 */
export function computeIdleWindowBounds(
  bucket?: string | null,
  minHoursIdle?: number | null,
  maxHoursIdle?: number | null,
  nowMs: number = Date.now(),
): { gte?: string; lte?: string } {
  const HOUR = 3600 * 1000;
  let minH: number | undefined;
  let maxH: number | undefined;

  switch (bucket) {
    case "24h":
      minH = 0;
      maxH = 24;
      break;
    case "day_2":
      minH = 36;
      maxH = 60;
      break;
    case "day_4":
      minH = 84;
      maxH = 108;
      break;
    case "day_5_6":
      minH = 120;
      maxH = 160; // 8h safety buffer before 168h Meta 7-day ad window cutoff
      break;
    case "all_7d":
      minH = 0;
      maxH = 168;
      break;
    default:
      break;
  }

  if (typeof minHoursIdle === "number" && Number.isFinite(minHoursIdle) && minHoursIdle >= 0) {
    minH = minHoursIdle;
  }
  if (typeof maxHoursIdle === "number" && Number.isFinite(maxHoursIdle) && maxHoursIdle > 0) {
    maxH = maxHoursIdle;
  }

  const out: { gte?: string; lte?: string } = {};
  if (typeof maxH === "number") {
    out.gte = new Date(nowMs - maxH * HOUR).toISOString();
  }
  if (typeof minH === "number" && minH > 0) {
    out.lte = new Date(nowMs - minH * HOUR).toISOString();
  }
  return out;
}
