import type { Article, Category, Scan, User } from '@prisma/client';
import { getSetting } from './settings';

export function userDto(u: Pick<User, 'id' | 'displayName' | 'email' | 'role' | 'status' | 'emailVerified' | 'createdAt'>) {
  return {
    id: u.id,
    displayName: u.displayName,
    email: u.email,
    role: u.role,
    status: u.status,
    emailVerified: u.emailVerified,
    createdAt: u.createdAt,
  };
}

export async function scanDto(s: Scan) {
  const { disclaimerText } = await getSetting('system');
  return {
    id: s.id,
    submittedUrl: s.submittedUrl,
    normalizedUrl: s.normalizedUrl,
    host: s.host,
    registrableDomain: s.registrableDomain,
    riskLevel: s.riskLevel,
    score: s.score,
    indicators: s.indicators,
    recommendations: s.recommendations,
    disclaimer: disclaimerText,
    ruleSetVersion: s.ruleSetVersion,
    saved: s.userId !== null,
    createdAt: s.createdAt,
  };
}

export function scanListItemDto(s: Pick<Scan, 'id' | 'submittedUrl' | 'host' | 'riskLevel' | 'score' | 'indicatorCodes' | 'createdAt'>) {
  return {
    id: s.id,
    submittedUrl: s.submittedUrl,
    host: s.host,
    riskLevel: s.riskLevel,
    score: s.score,
    indicatorCount: s.indicatorCodes.length,
    createdAt: s.createdAt,
  };
}

export const categoryRef = (c: Pick<Category, 'slug' | 'name'>) => ({ slug: c.slug, name: c.name });

export function articleListDto(a: Article & { category: Category }) {
  return {
    id: a.id,
    slug: a.slug,
    title: a.title,
    summary: a.summary,
    category: categoryRef(a.category),
    coverImageUrl: a.coverImageUrl,
    readingTimeMinutes: a.readingTimeMinutes,
    publishedAt: a.publishedAt,
  };
}

export const userRef = (u: Pick<User, 'id' | 'displayName'> | null | undefined) => (u ? { id: u.id, displayName: u.displayName } : null);
