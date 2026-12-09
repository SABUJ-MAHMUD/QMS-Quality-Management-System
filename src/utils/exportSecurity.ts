/**
 * Escapes HTML special characters so dynamic inspection values cannot inject markup or scripts.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

/**
 * Strips dangerous tags, inline event handlers, and executable URI schemes from HTML fragments
 * intended for printable report output.
 */
export function sanitizeReportHtml(html: string): string {
  if (!html) return '';
  let cleaned = String(html);

  // Remove high-risk executable/embedded blocks completely (including nested tags)
  const dangerousBlockTags = ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'noscript', 'template'];
  for (const tag of dangerousBlockTags) {
    const blockRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    cleaned = cleaned.replace(blockRe, '');
    const selfClosingRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    cleaned = cleaned.replace(selfClosingRe, '');
  }

  // Remove void metadata/navigation/form tags
  cleaned = cleaned.replace(/<\/?(?:base|meta|link|form|input|button|textarea|select)\b[^>]*>/gi, '');

  // Strip inline event handlers (e.g. onclick=..., onerror=..., onload=...)
  cleaned = cleaned.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip javascript:, vbscript:, and data:text/html URIs inside attributes
  cleaned = cleaned.replace(
    /(\b(?:href|src|action|formaction|xlink:href)\s*=\s*)(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*'|[^\s>]*)/gi,
    '$1"#"'
  );

  return cleaned;
}

/**
 * Neutralizes spreadsheet formula injection (CSV/XLSX) by prefixing leading formula triggers
 * with a single quote so Excel/LibreOffice/Google Sheets treat them strictly as literal text.
 */
export function sanitizeSpreadsheetCell(value: unknown): string | number {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  const str = String(value);
  if (/^[\s\u0000-\u001F]*[=+\-@]/.test(str) || /^[\t\r\n]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Sanitizes an export filename to prevent path traversal or invalid filesystem characters.
 */
export function sanitizeExportFilename(name: string, fallback: string = 'Export.xlsx'): string {
  const base = String(name || '')
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.\.+/g, '.')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^\.+/, '');
  return base && base.length > 0 ? base : fallback;
}
