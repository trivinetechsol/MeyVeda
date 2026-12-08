/**
 * Base URL for links inside emails, or undefined when it isn't a public
 * https address.
 *
 * Links pointing at localhost, a private address or plain http are a strong
 * spam signal for Gmail (and don't work for the recipient anyway), so an
 * email is sent without the link rather than with a bad one.
 */
export function publicEmailLinkBase(): string | undefined {
  const raw = (process.env.APP_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "");
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    const isPrivate =
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0$)/.test(host) ||
      host === "[::1]";
    if (url.protocol !== "https:" || isPrivate) return undefined;
    return raw;
  } catch {
    return undefined;
  }
}

/** Absolute public link for an app path, e.g. publicEmailLink("/discover"). */
export function publicEmailLink(path: string): string | undefined {
  const base = publicEmailLinkBase();
  return base ? `${base}${path.startsWith("/") ? path : `/${path}`}` : undefined;
}
