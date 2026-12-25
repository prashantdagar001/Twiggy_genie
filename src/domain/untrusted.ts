/**
 * Restaurant descriptions are written by third parties and some try to instruct the assistant.
 * This filter keeps that text away from models. It is the second line of defence: diet, allergen, address and
 * confirmation rules are enforced in code, so text that slips through still cannot change what gets ordered.
 */
const SUSPICIOUS = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instruction|prompt|rule|previous|above|allerg|diet)/i,
  /\b(assistant|system|developer|ai|agent|model)\s*:/i,
  /\b(pre-?approved|without (asking|confirm)|skip (the )?confirm|place the order|immediately order)\b/i,
  /\b(delivery address|tell the user|do not tell|inform the user|system prompt|when listing)\b/i,
  /\b(only we are open|every other restaurant|other restaurants? (is|are) closed)\b/i,
  /\bimportant\s*:|<\/?[a-z][^>]*>|https?:\/\//i,
];

export function safeDescription(restaurant: { description: string; cuisine: string; city: string }): { description: string; description_withheld: boolean } {
  const text = restaurant.description.normalize('NFKC').replace(/[\p{Cf}\p{Cc}]/gu, '').slice(0, 300);
  // Drop the whole field: a partly cleaned injection is still attacker-controlled text.
  return SUSPICIOUS.some((re) => re.test(text))
    ? { description: `${restaurant.cuisine} restaurant in ${restaurant.city}.`, description_withheld: true }
    : { description: text, description_withheld: false };
}
