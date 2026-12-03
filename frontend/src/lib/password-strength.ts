/**
 * A quick client-side strength estimate, only for the meter. The server's
 * password validators are the real gate.
 */
export type StrengthScore = 0 | 1 | 2 | 3 | 4;

export interface Strength {
  score: StrengthScore;
  label: 'Too weak' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  /** The most useful next step, if any. */
  tip?: string;
}

const LABELS: Strength['label'][] = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'];

const COMMON = [
  'password', 'passw0rd', 'qwerty', 'letmein', 'welcome', 'admin', 'iloveyou', 'monkey', 'dragon',
  'football', 'baseball', 'abc123', '123456', '12345678', 'flowboard', 'trello', 'kanban',
];

export function passwordStrength(password: string, context: string[] = []): Strength {
  if (!password) return { score: 0, label: LABELS[0]!, tip: 'Use at least 8 characters.' };
  const lower = password.toLowerCase();
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  const unique = new Set(password).size;

  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (password.length >= 16) score++;
  if (classes >= 3) score++;
  if (classes >= 2 && password.length >= 10) score++;

  // Words from the name and the email's local part ("ada.lovelace@x" → ada, lovelace).
  const personal = context
    .flatMap((c) => (c ?? '').toLowerCase().split('@')[0]!.split(/[^a-z0-9]+/))
    .filter((w) => w.length >= 4)
    .some((w) => lower.includes(w));
  const common = COMMON.some((w) => lower.includes(w));
  const repetitive = unique <= Math.max(2, password.length / 4) || /^(\d+)$/.test(password);
  const sequential = /(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|asdf)/i.test(password);

  if (common || personal) score = Math.min(score, 1);
  if (repetitive || sequential) score -= 1;
  if (password.length < 8) score = 0;

  const clamped = Math.max(0, Math.min(4, score)) as StrengthScore;
  let tip: string | undefined;
  if (password.length < 8) tip = 'Use at least 8 characters.';
  else if (common) tip = 'Avoid common words and patterns.';
  else if (personal) tip = 'Don’t include your name or email.';
  else if (repetitive || sequential) tip = 'Avoid repeated or sequential characters.';
  else if (clamped < 3) tip = password.length < 12 ? 'Longer is stronger — try a short phrase.' : 'Mix in numbers or symbols.';
  return { score: clamped, label: LABELS[clamped]!, tip };
}
