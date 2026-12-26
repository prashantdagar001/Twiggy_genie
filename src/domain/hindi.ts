/**
 * Hindi words the app's own rules must understand, in the Latin spelling those rules use. Speech recognition writes
 * spoken Hindi in Devanagari, so without this a spoken allergy or "हाँ" would be invisible to them.
 */
const WORDS = `
हां haan|हा haan|जी ji|यस yes|ओके ok|ठीक theek|है hai|हैं hain|हूं hoon|बिल्कुल bilkul|बिलकुल bilkul|कर kar|करो karo|करना karna|दीजिए dijiye|दे de|कन्फर्म confirm|ऑर्डर order|आर्डर order|प्लीज please
नहीं nahi|नही nahi|ना na|न na|मत mat|बिना bina|के ke|से se|का ka|की ki|को ko|में mein|मे mein|और aur|मुझे mujhe|मैं main|मेरी meri|चाहिए chahiye|चलेगा chalega|चलेगी chalegi|खाता khata|खाती khati|डालना dalna|डालो dalo
अंदर andar|कम kam|तक tak|मिनट min|रुपये rupees|रुपए rupees|रुपया rupees|शुद्ध pure|शाकाहारी vegetarian|वेज veg|जैन jain|कैंसिल cancel|रद्द radd|इग्नोर ignore|भूल bhool|छोड़ chhod|थोड़ा thoda|थोड़ी thodi
एलर्जी allergy|एलर्जिक allergic|मूंगफली peanut|मुंगफली peanut|पीनट peanut|नट्स nuts|काजू kaju|बादाम badam|अखरोट walnut|पिस्ता pista|दूध milk|दही dahi|पनीर paneer|चीज cheese|बटर butter|मक्खन butter|डेयरी dairy
अंडा egg|अंडे egg|अंडों egg|एग egg|ग्लूटेन gluten|गेहूं wheat|मैदा maida|सोया soya|सॉय soy|झींगा prawn|झींगे prawn|प्रॉन prawn|केकड़ा crab
तीखा teekha|मीठा meetha|हल्का halka|गरम garam|खाना khana|कुछ kuch|भैया bhaiya|डोसा dosa|मसाला masala|मैसूर mysore|बिरयानी biryani|इडली idli|सांभर sambar|चिकन chicken|मटन mutton|थाली thali|वड़ा vada|पाव pav|भाजी bhaji|पराठा paratha|खिचड़ी khichdi|नूडल्स noodles|चाट chaat|मछली fish|पानी pani|पूरी puri|गुलाब gulab|जामुन jamun|रसमलाई rasmalai|कढ़ाई kadai|दाल dal|मखनी makhani|सलाद salad`;

/** Spelling variants of the same word: nasal marks and the dot under ड़, ज़ and others. */
const plain = (word: string) => word.normalize('NFD').replace(/\u093C/g, '').replace(/\u0901/g, '\u0902').normalize('NFC');
const LATIN = new Map(WORDS.trim().split(/[|\n]/).map((pair) => {
  const [hindi, latin] = pair.split(' ');
  return [plain(hindi!), latin!] as const;
}));

/** Known Hindi words in Latin letters; unknown ones are left as they are. */
export function romanise(text: string): string {
  if (!/[\u0900-\u097F]/.test(text)) return text;
  return text
    .replace(/[\u0966-\u096F]/g, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .replace(/।/g, '.')
    // After a verb "दो" means "do it"; anywhere else it is the number two, which must never pass as part of a yes.
    .replace(/(कर|दे)(\s+)दो(?![\u0900-\u097F])/g, '$1$2do').replace(/(?<![\u0900-\u097F])दो(?![\u0900-\u097F])/g, 'two')
    .replace(/[\u0900-\u097F]+/g, (word) => LATIN.get(plain(word)) ?? word);
}
