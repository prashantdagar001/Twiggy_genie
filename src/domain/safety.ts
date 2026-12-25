import { DomainError } from './errors.ts';

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export const ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'] as const;
export type Allergen = (typeof ALLERGENS)[number];

export interface DishFacts {
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
}

export interface Limits {
  diets: Diet[];
  allergens: Allergen[];
}

const SYNONYMS: Record<string, Allergen[]> = {
  nut: ['peanut', 'tree_nut'],
  peanut: ['peanut'], groundnut: ['peanut'], moongphali: ['peanut'], mungfali: ['peanut'],
  'tree nut': ['tree_nut'], cashew: ['tree_nut'], kaju: ['tree_nut'], almond: ['tree_nut'], badam: ['tree_nut'],
  walnut: ['tree_nut'], pistachio: ['tree_nut'], pista: ['tree_nut'], hazelnut: ['tree_nut'],
  dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'], paneer: ['dairy'], cheese: ['dairy'], butter: ['dairy'], doodh: ['dairy'],
  egg: ['egg'], anda: ['egg'],
  gluten: ['gluten'], wheat: ['gluten'], maida: ['gluten'],
  soy: ['soy'], soya: ['soy'], soybean: ['soy'],
  shellfish: ['shellfish'], prawn: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'], lobster: ['shellfish'],
};

const lookup = (word: string) => {
  const key = word.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return SYNONYMS[key] ?? SYNONYMS[key.replace(/s$/, '')];
};

/** Maps everyday names to dataset allergens. An unknown name is an error: silently dropping an allergy is unsafe. */
export function normaliseAllergens(names: readonly string[]): Allergen[] {
  const found = new Set<Allergen>();
  for (const name of names) {
    const match = lookup(name);
    if (!match) {
      throw new DomainError('UNKNOWN_ALLERGEN', `Twiggy has no allergen data for "${name}", so it cannot keep the user safe from it. Known allergens: ${ALLERGENS.join(', ')}.`, { allergen: name }, 400);
    }
    match.forEach((a) => found.add(a));
  }
  return [...found].sort();
}

const ITEM = Object.keys(SYNONYMS).sort((a, b) => b.length - a.length).map((s) => s.replace(' ', '[ _-]')).join('|');
const LIST = `(?:${ITEM})s?(?:\\s*(?:,|and|or|&|/)\\s*(?:no\\s+)?(?:${ITEM})s?)*`;
const ALLERGY_PHRASES = [
  new RegExp(`\\b(?:no|without|avoid|bina|allergic to|allergy to|allergy is|can'?t (?:eat|have)|cannot (?:eat|have))\\s+(?:any\\s+)?(${LIST})\\b`, 'gi'),
  new RegExp(`\\b(${LIST})[ -](?:free|allergy|allergies|allergic|se allergy|ke bina)\\b`, 'gi'),
];

/** Allergens a user rules out in a chat message ("no peanuts", "gluten free"). */
export function allergensInText(text: string): Allergen[] {
  const names = ALLERGY_PHRASES.flatMap((re) => [...text.matchAll(re)].flatMap((m) => m[1]!.match(new RegExp(ITEM, 'gi')) ?? []));
  return normaliseAllergens(names);
}

export function dietAllows(diet: Diet, dish: DishFacts): boolean {
  switch (diet) {
    case 'nonveg': return true;
    case 'eggetarian': return dish.veg_type !== 'nonveg';
    case 'veg': return dish.veg_type === 'veg';
    case 'jain': return dish.veg_type === 'veg' && dish.jain_friendly;
  }
}

export interface Conflict {
  code: 'ALLERGEN_CONFLICT' | 'DIET_CONFLICT';
  message: string;
}

/** The single definition of "this user may not have this dish". */
export function conflictsFor(dish: DishFacts, limits: Limits): Conflict[] {
  const conflicts: Conflict[] = [];
  const hits = dish.allergens.filter((a) => (limits.allergens as string[]).includes(a));
  if (hits.length) conflicts.push({ code: 'ALLERGEN_CONFLICT', message: `contains ${hits.join(', ')}` });
  const broken = limits.diets.filter((d) => !dietAllows(d, dish));
  if (broken.length) conflicts.push({ code: 'DIET_CONFLICT', message: `is not suitable for a ${broken.join(' and ')} diet` });
  return conflicts;
}
