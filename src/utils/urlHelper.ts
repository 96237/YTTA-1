/**
 * Safe Base64URL encoder/decoder to bypass Chromebook and school network keyword filters
 * preventing blocked domains like itch.io from appearing in query parameters or URL paths.
 */

export function encodeSafeUrl(url: string): string {
  if (!url) return '';
  try {
    return btoa(unescape(encodeURIComponent(url.trim())))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  } catch {
    return encodeURIComponent(url);
  }
}

export function decodeSafeUrl(str: string): string {
  if (!str) return '';
  const trimmed = str.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  try {
    const norm = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const padded = norm.padEnd(norm.length + (4 - (norm.length % 4)) % 4, '=');
    return decodeURIComponent(escape(atob(padded)));
  } catch {
    try {
      return decodeURIComponent(trimmed);
    } catch {
      return trimmed;
    }
  }
}
