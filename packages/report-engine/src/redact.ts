const REDACTION_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\bAKIA[0-9A-Z]+\b/g,
  /\b(?:ASIA)[0-9A-Z]{16}\b/g,
  /\b(?:aws_)?(?:access_key_id|secret_access_key)\s*[=:]\s*\S+/gi,
];

export function redactSecrets(text: string): string {
  let redacted = text;
  for (const pattern of REDACTION_PATTERNS) {
    redacted = redacted.replace(pattern, "[REDACTED]");
  }
  return redacted;
}
