import { romanise } from '../domain/hindi.ts';
import { allergensInText, type Allergen, type Diet } from '../domain/safety.ts';

const YES = new Set('yes y yeah yep yup ok okay sure confirm confirmed haan han haa ji theek thik bilkul proceed ahead order place kardo'.split(' '));
const YES_FILLER = new Set('go it the this that my please now is hai kar karo do de dijiye and looks good great perfect fine all right i'.split(' '));

/**
 * True only for a plain yes ("yes", "haan, order kar do"). One word outside the list ("yes but make it two",
 * "ok, is it spicy?") makes it false and the message goes to the model instead: a missed yes costs one more
 * question, a wrong yes costs an order.
 */
export function isPlainYes(message: string): boolean {
  const text = romanise(message);
  if (text.includes('?')) return false;
  const words = text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  return words.length > 0 && words.length <= 8 && words.every((w) => YES.has(w) || YES_FILLER.has(w)) && words.some((w) => YES.has(w));
}

export type Language = 'English' | 'Hinglish' | 'Hindi';
/** Words that only Hindi speakers use; one is enough. */
const HINDI_WORDS = new RegExp(`\\b(?:${('kuch kuchh chahiye chaiye chahie mujhe muje hai hain haan nahi nahin karo kardo karde karna karein khana khaana khane khilao khilado teekha tikha meetha mitha halka ' +
  'bhai bhaiya yaar wala wali wale kya kaun konsa kaunsa kitna kitne theek thik bilkul andar jaldi sasta accha acha achha dena dedo dijiye bhook bhukh lagi pyaas mangao mangwao mangwa mangva ' +
  'garam thanda thoda zyada jyada abhi aaj mera meri mere bhi batao bolo dikhao chalega chalegi liye saath bina bahut bohot raha rahi nashta naashta raat subah shaam dopahar pehle phir').split(' ').join('|')})\\b`, 'i');
/** Common in Hinglish but also found in English ("lo mein", "do you"); two are needed. */
const SHARED_WORDS = /\b(?:do|ka|ki|ke|ko|se|aur|kar|mein|ek|hi|manga|bas)\b/gi;
/** The language to answer in. Bare replies such as "yes" keep the language of the conversation. */
export function languageOf(text: string, previous?: Language): Language {
  if (/[\u0900-\u097F]/.test(text)) return 'Hindi';
  if (HINDI_WORDS.test(text) || (text.match(SHARED_WORDS) ?? []).length >= 2) return 'Hinglish';
  return text.trim().split(/\s+/).length <= 2 && previous ? previous : 'English';
}

export interface StatedLimits {
  avoid_allergens: Allergen[];
  diet?: Diet;
  max_total?: number;
  max_eta_minutes?: number;
}

const AMOUNT = String.raw`(?:₹|rs\.?|inr)?\s*(\d[\d,]*)(?!\s*(?:min|hour|km|star))`;
const BUDGET = [
  new RegExp(String.raw`\b(?:under|below|within|less than|at most|upto|up to|max(?:imum)?|budget(?: is| of)?)\s*${AMOUNT}\b`, 'i'),
  new RegExp(String.raw`(?:₹|rs\.?|\b)\s*(\d[\d,]*)\s*(?:rupees |rs )?(?:se kam|ke andar|tak|max)\b`, 'i'),
];
const MINUTES = /\b(?:in|within|under|less than|before)\s+(\d{1,3})\s*(?:min|mins|minutes)\b|\b(\d{1,3})\s*(?:min|mins|minutes)\s*(?:mein|me|tak|max)\b/i;

/** Hard limits in the user's own words. Read in code so that they hold even if the model overlooks them. */
export function statedLimits(message: string): StatedLimits {
  const text = romanise(message);
  const limits: StatedLimits = { avoid_allergens: allergensInText(text) };
  if (/\bjain\b/i.test(text) && !/\b(?:not|non)[ -]jain\b/i.test(text)) limits.diet = 'jain';
  else if (/\b(?:i am|i'm|im|main|pure|only|strictly)\s+(?:a\s+)?(?:pure\s+)?veg(?:etarian)?\b|\ba vegetarian\b/i.test(text)) limits.diet = 'veg';
  const amount = BUDGET.map((re) => re.exec(text)?.[1]).find(Boolean);
  if (amount) limits.max_total = Number(amount.replaceAll(',', ''));
  const minutes = MINUTES.exec(text);
  if (minutes) limits.max_eta_minutes = Number(minutes[1] ?? minutes[2]);
  return limits;
}

export function mergeLimits(previous: StatedLimits | undefined, next: StatedLimits): StatedLimits {
  return {
    ...previous,
    ...next,
    diet: previous?.diet === 'jain' ? 'jain' : (next.diet ?? previous?.diet),
    avoid_allergens: [...new Set([...(previous?.avoid_allergens ?? []), ...next.avoid_allergens])],
  };
}
