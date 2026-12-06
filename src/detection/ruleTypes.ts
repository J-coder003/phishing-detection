import { distance } from 'fastest-levenshtein';
import { parse as parseDomain } from 'tldts';
import { z } from 'zod';
import type { RuleType } from '@prisma/client';
import type { AnalyzedUrl } from './url';

/** Values substituted into a rule's userExplanation/userTitle, e.g. {match}. */
export type Placeholders = Partial<Record<'match' | 'target' | 'value' | 'limit' | 'host' | 'tld' | 'domain', string | number>>;

export interface EvalContext {
  blocklist: ReadonlySet<string>;
}

type FieldKind = 'number' | 'boolean' | 'stringList' | 'numberList' | 'enum';

interface FieldMeta {
  name: string;
  label: string;
  kind: FieldKind;
  help?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
}

interface RuleTypeDef<S extends z.ZodTypeAny> {
  label: string;
  description: string;
  configSchema: S;
  fields: FieldMeta[];
  defaultConfig: z.infer<S>;
  /** Placeholders this type fills in, for the admin UI hints. */
  placeholders: (keyof Placeholders)[];
  evaluate: (u: AnalyzedUrl, config: z.infer<S>, ctx: EvalContext) => Placeholders | null;
}

const domainList = z.array(
  z
    .string()
    .trim()
    .toLowerCase()
    .min(1)
    .max(253)
    .regex(/^[a-z0-9.-]+$/, 'Use plain domain names like example.com'),
);
const wordList = z.array(z.string().trim().toLowerCase().min(1).max(100));

// Common character substitutions used in lookalike domains.
const HOMOGLYPHS: [RegExp, string][] = [
  [/rn/g, 'm'],
  [/vv/g, 'w'],
  [/cl/g, 'd'],
  [/0/g, 'o'],
  [/1/g, 'l'],
  [/3/g, 'e'],
  [/4/g, 'a'],
  [/5/g, 's'],
  [/7/g, 't'],
  [/8/g, 'b'],
  [/9/g, 'g'],
  [/\$/g, 's'],
];
// Cyrillic and Greek letters that look like Latin ones.
const CONFUSABLES: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ɡ: 'g', ո: 'n', ν: 'v', ο: 'o', α: 'a', ρ: 'p', ι: 'i', κ: 'k', т: 't', м: 'm', н: 'h', в: 'b', к: 'k',
};

function skeleton(s: string): string {
  let out = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split('')
    .map((c) => CONFUSABLES[c] ?? c)
    .join('');
  for (const [re, rep] of HOMOGLYPHS) out = out.replace(re, rep);
  // "1" was mapped to "l"; treat l and i as the same, since they're easily confused in many fonts.
  return out.replace(/i/g, 'l');
}

/** Type-erased form stored in the registry; each definition is still fully type-checked inside def(). */
export type AnyRuleTypeDef = Omit<RuleTypeDef<z.ZodTypeAny>, 'evaluate'> & {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  evaluate: (u: AnalyzedUrl, config: any, ctx: EvalContext) => Placeholders | null;
};

function def<S extends z.ZodTypeAny>(d: RuleTypeDef<S>): AnyRuleTypeDef {
  return d as unknown as AnyRuleTypeDef;
}

export const RULE_TYPES = {
  IP_HOST: def({
    label: 'IP address instead of a domain',
    description: 'The website is addressed by a raw IP address (e.g. http://192.168.4.2/login), which legitimate services rarely use.',
    configSchema: z.object({ includeIpv6: z.boolean().default(true) }).strict(),
    fields: [{ name: 'includeIpv6', label: 'Also flag IPv6 addresses', kind: 'boolean' }],
    defaultConfig: { includeIpv6: true },
    placeholders: ['host'],
    evaluate: (u, c) => (u.isIp && (c.includeIpv6 || !u.isIpv6) ? { host: u.host } : null),
  }),

  URL_LENGTH: def({
    label: 'Unusually long URL',
    description: 'Very long addresses can hide the real destination.',
    configSchema: z.object({ maxLength: z.number().int().min(20).max(8192) }).strict(),
    fields: [{ name: 'maxLength', label: 'Maximum length (characters)', kind: 'number', min: 20, max: 8192 }],
    defaultConfig: { maxLength: 75 },
    placeholders: ['value', 'limit'],
    evaluate: (u, c) => (u.href.length > c.maxLength ? { value: u.href.length, limit: c.maxLength } : null),
  }),

  SUBDOMAIN_DEPTH: def({
    label: 'Too many subdomain levels',
    description: 'Many nested subdomains (a.b.c.d.example.com) are often used to bury a fake brand name.',
    configSchema: z.object({ maxDepth: z.number().int().min(1).max(20) }).strict(),
    fields: [{ name: 'maxDepth', label: 'Maximum subdomain levels (excluding www)', kind: 'number', min: 1, max: 20 }],
    defaultConfig: { maxDepth: 3 },
    placeholders: ['value', 'limit', 'domain'],
    evaluate: (u, c) => {
      const depth = u.subdomainLabels.filter((l) => l !== 'www').length;
      return depth > c.maxDepth ? { value: depth, limit: c.maxDepth, domain: u.registrableDomain ?? u.host } : null;
    },
  }),

  MISLEADING_SUBDOMAIN: def({
    label: 'Brand name used as a subdomain',
    description: "A well-known brand appears in the subdomain but not in the site's real (registrable) domain, e.g. paypal.com.evil.xyz.",
    configSchema: z.object({ brands: wordList.min(1) }).strict(),
    fields: [{ name: 'brands', label: 'Brand names to watch for', kind: 'stringList', help: 'Lower-case words, e.g. paypal, gtbank' }],
    defaultConfig: { brands: ['paypal'] },
    placeholders: ['match', 'domain'],
    evaluate: (u, c) => {
      if (!u.subdomain || !u.registrableDomain) return null;
      const sub = u.subdomain.toLowerCase();
      const real = u.registrableDomain.toLowerCase();
      const brand = c.brands.find((b) => sub.includes(b) && !real.includes(b));
      return brand ? { match: brand, domain: u.registrableDomain } : null;
    },
  }),

  LOOKALIKE_DOMAIN: def({
    label: 'Lookalike of a protected brand domain',
    description: 'Detects typosquatting and character swaps (paypa1, rnicrosoft, Cyrillic letters) against a list of protected domains.',
    configSchema: z.object({ targets: domainList.min(1), maxEditDistance: z.number().int().min(0).max(3) }).strict(),
    fields: [
      { name: 'targets', label: 'Protected domains', kind: 'stringList', help: 'e.g. paypal.com, gtbank.com' },
      { name: 'maxEditDistance', label: 'Maximum typo distance', kind: 'number', min: 0, max: 3, help: 'Number of character changes still treated as a lookalike. Short names automatically use a smaller value.' },
    ],
    defaultConfig: { targets: ['paypal.com'], maxEditDistance: 2 },
    placeholders: ['match', 'target'],
    evaluate: (u, c) => {
      if (u.isIp || !u.registrableDomain) return null;
      // Never flag the genuine domain or its subdomains.
      if (c.targets.includes(u.registrableDomain)) return null;

      const unicode = u.unicodeHost.toLowerCase();
      const unicodeDomain = parseDomain(unicode).domainWithoutSuffix ?? '';
      const tokens = new Set<string>();
      for (const source of [u.host, unicode]) {
        for (const label of source.split('.')) {
          tokens.add(label);
          for (const part of label.split('-')) if (part) tokens.add(part);
        }
      }
      tokens.add(unicodeDomain);

      for (const target of c.targets) {
        const name = parseDomain(target).domainWithoutSuffix ?? target.split('.')[0];
        if (name.length < 4) continue;
        const nameSkel = skeleton(name);
        const allowed = Math.min(c.maxEditDistance, Math.max(1, Math.floor(name.length / 4)));
        for (const token of tokens) {
          if (!token || token === name) continue; // exact brand words are MISLEADING_SUBDOMAIN's job
          if (Math.abs(token.length - name.length) > allowed + 1) continue;
          const tokSkel = skeleton(token);
          if (tokSkel === nameSkel || distance(token, name) <= allowed || distance(tokSkel, nameSkel) <= Math.max(0, allowed - 1)) {
            return { match: token, target };
          }
        }
      }
      return null;
    },
  }),

  PUNYCODE: def({
    label: 'Internationalised (punycode) domain',
    description: 'The domain uses non-Latin characters (xn--), which can disguise lookalike letters.',
    configSchema: z.object({}).strict(),
    fields: [],
    defaultConfig: {},
    placeholders: ['host', 'value'],
    evaluate: (u) => (u.host.split('.').some((l) => l.startsWith('xn--')) ? { host: u.host, value: u.unicodeHost } : null),
  }),

  URL_SHORTENER: def({
    label: 'Link-shortening service',
    description: 'Shortened links hide the final destination.',
    configSchema: z.object({ domains: domainList.min(1) }).strict(),
    fields: [{ name: 'domains', label: 'Shortener domains', kind: 'stringList' }],
    defaultConfig: { domains: ['bit.ly'] },
    placeholders: ['domain'],
    evaluate: (u, c) => {
      const hit = c.domains.find((d) => u.host === d || u.registrableDomain === d);
      return hit ? { domain: hit } : null;
    },
  }),

  SUSPICIOUS_TLD: def({
    label: 'High-abuse domain ending',
    description: 'Domain endings that are cheap or frequently abused by scam sites.',
    configSchema: z
      .object({
        tlds: z
          .array(z.string().trim().toLowerCase().transform((t) => t.replace(/^\./, '')).pipe(z.string().regex(/^[a-z0-9.-]+$/, 'Use endings like xyz or com.ng')))
          .min(1),
      })
      .strict(),
    fields: [{ name: 'tlds', label: 'Domain endings (without the dot)', kind: 'stringList', help: 'e.g. xyz, top, click' }],
    defaultConfig: { tlds: ['xyz'] },
    placeholders: ['tld'],
    evaluate: (u, c) => {
      if (!u.publicSuffix) return null;
      const last = u.publicSuffix.split('.').pop()!;
      const hit = c.tlds.find((t) => t === u.publicSuffix || t === last);
      return hit ? { tld: hit } : null;
    },
  }),

  KEYWORD: def({
    label: 'Suspicious words',
    description: 'Words often used to create urgency or fake login pages, such as "verify", "secure", "login".',
    configSchema: z
      .object({ keywords: wordList.min(1), location: z.enum(['HOST', 'PATH', 'ANY']), minMatches: z.number().int().min(1).max(20) })
      .strict(),
    fields: [
      { name: 'keywords', label: 'Keywords', kind: 'stringList' },
      { name: 'location', label: 'Where to look', kind: 'enum', options: ['HOST', 'PATH', 'ANY'] },
      { name: 'minMatches', label: 'Minimum different keywords to trigger', kind: 'number', min: 1, max: 20 },
    ],
    defaultConfig: { keywords: ['login', 'verify'], location: 'ANY', minMatches: 2 },
    placeholders: ['match', 'value'],
    evaluate: (u, c) => {
      const hostPart = u.host;
      let pathPart = '';
      try {
        pathPart = decodeURIComponent(u.path).toLowerCase();
      } catch {
        pathPart = u.path.toLowerCase();
      }
      const haystack = c.location === 'HOST' ? hostPart : c.location === 'PATH' ? pathPart : `${hostPart} ${pathPart}`;
      const found = c.keywords.filter((k) => haystack.includes(k));
      return found.length >= c.minMatches ? { match: found.join(', '), value: found.length } : null;
    },
  }),

  AT_SYMBOL: def({
    label: '"@" symbol hides the real destination',
    description: 'Everything before an "@" in the address is ignored by the browser: https://paypal.com@evil.com goes to evil.com.',
    configSchema: z.object({}).strict(),
    fields: [],
    defaultConfig: {},
    placeholders: ['host', 'match'],
    evaluate: (u) => (u.hasUserInfo ? { host: u.host, match: decodeSafe(u.url.username) } : null),
  }),

  NO_HTTPS: def({
    label: 'Not using HTTPS',
    description: 'The address uses http:// so anything typed on the page is not encrypted.',
    configSchema: z.object({}).strict(),
    fields: [],
    defaultConfig: {},
    placeholders: [],
    evaluate: (u) => (u.scheme === 'http' ? {} : null),
  }),

  NON_STANDARD_PORT: def({
    label: 'Unusual port number',
    description: 'An explicit, non-standard port (e.g. :8443) is unusual for public websites.',
    configSchema: z.object({ allowedPorts: z.array(z.number().int().min(1).max(65535)) }).strict(),
    fields: [{ name: 'allowedPorts', label: 'Allowed ports', kind: 'numberList' }],
    defaultConfig: { allowedPorts: [80, 443] },
    placeholders: ['value'],
    evaluate: (u, c) => (u.port && !c.allowedPorts.includes(Number(u.port)) ? { value: u.port } : null),
  }),

  EXCESSIVE_HYPHENS: def({
    label: 'Many hyphens in the domain',
    description: 'Domains like secure-login-verify-account.com are typical of phishing.',
    configSchema: z.object({ maxHyphens: z.number().int().min(0).max(50) }).strict(),
    fields: [{ name: 'maxHyphens', label: 'Maximum hyphens', kind: 'number', min: 0, max: 50 }],
    defaultConfig: { maxHyphens: 3 },
    placeholders: ['value', 'limit'],
    evaluate: (u, c) => {
      if (u.isIp) return null;
      const n = (u.host.match(/-/g) ?? []).length;
      return n > c.maxHyphens ? { value: n, limit: c.maxHyphens } : null;
    },
  }),

  ENCODED_CHARS: def({
    label: 'Heavily encoded characters',
    description: 'Lots of %XX encoding is used to obfuscate where a link really goes.',
    configSchema: z.object({ maxEncodedRatio: z.number().min(0).max(1) }).strict(),
    fields: [{ name: 'maxEncodedRatio', label: 'Maximum share of encoded characters (0–1)', kind: 'number', min: 0, max: 1, step: 0.05 }],
    defaultConfig: { maxEncodedRatio: 0.2 },
    placeholders: ['value'],
    evaluate: (u, c) => {
      const s = u.path + u.query;
      if (s.length < 10) return null;
      const encoded = (s.match(/%[0-9a-f]{2}/gi) ?? []).length * 3;
      const ratio = encoded / s.length;
      return ratio > c.maxEncodedRatio ? { value: `${Math.round(ratio * 100)}%` } : null;
    },
  }),

  DOUBLE_SLASH_REDIRECT: def({
    label: 'Hidden redirect',
    description: 'A "//" inside the path, or a redirect parameter pointing to a different website.',
    configSchema: z.object({ paramNames: wordList }).strict(),
    fields: [{ name: 'paramNames', label: 'Redirect parameter names', kind: 'stringList', help: 'e.g. url, redirect, next' }],
    defaultConfig: { paramNames: ['url', 'redirect', 'next'] },
    placeholders: ['match', 'domain'],
    evaluate: (u, c) => {
      if (u.path.includes('//')) return { match: '//', domain: u.registrableDomain ?? u.host };
      for (const [key, value] of u.url.searchParams) {
        if (!c.paramNames.includes(key.toLowerCase())) continue;
        const target = redirectTargetDomain(value);
        if (target && target !== (u.registrableDomain ?? u.host)) return { match: key, domain: target };
      }
      return null;
    },
  }),

  DOMAIN_BLOCKLIST: def({
    label: 'Confirmed malicious domain (blocklist)',
    description: 'The domain is on the administrator-confirmed blocklist.',
    configSchema: z.object({}).strict(),
    fields: [],
    defaultConfig: {},
    placeholders: ['domain'],
    evaluate: (u, _c, ctx) => {
      if (ctx.blocklist.has(u.host)) return { domain: u.host };
      if (u.registrableDomain && ctx.blocklist.has(u.registrableDomain)) return { domain: u.registrableDomain };
      return null;
    },
  }),

  DOMAIN_ALLOWLIST: def({
    label: 'Known legitimate domain (allowlist)',
    description: 'Lowers the score for well-known domains. Use a negative score. Results are still never labelled "safe".',
    configSchema: z.object({ domains: domainList.min(1) }).strict(),
    fields: [{ name: 'domains', label: 'Known legitimate domains', kind: 'stringList' }],
    defaultConfig: { domains: ['google.com'] },
    placeholders: ['domain'],
    evaluate: (u, c) => (u.registrableDomain && c.domains.includes(u.registrableDomain) ? { domain: u.registrableDomain } : null),
  }),
} satisfies Record<RuleType, AnyRuleTypeDef>;

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function redirectTargetDomain(value: string): string | null {
  const v = value.trim();
  if (!/^(https?:)?\/\//i.test(v)) return null;
  try {
    const t = new URL(v.startsWith('//') ? `http:${v}` : v);
    const info = parseDomain(t.hostname);
    return info.domain ?? t.hostname;
  } catch {
    return null;
  }
}

export type RuleTypeName = keyof typeof RULE_TYPES;

/** Validate a rule's config against its type. Returns parsed config or zod error. */
export function parseRuleConfig(type: RuleTypeName, config: unknown) {
  return (RULE_TYPES[type].configSchema as z.ZodTypeAny).safeParse(config ?? {});
}

/** Metadata for GET /admin/rules/types. */
export function ruleTypesMetadata() {
  return Object.entries(RULE_TYPES).map(([type, d]) => ({
    type,
    label: d.label,
    description: d.description,
    fields: d.fields,
    defaultConfig: d.defaultConfig,
    placeholders: d.placeholders,
  }));
}

export function fillPlaceholders(template: string, values: Placeholders): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) => {
    const v = values[key as keyof Placeholders];
    return v === undefined ? m : String(v);
  });
}
