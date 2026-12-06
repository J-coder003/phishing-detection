// Shapes from docs/API.md. Only the fields the UI uses are typed strictly.

export type Role = 'USER' | 'CONTENT_ADMIN' | 'SECURITY_ADMIN' | 'SUPER_ADMIN';
export type UserStatus = 'ACTIVE' | 'SUSPENDED';
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type Severity = RiskLevel;
export type ContentStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type QuestionType = 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE' | 'TRUE_FALSE';
export type ReportReason = 'PHISHING' | 'SCAM' | 'MALWARE' | 'IMPERSONATION' | 'FALSE_POSITIVE' | 'OTHER';
export type ReportStatus = 'PENDING' | 'NEEDS_INFO' | 'CONFIRMED' | 'REJECTED';

export interface Meta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
export interface Paged<T> {
  data: T[];
  meta: Meta;
}

export interface User {
  id: string;
  displayName: string;
  email: string;
  role: Role;
  status?: UserStatus;
  emailVerified: boolean;
  createdAt: string;
}

export interface PublicConfig {
  captchaSiteKey: string | null;
  captchaProvider: 'turnstile' | 'hcaptcha' | 'recaptcha' | null;
  disclaimerText: string;
  privacyNoticeUrl: string;
  maxUrlLength: number;
}

export interface Indicator {
  code: string;
  title: string;
  explanation: string;
  severity: Severity;
  score: number;
}

export interface ScanResult {
  id: string | null;
  submittedUrl: string;
  normalizedUrl: string;
  host: string;
  registrableDomain: string;
  riskLevel: RiskLevel;
  score: number;
  indicators: Indicator[];
  recommendations: string[];
  disclaimer: string;
  ruleSetVersion: number;
  saved: boolean;
  createdAt: string;
}

export interface ScanListItem {
  id: string;
  submittedUrl: string;
  host: string;
  riskLevel: RiskLevel;
  score: number;
  indicatorCount: number;
  createdAt: string;
  user?: { id: string; displayName: string } | null;
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  articleCount: number;
  quizCount?: number;
  sortOrder: number;
}

export interface ArticleSummary {
  id: string;
  slug: string;
  title: string;
  summary: string;
  category: { slug: string; name: string; id?: string };
  coverImageUrl: string | null;
  readingTimeMinutes: number;
  publishedAt: string | null;
}

export interface Article extends ArticleSummary {
  body: string;
  author?: { displayName: string } | null;
  relatedQuizId: string | null;
  updatedAt: string;
}

export interface AdminArticle extends Article {
  status: ContentStatus;
  createdBy?: { id: string; displayName: string } | null;
  updatedBy?: { id: string; displayName: string } | null;
  createdAt: string;
}

export interface QuizSummary {
  id: string;
  title: string;
  description: string | null;
  category: { slug: string; name: string } | null;
  questionCount: number;
  passMarkPercent: number;
  myBestScorePercent: number | null;
  myAttemptCount: number | null;
}

export interface QuizOption {
  id: string;
  text: string;
}
export interface QuizQuestion {
  id: string;
  type: QuestionType;
  text: string;
  imageUrl: string | null;
  options: QuizOption[];
}
export interface Quiz {
  id: string;
  title: string;
  description: string | null;
  passMarkPercent: number;
  questions: QuizQuestion[];
}

export interface AttemptResultItem {
  questionId: string;
  questionText: string;
  type: QuestionType;
  options: QuizOption[];
  correct: boolean;
  selectedOptionIds: string[];
  correctOptionIds: string[];
  explanation: string | null;
}
export interface AttemptResult {
  attemptId: string | null;
  quizId: string;
  quizTitle?: string;
  scorePercent: number;
  correctCount: number;
  totalCount: number;
  passed: boolean;
  saved: boolean;
  results: AttemptResultItem[];
  completedAt: string;
}

export interface AttemptListItem {
  attemptId: string;
  quiz: { id: string; title: string };
  scorePercent: number;
  passed: boolean;
  completedAt: string;
}

export interface Progress {
  articlesRead: number;
  articlesTotal: number;
  quizzesPassed: number;
  quizzesTotal: number;
  averageScorePercent: number | null;
  firstAttemptAveragePercent: number | null;
  latestAttemptAveragePercent: number | null;
  scansTotal: number;
  scansByRisk: Record<RiskLevel, number>;
  byCategory: { slug: string; name: string; articlesRead: number; articlesTotal: number; bestQuizScorePercent: number | null }[];
}

export interface MyReport {
  id: string;
  url: string;
  domain: string;
  reason: ReportReason;
  status: ReportStatus;
  createdAt: string;
  reviewedAt: string | null;
}

export interface Actor {
  id: string;
  displayName: string;
  role?: Role;
}

export interface RuleTypeField {
  name: string;
  label: string;
  kind: 'number' | 'boolean' | 'stringList' | 'numberList' | 'enum';
  options?: string[];
  help?: string;
  min?: number;
  max?: number;
  step?: number;
}
export interface RuleType {
  type: string;
  label: string;
  description: string;
  fields: RuleTypeField[];
  defaultConfig: Record<string, unknown>;
  placeholders: string[];
}

export interface Rule {
  id: string;
  type: string;
  name: string;
  description: string | null;
  userTitle: string;
  userExplanation: string;
  severity: Severity;
  score: number;
  forceHigh: boolean;
  enabled: boolean;
  config: Record<string, unknown>;
  version: number;
  matchCount30d?: number;
  updatedBy?: Actor | null;
  updatedAt: string;
}

export interface RuleHistoryItem {
  version: number;
  changes: Record<string, [unknown, unknown]>;
  changedBy: Actor | null;
  changedAt: string;
}

export interface AdminReport {
  id: string;
  url: string;
  domain: string;
  reason: ReportReason;
  comment: string | null;
  reporter: Actor | null;
  scan: { id: string; riskLevel: RiskLevel; score: number } | null;
  sameDomainReportCount: number;
  status: ReportStatus;
  createdAt: string;
  reviewNotes?: string | null;
  reviewedBy?: Actor | null;
  reviewedAt?: string | null;
}

export interface BlocklistItem {
  id: string;
  domain: string;
  source: 'REPORT' | 'MANUAL';
  reportId?: string | null;
  addedBy: Actor | null;
  createdAt: string;
  note: string | null;
}

export interface AdminUser {
  id: string;
  displayName: string;
  email: string;
  role: Role;
  status: UserStatus;
  emailVerified: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  stats?: { scans: number; quizAttempts: number; reports: number };
}

export interface SystemSettings {
  disclaimerText: string;
  captchaEnabled: { scans: boolean; reports: boolean; register: boolean };
  rateLimits: { scansGuestPerMinute: number; scansUserPerMinute: number; reportsGuestPerHour: number; reportsUserPerHour: number };
  retention: { guestScansDays: number; userScansDays: number; auditLogDays: number };
  maxUrlLength: number;
  captchaAvailable: boolean;
  updatedBy: Actor | null;
  updatedAt: string | null;
}

export interface AuditEntry {
  id: string;
  actor: Actor | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  metadata: unknown;
  ipAddress: string | null;
  createdAt: string;
}

export interface StatsOverview {
  range: { from: string; to: string };
  scans?: {
    total: number;
    rejected: number;
    successRatePercent: number | null;
    medianResponseMs: number | null;
    byRisk: Record<RiskLevel, number>;
    guestVsUser: { guest: number; user: number };
    topIndicators: { code: string; title: string; count: number }[];
    topDomains: { domain: string; count: number; maxRisk: RiskLevel }[];
  };
  users: { total: number; newInRange: number; activeInRange: number };
  learning: {
    articleReads: number;
    quizAttempts: number;
    usersCompletedAtLeastOneQuiz: number;
    averageScorePercent: number | null;
    averageImprovementPercent: number | null;
  };
  reports?: { total: number; pending: number; reviewed: number; reviewedPercent: number | null; confirmed: number };
}

export interface AdminQuizQuestionInput {
  id?: string;
  type: QuestionType;
  text: string;
  imageUrl: string | null;
  explanation: string | null;
  options: { id?: string; text: string; isCorrect: boolean }[];
}
export interface AdminQuiz {
  id: string;
  title: string;
  description: string | null;
  categoryId?: string;
  category: { id: string; slug: string; name: string } | null;
  passMarkPercent: number;
  status: ContentStatus;
  questions: AdminQuizQuestionInput[];
  attemptCount?: number;
  questionCount?: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
