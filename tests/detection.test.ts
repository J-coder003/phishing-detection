import { describe, expect, it } from 'vitest';
import type { Rule } from '@prisma/client';
import { analyzeUrl, UrlValidationError } from '../src/detection/url';
import { evaluate, riskLevelFor, type EvaluableRule } from '../src/detection/engine';
import { DEFAULT_RULES } from '../src/detection/defaultRules';
import { DEFAULTS } from '../src/lib/settings';
import { RULE_TYPES, fillPlaceholders, parseRuleConfig } from '../src/detection/ruleTypes';

const MAX = 2048;
const rules = DEFAULT_RULES as unknown as EvaluableRule[];
const run = (url: string, blocklist: string[] = []) =>
  evaluate(analyzeUrl(url, MAX), rules, { blocklist: new Set(blocklist) }, DEFAULTS.scoring, DEFAULTS.recommendations, 1);
const codes = (url: string, blocklist: string[] = []) => run(url, blocklist).indicators.map((i) => i.code);

function urlError(input: unknown): string | null {
  try {
    analyzeUrl(input, MAX);
    return null;
  } catch (e) {
    return e instanceof UrlValidationError ? e.code : 'OTHER';
  }
}

describe('URL validation', () => {
  it.each([
    ['', 'URL_REQUIRED'],
    ['   ', 'URL_REQUIRED'],
    [undefined, 'URL_REQUIRED'],
    [42, 'URL_REQUIRED'],
    ['javascript:alert(1)', 'URL_UNSUPPORTED_SCHEME'],
    ['data:text/html,hi', 'URL_UNSUPPORTED_SCHEME'],
    ['ftp://example.com/file', 'URL_UNSUPPORTED_SCHEME'],
    ['file:///etc/passwd', 'URL_UNSUPPORTED_SCHEME'],
    ['mailto:a@b.com', 'URL_UNSUPPORTED_SCHEME'],
    ['http://', 'URL_NO_HOST'],
    ['https:///path', 'URL_NO_HOST'],
    ['not a url', 'URL_INVALID'],
    ['http://exa mple.com', 'URL_INVALID'],
    ['localhostish', 'URL_INVALID'],
    ['http://a..b.com', 'URL_INVALID'],
    [`https://example.com/${'a'.repeat(MAX)}`, 'URL_TOO_LONG'],
  ])('rejects %j with %s', (input, code) => {
    expect(urlError(input)).toBe(code);
  });

  it.each(['example.com', 'example.com/login', 'https://example.com', 'HTTP://EXAMPLE.COM/A', '//example.com', 'example.com:8080/x', 'http://192.168.1.1', 'http://[::1]/', 'https://münchen.de'])(
    'accepts %s',
    (input) => {
      expect(urlError(input)).toBeNull();
    },
  );

  it('normalises scheme, host case, fragment and default port', () => {
    const u = analyzeUrl('HTTPS://WWW.Example.COM:443/Path?q=1#frag', MAX);
    expect(u.normalizedUrl).toBe('https://www.example.com/Path');
    expect(u.host).toBe('www.example.com');
    expect(u.registrableDomain).toBe('example.com');
  });

  it('assumes http:// when no scheme is given', () => {
    expect(analyzeUrl('bit.ly/abc', MAX).normalizedUrl).toBe('http://bit.ly/abc');
  });

  it('masks query values and passwords but keeps keys and username', () => {
    const u = analyzeUrl('https://user:secret@evil.com/a?token=abc&email=me@x.com&flag', MAX);
    expect(u.displayUrl).toBe('https://user:***@evil.com/a?token=***&email=***&flag');
    expect(u.displayUrl).not.toContain('secret');
    expect(u.displayUrl).not.toContain('abc');
  });

  it('understands multi-part public suffixes', () => {
    const u = analyzeUrl('https://login.gtbank.com.ng.evil.com.ng/', MAX);
    expect(u.registrableDomain).toBe('evil.com.ng');
    expect(u.subdomain).toBe('login.gtbank.com.ng');
  });

  it('converts decimal IP hosts to dotted form', () => {
    const u = analyzeUrl('http://3232235777/login', MAX);
    expect(u.isIp).toBe(true);
    expect(u.host).toBe('192.168.1.1');
  });
});

describe('Rule evaluation (default rules)', () => {
  it('flags lookalike domains', () => {
    expect(codes('https://paypa1.com/signin')).toContain('LOOKALIKE_DOMAIN');
    expect(codes('https://rnicrosoft.com')).toContain('LOOKALIKE_DOMAIN');
    expect(codes('https://gtbamk.com')).toContain('LOOKALIKE_DOMAIN');
  });

  it('does not flag the genuine domains', () => {
    expect(codes('https://www.paypal.com/signin')).not.toContain('LOOKALIKE_DOMAIN');
    expect(codes('https://gtbank.com')).not.toContain('LOOKALIKE_DOMAIN');
    expect(run('https://www.google.com').riskLevel).toBe('LOW');
  });

  it('flags a brand in a subdomain of another domain', () => {
    const r = run('https://paypal.com.account-check.xyz/login');
    const ind = r.indicators.find((i) => i.code === 'MISLEADING_SUBDOMAIN');
    expect(ind).toBeDefined();
    expect(ind!.explanation).toContain('account-check.xyz');
  });

  it('flags IP hosts, @ tricks, shorteners, punycode, ports, http', () => {
    expect(codes('http://192.168.10.5/login')).toEqual(expect.arrayContaining(['IP_HOST', 'NO_HTTPS']));
    expect(codes('https://gtbank.com@evil.top/')).toContain('AT_SYMBOL');
    expect(codes('https://bit.ly/abc')).toContain('URL_SHORTENER');
    expect(codes('https://xn--pypal-4ve.com/')).toContain('PUNYCODE');
    expect(codes('https://example.org:8443/')).toContain('NON_STANDARD_PORT');
    expect(codes('https://example.org:443/')).not.toContain('NON_STANDARD_PORT');
  });

  it('flags hidden redirects to another domain only', () => {
    expect(codes('https://site.com/out?url=https://evil.xyz/login')).toContain('DOUBLE_SLASH_REDIRECT');
    expect(codes('https://site.com/out?next=https://site.com/home')).not.toContain('DOUBLE_SLASH_REDIRECT');
    expect(codes('https://site.com//evil.xyz')).toContain('DOUBLE_SLASH_REDIRECT');
  });

  it('flags keywords only when enough different ones appear', () => {
    expect(codes('https://example.com/login')).not.toContain('KEYWORD');
    expect(codes('https://secure-login.example.com/verify-account')).toContain('KEYWORD');
  });

  it('blocklist forces HIGH regardless of score', () => {
    const r = run('https://www.harmless-looking.com/', ['harmless-looking.com']);
    expect(r.riskLevel).toBe('HIGH');
    expect(r.indicators[0].code).toBe('DOMAIN_BLOCKLIST');
  });

  it('a clean URL has no indicators and LOW risk', () => {
    const r = run('https://example.org/about');
    expect(r.riskLevel).toBe('LOW');
    expect(r.indicators).toEqual([]);
    expect(r.score).toBe(0);
  });

  it('allowlist lowers the score but is never shown as an indicator', () => {
    const r = run('https://accounts.google.com/signin/verify-account');
    expect(r.indicators.map((i) => i.code)).not.toContain('DOMAIN_ALLOWLIST');
    expect(r.riskLevel).toBe('LOW');
  });

  it('classic phishing URL scores HIGH with explanations and recommendations', () => {
    const r = run('http://paypa1-secure-login.com.verify-account.xyz/signin?session=abc123');
    expect(r.riskLevel).toBe('HIGH');
    expect(r.indicators.length).toBeGreaterThan(1);
    for (const i of r.indicators) {
      expect(i.explanation).not.toMatch(/\{\w+\}/); // every placeholder filled
      expect(i.title.length).toBeGreaterThan(0);
    }
    // sorted by score descending
    const scores = r.indicators.map((i) => i.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(r.recommendations).toEqual(DEFAULTS.recommendations.HIGH);
  });

  it('caps score at 100 and never below 0', () => {
    const big: EvaluableRule[] = [1, 2, 3].map(() => ({ type: 'NO_HTTPS', userTitle: 't', userExplanation: 'e', severity: 'LOW', score: 50, forceHigh: false, config: {} }) as EvaluableRule);
    expect(evaluate(analyzeUrl('http://a.com', MAX), big, { blocklist: new Set() }, DEFAULTS.scoring, DEFAULTS.recommendations, 1).score).toBe(100);
    const neg: EvaluableRule[] = [{ type: 'NO_HTTPS', userTitle: 't', userExplanation: 'e', severity: 'LOW', score: -50, forceHigh: false, config: {} } as EvaluableRule];
    expect(evaluate(analyzeUrl('http://a.com', MAX), neg, { blocklist: new Set() }, DEFAULTS.scoring, DEFAULTS.recommendations, 1).score).toBe(0);
  });

  it('skips rules with invalid config instead of crashing', () => {
    const bad = [{ type: 'URL_LENGTH', userTitle: 't', userExplanation: 'e', severity: 'LOW', score: 50, forceHigh: false, config: { maxLength: 'x' } }] as unknown as EvaluableRule[];
    expect(() => evaluate(analyzeUrl('http://a.com', MAX), bad, { blocklist: new Set() }, DEFAULTS.scoring, DEFAULTS.recommendations, 1)).not.toThrow();
  });
});

describe('Scoring thresholds', () => {
  it('maps scores to levels', () => {
    const s = { mediumThreshold: 30, highThreshold: 60 };
    expect(riskLevelFor(0, s)).toBe('LOW');
    expect(riskLevelFor(29, s)).toBe('LOW');
    expect(riskLevelFor(30, s)).toBe('MEDIUM');
    expect(riskLevelFor(59, s)).toBe('MEDIUM');
    expect(riskLevelFor(60, s)).toBe('HIGH');
  });
});

describe('Rule type registry', () => {
  it('every default rule has a valid config', () => {
    for (const r of DEFAULT_RULES) {
      const parsed = parseRuleConfig(r.type as keyof typeof RULE_TYPES, r.config);
      expect(parsed.success, `${r.type}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
    }
  });

  it('every type has a valid defaultConfig', () => {
    for (const [type, d] of Object.entries(RULE_TYPES)) {
      expect(d.configSchema.safeParse(d.defaultConfig).success, type).toBe(true);
    }
  });

  it('every default rule only uses placeholders its type fills', () => {
    const always = ['host', 'domain'];
    for (const r of DEFAULT_RULES as unknown as Rule[]) {
      const allowed = new Set([...always, ...RULE_TYPES[r.type].placeholders]);
      for (const m of r.userExplanation.matchAll(/\{(\w+)\}/g)) expect(allowed.has(m[1]), `${r.type} uses {${m[1]}}`).toBe(true);
    }
  });

  it('fills placeholders and leaves unknown ones', () => {
    expect(fillPlaceholders('{a} {match} {nope}', { match: 'x' })).toBe('{a} x {nope}');
  });
});
