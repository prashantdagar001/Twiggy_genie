import { z } from 'zod';
import { DIETS } from '../domain/safety.ts';

const profileFields = {
  name: z.string().trim().max(80).optional(),
  city: z.string().trim().min(1).max(60),
  address: z.string().trim().max(300).optional(),
  lat: z.number().min(6).max(37).optional(),
  lng: z.number().min(68).max(98).optional(),
  diet: z.enum(DIETS),
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  budget: z.number().int().positive().max(100_000).nullish(),
};

export const profileSchema = z.object(profileFields);
export const signupSchema = z.object({ ...profileFields, email: z.email().max(200), password: z.string().min(8).max(200) });
export const loginSchema = z.object({ email: z.string().max(200), password: z.string().max(200) });
/** The automated tests' contract. Fractional budgets are accepted and rounded down. */
export const evalSchema = z.object({
  ...profileFields,
  diet: z.preprocess((d) => (typeof d === 'string' ? d.trim().toLowerCase().replace(/^non[-_ ]veg$/, 'nonveg') : d), z.enum(DIETS)).default('nonveg'),
  city: profileFields.city.default('Bengaluru'),
  budget: z.number().min(1).max(1_000_000).transform(Math.floor).nullish(),
});
export const cartItemSchema = z.object({ dish_id: z.string().max(20), quantity: z.number().int().min(1).max(20).default(1), replace_cart: z.boolean().default(false) });
export const quantitySchema = z.object({ quantity: z.number().int().min(0).max(20) });
export const placeSchema = z.object({ confirmation_id: z.string().max(100) });

const number = z.coerce.number().optional();
const flag = z.enum(['true', 'false']).transform((v) => v === 'true').optional();
export const searchQuerySchema = z.object({
  query: z.string().max(200).optional(), cuisine: z.string().max(40).optional(), veg_only: flag, include_closed: flag,
  min_price: number, max_price: number, min_rating: number, max_eta_minutes: number, min_spice: number, max_spice: number,
  sort_by: z.enum(['relevance', 'price', 'rating', 'eta']).optional(), limit: z.coerce.number().int().min(1).max(20).optional(),
});
