import { z } from "zod";

const optionalText = z
  .string()
  .max(500)
  .nullable()
  .optional()
  .transform((v) => (v?.trim() ? v.trim() : null));

export const vendorSchema = z.object({
  name: z.string().trim().min(1, "Vendor name is required").max(120),
  phone: optionalText,
  address: optionalText,
  notes: optionalText,
});
