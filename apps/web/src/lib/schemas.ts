import { z } from 'zod';
import { dateStr, moneyStr } from './format';
export const loginSchema = z.object({ email: z.string().email('Enter a valid email address'), password: z.string().min(1, 'Enter your password') });

export const claimSchema = z.object({
  policyId: z.string().uuid('Choose a policy'), coverageId: z.string().uuid('Choose a coverage'),
  causeCode: z.string().regex(/^[A-Z_]{3,30}$/, 'Choose what happened'), lossDate: dateStr, amountClaimed: moneyStr,
  description: z.string().trim().min(5, 'Describe what happened (at least 5 characters)').max(2000),
});
