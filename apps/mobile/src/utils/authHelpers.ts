export interface TermsUserLike {
  terms_accepted_at?: string | null;
  termsAcceptedAt?: string | null;
  ageConfirmed18Plus?: boolean | null;
  age_confirmed_18_plus?: boolean | null;
}

/**
 * Single shared check determining whether a signed-in non-guest user
 * must complete the Terms & explicit 18+ confirmation screen.
 * Legacy `age_notice_ack` does NOT bypass explicit 18+ confirmation.
 */
export function userNeedsTerms(user: TermsUserLike | null | undefined): boolean {
  if (!user) return false;
  const hasAcceptedTerms = Boolean(
    user.terms_accepted_at || user.termsAcceptedAt,
  );
  const hasConfirmed18Plus = Boolean(
    user.ageConfirmed18Plus || user.age_confirmed_18_plus,
  );
  return !hasAcceptedTerms || !hasConfirmed18Plus;
}
