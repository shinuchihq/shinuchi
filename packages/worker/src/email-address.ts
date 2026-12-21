// Addresses (Worker and newsletter tab, Security primitives): trimmed and lower-cased, at most 254
// characters, matching the HTML form rule with a dot required in the domain. Non-ASCII domains must
// be entered in their xn-- form.
const ADDRESS =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** The normalised address, or null when it isn't one. */
export function normaliseEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const email = input.trim().toLowerCase();
  return email.length <= 254 && ADDRESS.test(email) ? email : null;
}
