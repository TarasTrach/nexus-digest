export interface RuleVerdict {
  adScore: number;
  reason: string;
}

// SCOPE NOTE: these regex rules are a cheap LOCALE FAST PATH for the currently dominant
// UA/RU-language feeds (ads, live air-raid telemetry, daily round-ups). Channels in
// other languages/countries simply fall through to the language-neutral per-cluster
// LLM judge — adding a locale here is an optimization, never a correctness requirement,
// so new-country onboarding must not depend on extending these lists.

// Strong, unambiguous advertising/spam markers (UA/RU/EN). Match => decided as junk.
// The ad marker requires the HASHTAG or legal-disclosure form: the bare word
// "реклама" also appears in news ABOUT advertising (a YouTube takedown of Alabuga
// recruitment ads was falsely dropped on it).
const STRONG_AD_PATTERNS: { re: RegExp; reason: string }[] = [
  { re: /#реклам\p{L}*|на правах реклами|#ad\b|\berid[:=\s]/iu, reason: 'ad marker' },
  { re: /промокод|промо-?код|promo\s?code|по промокоду/i, reason: 'promo code' },
  { re: /партн[еёе]рськ|партн[еёе]рск|реферальн|referral/i, reason: 'referral/partner' },
  { re: /розіграш|розыгрыш|giveaway|кешбек|кэшбек/i, reason: 'giveaway/cashback' },
  // The bare "-NN%" marker also matches a numeric RANGE in price/inflation news
  // ("хліб подорожчає на 5-6%"): the negative lookbehind rejects a hyphen preceded by
  // a digit (i.e. a range), keeping only a leading discount "-20%".
  { re: /знижк[аиу]|скидк[аиу]|(?<!\d ?)-\d{1,3}\s?%|\bsale\b/i, reason: 'discount' },
  {
    re: /підписуйс|подписывайс|переходь за посиланн|переходи по ссылк|жми на кнопк|залетай|реєструйся|регистрируйся/i,
    reason: 'promo CTA',
  },
];

// News about fines/tariffs legitimately mentions "знижка" (e.g. a 50% discount for
// paying a fine early), and price/inflation news carries "%" figures — do not junk
// those on the discount marker alone.
const DISCOUNT_NEWS_CONTEXT = /штраф|тариф|податк|пільг|ціни|цін[аи]|подорожч|здешевш|інфляц|курс|вартіст|коштуватиме/i;

// Live air-raid / attack-tracking telemetry: moment-bound posts that are stale by the
// time a daily digest is read. They are the single largest noise source (a quarter of
// all embedded posts), waste scoring tokens as singleton clusters, and contaminate
// mass-event clusters as "bridges". Matched only on SHORT posts without outcome
// wording, so aftermath reports (casualties/damage) always survive.
const ALARM_MAX_LEN = 300;
// Consequence wording keeps a short post alive even when it matches an alarm shape:
// "пожеж" saved posts about substation fires that the alarm rule had eaten.
const OUTCOME_MARKERS =
  /наслідк|загибл|загинул|поранен|постраждал|пошкоджен|зруйнован|влучанн|уламк|пожеж|займанн|горить/i;
const ALARM_PATTERNS: { re: RegExp; reason: string }[] = [
  { re: /повітряна тривога|відбій тривоги|відбій загрози|🔴|🟢|#тривога|оголошено тривогу/i, reason: 'air-raid alert' },
  {
    re: /(шахед|бпла|дрон|ракет|ціл)\p{L}*[^\n]{0,50}(курс(ом)? (на|у бік)|у напрямку|в напрямку|пряму(є|ють)|рухаються|повз |через |тримайтесь укриттів)/iu,
    reason: 'live attack tracking',
  },
  {
    // Air-force shorthand without a motion verb: "🛵 БпЛА на Конотопщині", "🚀 КАБи
    // на Запоріжжя", "Група БпЛА на Миколаївщину", "Реактивний БпЛА→Запоріжжя",
    // "КАБи → на Донеччину" — the dominant live-feed format. A leading adjective
    // ("Група/Ударний/Реактивний/Швидкісний/ворожий") is tolerated. The connector is
    // either "на/над" (optionally after an arrow/dash) or a bare ARROW: the previous
    // shape required "на" even after "→", so "БпЛА→Запоріжжя" never matched and leaked.
    // A bare hyphen still needs "на/над" ("БпЛА-камікадзе" is not a route). Guarded
    // from armament/production news by the negative lookahead.
    re: /^[^\p{L}\n]{0,8}(?:(?:груп|ударн|реактивн|швидкісн|ворож)\p{L}*\s+){0,2}(?:бпла|шахед\p{L}*|каб(?:и|ів|ами)?|ракет[аи]|балістичн\p{L}*)\s*(?:[→>➡➔]{1,3}\s*(?:на|над)?|[-–—]{1,3}\s*(?:на|над)|\s+(?:на|над))\s*(?!озброєн|виробництв|експорт|навчан)\p{L}/imu,
    reason: 'live attack tracking',
  },
  { re: /швидкісна ціль|балістика (з|на|курсом)|загроза (застосування )?балістики/i, reason: 'live attack tracking' },
  // "пуски КАБ" added (leaked live); \b dropped — JS \b treats Cyrillic as non-word,
  // so "ракет\b" silently never matched a Cyrillic-then-space boundary.
  { re: /зліт (міг|mig|ту-|бортів)|борти в повітрі|активність (ворожої|тактичної) авіації|пуски?\s+(кр |крилатих|ракет|каб)/i, reason: 'live attack tracking' },
  // "У Сумах чути вибух(и)" — the city-report shape of live telemetry. The outcome
  // guard keeps aftermath posts ("після вибухів зникло світло" is long/has markers).
  { re: /чут(?:и|но)\s+(?:звуки?\s+)?вибух|лунають вибухи/i, reason: 'live attack tracking' },
  { re: /перебувайте в укриттях|не залишайте укритт|прямуйте в укриття|залишайтесь в укриттях/i, reason: 'shelter warning' },
];

// Multi-topic channel round-ups repeat stories that exist as standalone posts and act
// as semantic "bridges" that chain unrelated clusters together. Detected ONLY by
// explicit round-up headers: structural heuristics (bullet counting) were tried and
// falsely flagged ordinary single-story posts that use bullet lists (e.g. an aid
// package post enumerating recipient categories).
const WEEKDAY = "понеділка|вівторка|середи|четверга|п['’ʼ]ятниці|суботи|неділі";
const ROUNDUP_HEADER = new RegExp(
  'головні (новини|події) (дня|ранку|вечора|за день|доби|за ніч|\\d{1,2} [а-яіїє]+)|' +
    // "5 головних новин за день", "ТОП-5 головних новин" — a count-prefixed roundup.
    '\\d+\\s+головних\\s+нови[нх]|' +
    'підсумки (дня|доби|ночі|тижня)|' +
    // singular "підсумок дня/четверга" (the leaked "5 головних новин ... підсумок четверга").
    `підсумок (дня|доби|ночі|тижня|${WEEKDAY})|` +
    '#важливезадень|нічний дайджест|' +
    // "дайджест головних подій", "дайджест за 2 липня" in addition to дня/новин/доби.
    'дайджест (головних\\s+)?(дня|новин|доби|подій|за)|' +
    'коротко про (головне|день)|' +
    'головне (за день|за ніч|на цей час|станом на|від \\p{L}|за \\d{1,2})|' +
    '(ранкове|вечірнє) зведення новин|\\d+\\s+нови[нх] дня|' +
    'що відбувалося (за день|сьогодні|протягом дня)|' +
    // Daily General-Staff operational summaries and enemy-loss tallies — recurring
    // multi-item bulletins, not standalone stories (they also leaked as items).
    'оперативна (інформація|довідка) станом на|зведення генштабу|' +
    'втрати (ворога|противника|окупантів)[^\\n]{0,30}станом на',
  'iu',
);

export function isRoundup(text: string): boolean {
  return ROUNDUP_HEADER.test(text);
}

/**
 * Cheap deterministic pre-filter. Returns a decided verdict for obvious cases
 * (empty text, strong ad markers, link spam, live alarm telemetry, multi-topic
 * round-ups), or null to defer to the per-cluster LLM judge.
 */
export function classifyByRules(text: string): RuleVerdict | null {
  const t = text.trim();
  if (t.length === 0) {
    return { adScore: 1, reason: 'empty text (media without caption)' };
  }

  for (const p of STRONG_AD_PATTERNS) {
    if (p.re.test(t)) {
      if (p.reason === 'discount' && DISCOUNT_NEWS_CONTEXT.test(t)) continue;
      return { adScore: 0.95, reason: p.reason };
    }
  }

  const linkCount = (t.match(/https?:\/\/|t\.me\//gi) ?? []).length;
  if (linkCount >= 4) return { adScore: 0.85, reason: 'many links' };

  // Live telemetry: only short posts with no outcome wording.
  if (t.length <= ALARM_MAX_LEN && !OUTCOME_MARKERS.test(t)) {
    for (const p of ALARM_PATTERNS) {
      if (p.re.test(t)) return { adScore: 0.9, reason: p.reason };
    }
  }

  if (isRoundup(t)) return { adScore: 0.85, reason: 'multi-topic roundup' };

  return null;
}
