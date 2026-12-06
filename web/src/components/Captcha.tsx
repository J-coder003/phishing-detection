import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext';

// Renders the CAPTCHA widget named by GET /config/public → captchaProvider (§1, §2.10).
const SCRIPTS = {
  turnstile: { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', global: 'turnstile' },
  hcaptcha: { src: 'https://js.hcaptcha.com/1/api.js?render=explicit', global: 'hcaptcha' },
  recaptcha: { src: 'https://www.google.com/recaptcha/api.js?render=explicit', global: 'grecaptcha' },
} as const;

type Widget = { render: (el: HTMLElement, opts: Record<string, unknown>) => unknown };

const loaded: Record<string, Promise<void>> = {};
function loadScript(src: string) {
  if (!loaded[src]) {
    loaded[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('CAPTCHA failed to load'));
      document.head.appendChild(s);
    });
  }
  return loaded[src];
}

export function Captcha({ onToken }: { onToken: (token: string | undefined) => void }) {
  const { config } = useAuth();
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const provider = config.captchaProvider;
  const siteKey = config.captchaSiteKey;
  const cb = useRef(onToken);
  cb.current = onToken;

  useEffect(() => {
    if (!provider || !siteKey || !ref.current) return;
    const { src, global } = SCRIPTS[provider];
    let cancelled = false;
    loadScript(src)
      .then(async () => {
        const w = window as unknown as Record<string, Widget & { ready?: (f: () => void) => void }>;
        // reCAPTCHA needs ready(); the others are usable once loaded.
        for (let i = 0; i < 50 && !w[global]?.render; i++) await new Promise((r) => setTimeout(r, 100));
        const api = w[global];
        if (cancelled || !api || !ref.current) return;
        const render = () =>
          api.render(ref.current!, {
            sitekey: siteKey,
            callback: (t: string) => cb.current(t),
            'expired-callback': () => cb.current(undefined),
            'error-callback': () => cb.current(undefined),
          });
        if (api.ready) api.ready(render);
        else render();
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [provider, siteKey]);

  if (!provider || !siteKey) {
    return <p className="small muted">Verification is required, but it isn't available right now. Please try again later.</p>;
  }
  return (
    <div className="stack sm">
      <p className="small strong">Please complete the verification, then submit again.</p>
      <div ref={ref} />
      {failed && <p className="small text-high">The verification widget couldn't load. Check your connection or disable blockers.</p>}
    </div>
  );
}
