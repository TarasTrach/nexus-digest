export interface RuleVerdict {
  adScore: number;
  reason: string;
}

// Strong, unambiguous advertising/spam markers (UA/RU/EN). Match => decided as junk.
const STRONG_AD_PATTERNS: { re: RegExp; reason: string }[] = [
  { re: /#?реклам[аи]|на правах реклами|#ad\b|\berid[:=\s]/i, reason: 'ad marker' },
  { re: /промокод|промо-?код|promo\s?code|по промокоду/i, reason: 'promo code' },
  { re: /партн[еёе]рськ|партн[еёе]рск|реферальн|referral/i, reason: 'referral/partner' },
  { re: /розіграш|розыгрыш|giveaway|кешбек|кэшбек/i, reason: 'giveaway/cashback' },
  { re: /знижк[аиу]|скидк[аиу]|-\d{1,3}\s?%|\bsale\b/i, reason: 'discount' },
  {
    re: /підписуйс|подписывайс|переходь за посиланн|переходи по ссылк|жми на кнопк|залетай|реєструйся|регистрируйся/i,
    reason: 'promo CTA',
  },
];

/**
 * Cheap deterministic pre-filter. Returns a decided verdict for obvious cases
 * (empty text, strong ad markers, link spam), or null to defer to the LLM.
 */
export function classifyByRules(text: string): RuleVerdict | null {
  const t = text.trim();
  if (t.length === 0) {
    return { adScore: 1, reason: 'empty text (media without caption)' };
  }

  for (const p of STRONG_AD_PATTERNS) {
    if (p.re.test(t)) return { adScore: 0.95, reason: p.reason };
  }

  const linkCount = (t.match(/https?:\/\/|t\.me\//gi) ?? []).length;
  if (linkCount >= 4) return { adScore: 0.85, reason: 'many links' };

  return null;
}
