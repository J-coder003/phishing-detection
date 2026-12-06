import { Router } from 'express';
import { captchaConfigured, env } from '../../config/env';
import { getSetting } from '../../lib/settings';

export const configRouter = Router();

configRouter.get('/public', async (_req, res) => {
  const s = await getSetting('system');
  res.json({
    data: {
      captchaSiteKey: captchaConfigured ? env.CAPTCHA_SITE_KEY || null : null,
      captchaProvider: captchaConfigured ? env.CAPTCHA_PROVIDER : null,
      disclaimerText: s.disclaimerText,
      privacyNoticeUrl: '/privacy',
      maxUrlLength: s.maxUrlLength,
    },
  });
});
