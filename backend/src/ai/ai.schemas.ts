import { z } from 'zod';

const stringArray = z.preprocess((val) => {
  if (val === null || val === undefined) return [];
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(val)) {
    return val.map((item) => String(item).trim()).filter(Boolean);
  }
  return val;
}, z.array(z.string()));

const nullableString = z
  .string()
  .nullish()
  .transform((v) => (v && v.trim() ? v.trim() : null));

const normalizeCurrency = (val: unknown): string | null => {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().toUpperCase();
  if (!trimmed || trimmed === 'UNKNOWN' || trimmed === 'NULL' || trimmed === 'N/A') return null;
  if (trimmed === '₹' || trimmed.includes('INR') || trimmed.includes('RUPEE')) return 'INR';
  if (trimmed === '$' || trimmed.includes('USD') || trimmed.includes('DOLLAR')) return 'USD';
  return trimmed.length === 3 ? trimmed : null;
};

const normalizePropertyType = (val: unknown) => {
  if (typeof val !== 'string') return null;
  const upper = val.trim().toUpperCase();
  if (!upper || upper === 'UNKNOWN' || upper === 'NULL' || upper === 'N/A') return null;
  if (['APARTMENT', 'VILLA', 'PLOT', 'COMMERCIAL', 'PENTHOUSE', 'OTHER'].includes(upper)) {
    return upper as 'APARTMENT' | 'VILLA' | 'PLOT' | 'COMMERCIAL' | 'PENTHOUSE' | 'OTHER';
  }
  if (upper.includes('FLAT') || upper.includes('BHK') || upper.includes('APARTMENT')) return 'APARTMENT';
  if (upper.includes('VILLA') || upper.includes('BUNGALOW')) return 'VILLA';
  if (upper.includes('PLOT') || upper.includes('LAND')) return 'PLOT';
  if (upper.includes('OFFICE') || upper.includes('SHOP') || upper.includes('COMMERCIAL')) return 'COMMERCIAL';
  if (upper.includes('PENTHOUSE')) return 'PENTHOUSE';
  return null;
};

const normalizeIntent = (val: unknown) => {
  if (typeof val !== 'string') return null;
  const upper = val.trim().toUpperCase();
  if (!upper || upper === 'UNKNOWN' || upper === 'NULL' || upper === 'N/A') return null;
  if (upper === 'BUY' || upper.includes('PURCHASE')) return 'BUY' as const;
  if (upper === 'RENT' || upper.includes('LEASE')) return 'RENT' as const;
  return null;
};

const normalizeSourceType = (val: unknown): 'EXPLICIT' | 'INFERRED' | 'UNKNOWN' => {
  const upper = String(val ?? 'UNKNOWN').trim().toUpperCase();
  if (upper === 'EXPLICIT' || upper === 'INFERRED' || upper === 'UNKNOWN') return upper;
  return 'UNKNOWN';
};

const optionalNumber = z.preprocess((val) => {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'string') {
    const cleaned = val.replace(/,/g, '').trim();
    if (!cleaned || /^(unknown|null|n\/a)$/i.test(cleaned)) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) && num >= 0 ? num : val;
  }
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : val;
}, z.number().nonnegative().nullable());

const optionalPositiveInt = z.preprocess((val) => {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || /^(unknown|null|n\/a)$/i.test(trimmed)) return null;
    const match = trimmed.match(/\d+/);
    if (match) {
      const n = Number(match[0]);
      return n > 0 ? n : null;
    }
    return val;
  }
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : val;
}, z.number().int().positive().nullable());

export const summaryOutputSchema = z.object({
  summary: z.string().min(1),
  customerRequirements: stringArray,
  concernsAndObjections: stringArray,
  commitments: stringArray,
  unresolvedQuestions: stringArray,
  communicationOverview: nullableString.transform((v) => v ?? 'Conversation summary generated from CRM records.'),
  recommendedNextAction: nullableString.transform((v) => v ?? 'Review lead profile and follow up.'),
  referencedEventIds: stringArray,
});

const extractedField = <T extends z.ZodTypeAny>(valueSchema: T, defaultValue: unknown = null) =>
  z
    .object({
      value: valueSchema,
      sourceType: z.preprocess(normalizeSourceType, z.enum(['EXPLICIT', 'INFERRED', 'UNKNOWN'])),
      evidence: nullableString,
    })
    .default({
      value: defaultValue,
      sourceType: 'UNKNOWN',
      evidence: null,
    });

export const requirementExtractionOutputSchema = z.object({
  propertyType: extractedField(
    z.preprocess(normalizePropertyType, z.enum(['APARTMENT', 'VILLA', 'PLOT', 'COMMERCIAL', 'PENTHOUSE', 'OTHER']).nullable())
  ),
  preferredLocation: extractedField(nullableString),
  minBudget: extractedField(optionalNumber),
  maxBudget: extractedField(optionalNumber),
  currency: extractedField(z.preprocess(normalizeCurrency, z.string().length(3).nullable())),
  bhk: extractedField(optionalPositiveInt),
  amenities: extractedField(stringArray, []),
  intent: extractedField(z.preprocess(normalizeIntent, z.enum(['BUY', 'RENT']).nullable())),
  timeframe: extractedField(nullableString),
  siteVisitPreference: extractedField(nullableString),
  missingOrAmbiguousFields: stringArray,
  otherRequirements: stringArray,
});

export const leadScoreSignalSchema = z.object({
  signal: z.string().min(1),
  points: z.number(),
  reason: z.string().min(1),
});

export const leadScoreOutputSchema = z.object({
  score: z.number().int().min(0).max(100),
  band: z.enum(['COLD', 'WARM', 'HOT']),
  methodologyNote: z.string().min(1),
  signals: z.array(leadScoreSignalSchema).min(1),
  missingInfoPenalties: z.array(leadScoreSignalSchema),
  explanation: z.string().min(1),
});

const ACTION_TYPES = [
  'CALL_LEAD',
  'SHARE_PROPERTIES',
  'SCHEDULE_SITE_VISIT',
  'CONFIRM_SITE_VISIT',
  'CLARIFY_BUDGET',
  'ADDRESS_OBJECTION',
  'SEND_REMINDER',
  'REENGAGE_LEAD',
  'FOLLOW_UP',
] as const;

const normalizeEnumUpper = (val: unknown) =>
  typeof val === 'string' ? val.trim().toUpperCase().replace(/[\s-]+/g, '_') : val;

export const nextActionOutputSchema = z.object({
  recommendedAction: z.string().min(1),
  actionType: z.preprocess(normalizeEnumUpper, z.enum(ACTION_TYPES)),
  priority: z.preprocess(normalizeEnumUpper, z.enum(['LOW', 'MEDIUM', 'HIGH'])),
  reason: z.string().min(1),
  supportingSignals: stringArray.transform((arr) =>
    arr.length > 0 ? arr : ['Based on current CRM lead profile and timeline']
  ),
  relatedRecordIds: stringArray,
});

const normalizeLanguage = (val: unknown) => {
  if (typeof val !== 'string') return val;
  const lower = val.trim().toLowerCase();
  if (lower === 'en' || lower === 'english') return 'en';
  if (lower === 'hi' || lower === 'hindi') return 'hi';
  if (lower === 'hinglish') return 'hinglish';
  return lower;
};

export const suggestedReplyOutputSchema = z.object({
  channel: z.preprocess(normalizeEnumUpper, z.enum(['WHATSAPP', 'SMS', 'EMAIL'])),
  language: z.preprocess(normalizeLanguage, z.enum(['en', 'hi', 'hinglish'])),
  subject: nullableString,
  draftMessage: z.string().min(1),
  tone: nullableString.transform((v) => v ?? 'professional'),
  cautions: stringArray,
});

export const suggestedTaskOutputSchema = z.object({
  title: z.string().min(1),
  description: nullableString.transform((v) => v ?? 'Follow up with lead based on CRM context.'),
  priority: z.preprocess(normalizeEnumUpper, z.enum(['LOW', 'MEDIUM', 'HIGH'])),
  suggestedDueAt: nullableString,
  isDateAmbiguous: z.boolean().nullish().transform((v) => v ?? false),
  dateConfirmationPrompt: nullableString,
  reason: z.string().min(1),
  leadId: nullableString.transform((v) => v ?? ''),
});

const normalizedMatchScore = z.preprocess((val) => {
  if (typeof val === 'string') {
    const cleaned = val.replace(/%/g, '').trim();
    const num = Number(cleaned);
    return Number.isFinite(num) ? Math.round(num) : val;
  }
  const num = Number(val);
  return Number.isFinite(num) ? Math.round(num) : val;
}, z.number().int().min(0).max(100));

export const aiPropertyMatchItemSchema = z.object({
  propertyId: z.string().min(1),
  matchScore: normalizedMatchScore,
  matchRationale: z.string().min(1),
  matchingCriteria: stringArray,
  mismatchedOrMissingCriteria: stringArray,
});

export const aiPropertyMatchOutputSchema = z.object({
  matches: z.array(aiPropertyMatchItemSchema).nullish().transform((v) => v ?? []),
  summary: nullableString.transform((v) => v ?? 'Property match analysis completed.'),
});
