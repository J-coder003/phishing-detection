import type { RiskLevel, Rule, Severity } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { getSetting, invalidateSettings, type Recommendations, type Scoring } from '../lib/settings';
import { logger } from '../lib/logger';
import { RULE_TYPES, fillPlaceholders, parseRuleConfig, type EvalContext } from './ruleTypes';
import type { AnalyzedUrl } from './url';

export interface Indicator {
  code: string; // the rule type, e.g. LOOKALIKE_DOMAIN
  title: string;
  explanation: string;
  severity: Severity;
  score: number;
}

export interface Assessment {
  riskLevel: RiskLevel;
  score: number;
  indicators: Indicator[];
  indicatorCodes: string[];
  recommendations: string[];
  ruleSetVersion: number;
}

/** The subset of a Rule needed for evaluation; also used for unsaved draft rules in the tester. */
export type EvaluableRule = Pick<Rule, 'type' | 'userTitle' | 'userExplanation' | 'severity' | 'score' | 'forceHigh' | 'config'> & {
  id?: string;
};

// ── Cache of the active rule set ──

interface Snapshot {
  rules: EvaluableRule[];
  blocklist: Set<string>;
  scoring: Scoring;
  recommendations: Recommendations;
  ruleSetVersion: number;
  loadedAt: number;
}

const CACHE_MS = 30_000;
let snapshot: Snapshot | null = null;
let loading: Promise<Snapshot> | null = null;

/** Call after any change to rules, scoring, recommendations or the blocklist. */
export function invalidateEngine(): void {
  snapshot = null;
  // Settings may have been written inside a transaction; clear again now that it has committed.
  invalidateSettings();
}

async function loadSnapshot(): Promise<Snapshot> {
  const [rules, blocked, scoring, recommendations, ruleSet] = await Promise.all([
    prisma.rule.findMany({ where: { enabled: true }, orderBy: { createdAt: 'asc' } }),
    prisma.blocklistEntry.findMany({ select: { domain: true } }),
    getSetting('scoring'),
    getSetting('recommendations'),
    getSetting('ruleSet'),
  ]);
  return {
    rules,
    blocklist: new Set(blocked.map((b) => b.domain)),
    scoring,
    recommendations,
    ruleSetVersion: ruleSet.version,
    loadedAt: Date.now(),
  };
}

export async function getSnapshot(): Promise<Snapshot> {
  if (snapshot && Date.now() - snapshot.loadedAt < CACHE_MS) return snapshot;
  loading ??= loadSnapshot().finally(() => {
    loading = null;
  });
  snapshot = await loading;
  return snapshot;
}

// ── Evaluation ──

export function riskLevelFor(score: number, scoring: Scoring): RiskLevel {
  if (score >= scoring.highThreshold) return 'HIGH';
  if (score >= scoring.mediumThreshold) return 'MEDIUM';
  return 'LOW';
}

const SEVERITY_ORDER: Record<Severity, number> = { HIGH: 3, MEDIUM: 2, LOW: 1 };

export function evaluate(
  u: AnalyzedUrl,
  rules: EvaluableRule[],
  ctx: EvalContext,
  scoring: Scoring,
  recommendations: Recommendations,
  ruleSetVersion: number,
): Assessment {
  let total = 0;
  let forceHigh = false;
  const indicators: Indicator[] = [];

  for (const rule of rules) {
    const def = RULE_TYPES[rule.type];
    if (!def) continue;
    const parsed = parseRuleConfig(rule.type, rule.config);
    if (!parsed.success) {
      logger.warn({ ruleId: rule.id, type: rule.type }, 'Skipping rule with invalid config');
      continue;
    }
    let values;
    try {
      values = def.evaluate(u, parsed.data, ctx);
    } catch (err) {
      logger.error({ err, ruleId: rule.id, type: rule.type }, 'Rule evaluation failed');
      continue;
    }
    if (!values) continue;

    const filled = { host: u.host, domain: u.registrableDomain ?? u.host, ...values };
    total += rule.score;
    if (rule.forceHigh) forceHigh = true;
    // Negative-score rules (allowlist) lower the score but are not "warning signs".
    if (rule.score > 0) {
      indicators.push({
        code: rule.type,
        title: fillPlaceholders(rule.userTitle, filled),
        explanation: fillPlaceholders(rule.userExplanation, filled),
        severity: rule.severity,
        score: rule.score,
      });
    }
  }

  const score = Math.max(0, Math.min(100, total));
  const riskLevel = forceHigh ? 'HIGH' : riskLevelFor(score, scoring);
  indicators.sort((a, b) => b.score - a.score || SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);

  return {
    riskLevel,
    score,
    indicators,
    indicatorCodes: [...new Set(indicators.map((i) => i.code))],
    recommendations: recommendations[riskLevel],
    ruleSetVersion,
  };
}

/** Evaluate against the live, cached rule set. Optionally add one unsaved draft rule (rule tester). */
export async function assess(u: AnalyzedUrl, extraRule?: EvaluableRule): Promise<Assessment> {
  const s = await getSnapshot();
  const rules = extraRule ? [...s.rules.filter((r) => !extraRule.id || r.id !== extraRule.id), extraRule] : s.rules;
  return evaluate(u, rules, { blocklist: s.blocklist }, s.scoring, s.recommendations, s.ruleSetVersion);
}
