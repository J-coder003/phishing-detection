import type { User } from '@prisma/client';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      /** Set by the auth middleware when a valid access token is present. */
      user?: Pick<User, 'id' | 'role' | 'status' | 'displayName' | 'email' | 'emailVerified' | 'tokenVersion'>;
    }
  }
}

export {};
