import { Router } from 'express';
import { ADMIN_ROLES, requireRole } from '../../middleware/auth';
import { adminContentRouter } from './content';
import { adminQuizzesRouter } from './quizzes';
import { adminRulesRouter } from './rules';
import { adminSecurityRouter } from './security';
import { adminUsersRouter } from './users';
import { adminSystemRouter } from './system';
import { adminStatsRouter } from './stats';

export const adminRouter = Router();

// Any admin role passes this first gate; finer role checks follow.
adminRouter.use(requireRole(...ADMIN_ROLES));

const contentAdmins = requireRole('CONTENT_ADMIN', 'SUPER_ADMIN');
const securityAdmins = requireRole('SECURITY_ADMIN', 'SUPER_ADMIN');

// Routers mounted at a path guard themselves internally.
adminRouter.use('/quizzes', adminQuizzesRouter); // content admins
adminRouter.use('/users', adminUsersRouter); // super admin
adminRouter.use('/stats', adminStatsRouter); // any admin (content admins see a subset)

// These routers share the /admin root, so their guards are bound to their path prefixes here.
adminRouter.use(['/categories', '/articles', '/uploads'], contentAdmins);
adminRouter.use(['/rules', '/scoring', '/recommendations', '/reports', '/blocklist', '/scans'], securityAdmins);
adminRouter.use(adminContentRouter);
adminRouter.use(adminRulesRouter);
adminRouter.use(adminSecurityRouter);
adminRouter.use(adminSystemRouter); // /settings (super admin), /audit-logs (security + super): per-route guards
