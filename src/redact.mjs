// Common credentials can occur in CLI diagnostics and host-generated labels.
export function redact(input) {
  return String(input).replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/(Bearer\s+|(?:api[_-]?key|token|password|authorization|secret)["']?\s*[:=]\s*)(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|(?:Bearer\s+)?[^\s"',}]+)/ig, '$1[redacted]')
    .replace(/\b(sk-[\w-]{8,}|gh[pousr]_\w+|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, '[redacted]');
}
