import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254);

export const addressSchema = z.object({
  full_name: z.string().trim().min(2, 'Enter the full name.').max(120),
  line1: z.string().trim().min(3, 'Enter the street address.').max(160),
  line2: z.string().trim().max(160).optional().default(''),
  city: z.string().trim().min(2, 'Enter the city.').max(100),
  region: z.string().trim().max(100).optional().default(''),
  postal_code: z.string().trim().min(2, 'Enter the postal code.').max(20),
  country: z.string().trim().toUpperCase().length(2, 'Use a 2-letter country code.'),
  phone: z.string().trim().max(40).optional().default(''),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(24),
});

export const idParam = (value) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
};

export const customerSafe = (u) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  phone: u.phone || '',
  marketing_consent: !!u.marketing_consent,
  created_at: u.created_at,
});

export function randomDigits(n) {
  return Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
}
