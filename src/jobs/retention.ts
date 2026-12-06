import { prisma } from '../lib/prisma';
import { getSetting } from '../lib/settings';
import { logger } from '../lib/logger';

const DAY = 86_400_000;

/** Delete records older than the retention periods in settings (BRD B9 privacy requirement). */
export async function runRetention(now = new Date()) {
  const { retention } = await getSetting('system');
  const before = (days: number) => new Date(now.getTime() - days * DAY);

  const [guestScans, userScans, rejections, audit, tokens, oneTime] = await prisma.$transaction([
    prisma.scan.deleteMany({ where: { userId: null, createdAt: { lt: before(retention.guestScansDays) } } }),
    prisma.scan.deleteMany({ where: { userId: { not: null }, createdAt: { lt: before(retention.userScansDays) } } }),
    prisma.scanRejection.deleteMany({ where: { createdAt: { lt: before(retention.guestScansDays) } } }),
    prisma.auditLog.deleteMany({ where: { createdAt: { lt: before(retention.auditLogDays) } } }),
    prisma.refreshToken.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { revokedAt: { lt: before(1) } }] } }),
    prisma.oneTimeToken.deleteMany({ where: { expiresAt: { lt: before(1) } } }),
  ]);
  const result = {
    guestScans: guestScans.count,
    userScans: userScans.count,
    rejections: rejections.count,
    auditLogs: audit.count,
    refreshTokens: tokens.count,
    oneTimeTokens: oneTime.count,
  };
  logger.info(result, 'Retention cleanup finished');
  return result;
}

export function scheduleRetention(): NodeJS.Timeout {
  const run = () => runRetention().catch((err) => logger.error({ err }, 'Retention cleanup failed'));
  setTimeout(run, 60_000).unref(); // shortly after start-up
  const timer = setInterval(run, DAY);
  timer.unref();
  return timer;
}
