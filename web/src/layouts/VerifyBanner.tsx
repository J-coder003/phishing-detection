import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { api } from '../lib/api';
import { errText, useToast } from '../components/ui';

const KEY = 'sentry.verifyBannerDismissed';

/** §2.1: unverified users see a dismissible "Verify your email" banner. */
export function VerifyBanner() {
  const { user } = useAuth();
  const toast = useToast();
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(KEY) === '1');
  const [sending, setSending] = useState(false);
  if (!user || user.emailVerified || dismissed) return null;
  return (
    <div className="banner-verify" role="status">
      <span>
        <b>Verify your email to secure your account.</b> We sent a link to {user.email}.
      </span>
      <span className="row">
        <button
          disabled={sending}
          onClick={async () => {
            setSending(true);
            try {
              await api.post('/auth/resend-verification');
              toast('Verification email sent. Check your inbox.');
            } catch (e) {
              toast(errText(e), true);
            } finally {
              setSending(false);
            }
          }}
        >
          {sending ? 'Sending…' : 'Resend email'}
        </button>
        <button
          aria-label="Dismiss"
          onClick={() => {
            sessionStorage.setItem(KEY, '1');
            setDismissed(true);
          }}
        >
          Dismiss
        </button>
      </span>
    </div>
  );
}
