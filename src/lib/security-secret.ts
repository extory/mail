// Fail closed: an unset or example secret must never become a usable signing key.
export function signingSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 24 || /^(dev-only|change-this|your-secret)/i.test(secret)) {
    throw new Error('A strong JWT_SECRET must be configured');
  }
  return secret;
}
