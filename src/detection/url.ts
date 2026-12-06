import { domainToUnicode } from 'node:url';
import { parse as parseDomain } from 'tldts';
import { AppError } from '../lib/errors';

export type UrlErrorCode = 'URL_REQUIRED' | 'URL_INVALID' | 'URL_UNSUPPORTED_SCHEME' | 'URL_TOO_LONG' | 'URL_NO_HOST';

const MESSAGES: Record<UrlErrorCode, string> = {
  URL_REQUIRED: 'Please enter a website address.',
  URL_INVALID: "That doesn't look like a valid website address.",
  URL_UNSUPPORTED_SCHEME: 'Only website addresses starting with http:// or https:// can be checked.',
  URL_TOO_LONG: 'That address is too long to check.',
  URL_NO_HOST: 'The address is missing a website name (for example, example.com).',
};

export class UrlValidationError extends AppError {
  constructor(public readonly urlCode: UrlErrorCode, maxLength?: number) {
    const message = urlCode === 'URL_TOO_LONG' && maxLength ? `That address is too long to check (maximum ${maxLength} characters).` : MESSAGES[urlCode];
    super(400, urlCode, message, [{ field: 'url', message }]);
  }
}

/** Everything the rules need to know about a URL. Built from the URL string only; nothing is fetched. */
export interface AnalyzedUrl {
  /** The URL object after normalisation. Keeps the query (for rules); never stored as-is. */
  url: URL;
  /** Full normalised href including query, used for length checks. */
  href: string;
  scheme: 'http' | 'https';
  host: string; // lower-case, punycode (ASCII) form
  unicodeHost: string; // human form of an IDN host
  isIp: boolean;
  isIpv6: boolean;
  registrableDomain: string | null; // e.g. "verify-account.xyz", null for IPs
  domainLabel: string | null; // registrable domain without suffix, e.g. "verify-account"
  publicSuffix: string | null; // e.g. "xyz", "com.ng"
  subdomain: string; // e.g. "paypa1-secure-login.com"
  subdomainLabels: string[];
  port: string; // "" when default
  hasUserInfo: boolean;
  path: string;
  query: string; // includes leading "?" or ""
  /** Masked, privacy-filtered form for storage and display. */
  displayUrl: string;
  /** scheme://host[:port]/path, used as normalizedUrl. */
  normalizedUrl: string;
}

const SCHEME_RE = /^([a-z][a-z0-9+.-]*):\/\//i;
const OPAQUE_SCHEMES = /^(javascript|data|vbscript|file|mailto|blob|about|tel|sms|chrome|ftp|ws|wss|intent|market):/i;
const HOST_PORT_RE = /^[^/?#:@\s]+:\d{1,5}(?:[/?#]|$)/;

/**
 * Validate and normalise a user-submitted URL string.
 * Throws UrlValidationError with one of the documented codes.
 */
export function analyzeUrl(input: unknown, maxLength: number): AnalyzedUrl {
  if (typeof input !== 'string' || input.trim() === '') throw new UrlValidationError('URL_REQUIRED');
  // Remove whitespace and control characters, which browsers also strip.
  let raw = input.trim().replace(/[\u0000-\u001f\u007f]/g, '');
  if (raw === '') throw new UrlValidationError('URL_REQUIRED');
  if (raw.length > maxLength) throw new UrlValidationError('URL_TOO_LONG', maxLength);

  const schemeMatch = raw.match(SCHEME_RE);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') throw new UrlValidationError('URL_UNSUPPORTED_SCHEME');
    if (/^https?:\/\/*$/i.test(raw) || /^https?:\/\/[/?#]/i.test(raw)) throw new UrlValidationError('URL_NO_HOST');
  } else if (OPAQUE_SCHEMES.test(raw)) {
    throw new UrlValidationError('URL_UNSUPPORTED_SCHEME');
  } else if (raw.startsWith('//')) {
    raw = `http:${raw}`;
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !HOST_PORT_RE.test(raw)) {
    // "something:else" that isn't host:port, e.g. "foo:bar"
    throw new UrlValidationError('URL_UNSUPPORTED_SCHEME');
  } else {
    raw = `http://${raw}`;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UrlValidationError('URL_INVALID');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UrlValidationError('URL_UNSUPPORTED_SCHEME');

  url.hash = '';
  let host = url.hostname.toLowerCase();
  if (host.endsWith('.')) {
    host = host.replace(/\.+$/, '');
    url.hostname = host;
  }
  if (!host) throw new UrlValidationError('URL_NO_HOST');

  const isIpv6 = host.startsWith('[');
  const info = parseDomain(isIpv6 ? host.slice(1, -1) : host, { allowPrivateDomains: false });
  const isIp = Boolean(info.isIp) || isIpv6;

  // A hostname must be an IP, "localhost", or have a dot and a valid label structure.
  if (!isIp && host !== 'localhost') {
    if (!host.includes('.')) throw new UrlValidationError('URL_INVALID');
    if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(host)) throw new UrlValidationError('URL_INVALID');
    if (host.split('.').some((l) => l.length === 0 || l.length > 63)) throw new UrlValidationError('URL_INVALID');
  }

  const registrableDomain = isIp ? null : (info.domain ?? null);
  const publicSuffix = isIp ? null : (info.publicSuffix ?? null);
  const domainLabel = isIp ? null : (info.domainWithoutSuffix ?? null);
  const subdomain = isIp ? '' : (info.subdomain ?? '');
  const subdomainLabels = subdomain ? subdomain.split('.') : [];

  const hasUserInfo = url.username !== '' || url.password !== '';
  const scheme = url.protocol === 'https:' ? 'https' : 'http';
  const portPart = url.port ? `:${url.port}` : '';
  const normalizedUrl = `${scheme}://${host}${portPart}${url.pathname}`;

  return {
    url,
    href: url.href,
    scheme,
    host,
    unicodeHost: isIp ? host : domainToUnicode(host) || host,
    isIp,
    isIpv6,
    registrableDomain,
    domainLabel,
    publicSuffix,
    subdomain,
    subdomainLabels,
    port: url.port,
    hasUserInfo,
    path: url.pathname,
    query: url.search,
    displayUrl: maskUrl(url, scheme, host, portPart),
    normalizedUrl,
  };
}

/**
 * Privacy filter: keep query *keys* but mask every value, and drop any password in the userinfo.
 * The username is kept, because "https://paypal.com@evil.com" is itself a phishing trick users must see.
 */
function maskUrl(url: URL, scheme: string, host: string, portPart: string): string {
  const user = url.username ? `${url.username}${url.password ? ':***' : ''}@` : url.password ? '***@' : '';
  let query = '';
  if (url.search) {
    const parts = url.search
      .slice(1)
      .split('&')
      .filter(Boolean)
      .map((pair) => {
        const eq = pair.indexOf('=');
        return eq === -1 ? pair : `${pair.slice(0, eq)}=***`;
      });
    query = parts.length ? `?${parts.join('&')}` : '';
  }
  return `${scheme}://${user}${host}${portPart}${url.pathname}${query}`;
}
