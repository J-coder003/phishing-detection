import type { ContentStatus, ReportReason, ReportStatus, RiskLevel, Role } from './types';

const dtf = new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const df = new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', year: 'numeric' });

/** "Dec 05, 2026 10:24" in local time (design screen 3). */
export function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return '—';
  const p = Object.fromEntries(dtf.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.month} ${p.day}, ${p.year} ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}
export function fmtDate(iso: string | null | undefined) {
  if (!iso) return '—';
  return df.format(new Date(iso));
}
export function fmtNum(n: number | null | undefined) {
  return n === null || n === undefined ? '—' : n.toLocaleString('en-US');
}
export function fmtPct(n: number | null | undefined) {
  return n === null || n === undefined ? '—' : `${Math.round(n * 10) / 10}%`;
}

export const RISK_LABEL: Record<RiskLevel, string> = {
  LOW: 'Low risk',
  MEDIUM: 'Medium risk: be careful',
  HIGH: 'High risk: likely phishing',
};
export const RISK_SHORT: Record<RiskLevel, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High' };

export const REASON_LABEL: Record<ReportReason, string> = {
  PHISHING: 'Tries to steal logins or personal info',
  SCAM: 'Fake shop, investment or prize scam',
  MALWARE: 'Tries to download harmful files',
  IMPERSONATION: 'Pretends to be a bank, school or company',
  FALSE_POSITIVE: 'This site is legitimate but was flagged',
  OTHER: 'Something else',
};
export const REASON_SHORT: Record<ReportReason, string> = {
  PHISHING: 'Phishing',
  SCAM: 'Scam',
  MALWARE: 'Malware',
  IMPERSONATION: 'Impersonation',
  FALSE_POSITIVE: 'Wrongly flagged',
  OTHER: 'Other',
};
export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  PENDING: 'Pending review',
  NEEDS_INFO: 'Needs more info',
  CONFIRMED: 'Confirmed',
  REJECTED: 'Rejected',
};
export const ROLE_LABEL: Record<Role, string> = {
  USER: 'User',
  CONTENT_ADMIN: 'Content admin',
  SECURITY_ADMIN: 'Security admin',
  SUPER_ADMIN: 'Super admin',
};
export const STATUS_LABEL: Record<ContentStatus, string> = { DRAFT: 'Draft', PUBLISHED: 'Published', ARCHIVED: 'Archived' };

export function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export function firstName(name: string) {
  return name.split(/\s+/)[0] || name;
}

export function slugify(s: string) {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 100);
}
