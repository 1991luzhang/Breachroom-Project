import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { NextFunction, Request, Response } from 'express';
import type { ServerConfig } from './config';
import type { StructuredLogger } from './logger';

export interface AuthenticatedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  authTimeSeconds?: number | null;
  signInProvider?: string | null;
}

export type TokenVerifier = (idToken: string) => Promise<AuthenticatedUser>;

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      authUser?: AuthenticatedUser | null;
    }
  }
}

export function createFirebaseTokenVerifier(config: ServerConfig): TokenVerifier {
  let initialized = false;

  const ensureAuth = () => {
    if (!config.firebaseProjectId) {
      throw new Error('Firebase projectId is not configured on the server.');
    }
    if (!initialized) {
      const app = getApps().length
        ? getApp()
        : initializeApp({
            projectId: config.firebaseProjectId,
          });
      initialized = true;
      return getAuth(app);
    }
    return getAuth(getApp());
  };

  return async (idToken: string): Promise<AuthenticatedUser> => {
    const auth = ensureAuth();
    // verifyIdToken without checkRevoked=true verifies cryptographic signature & expiry
    // using Google public keys and needs no GCP IAM role.
    const decoded = await auth.verifyIdToken(idToken);
    const rawAuthTime = (decoded as { auth_time?: unknown }).auth_time;
    const authTimeSeconds =
      typeof rawAuthTime === 'number' && Number.isFinite(rawAuthTime) ? rawAuthTime : null;
    const signInProvider =
      typeof decoded.firebase?.sign_in_provider === 'string'
        ? decoded.firebase.sign_in_provider
        : null;
    return {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : null,
      emailVerified: Boolean(decoded.email_verified),
      name: typeof decoded.name === 'string' ? decoded.name : null,
      authTimeSeconds,
      signInProvider,
    };
  };
}

export function extractBearerToken(req: Request): string | null {
  const raw = req.header('authorization');
  if (!raw) return null;
  const match = raw.match(/^Bearer\s+(\S+)$/i);
  if (!match) return '';
  return match[1].trim();
}

export function createAuthMiddleware(verifier: TokenVerifier, logger: StructuredLogger) {
  const optionalAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req);
    if (token === null) {
      req.authUser = null;
      next();
      return;
    }

    if (!token || token.length > 4096) {
      res.status(401).json({ error: 'Invalid authentication token format.' });
      return;
    }

    try {
      req.authUser = await verifier(token);
      next();
    } catch {
      logger.warn('auth_token_rejected', {
        requestId: req.requestId,
      });
      res.status(401).json({ error: 'Authentication token is invalid or expired.' });
    }
  };

  const requireAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Sign in to access this endpoint.' });
      return;
    }
    if (token.length > 4096) {
      res.status(401).json({ error: 'Invalid authentication token format.' });
      return;
    }

    try {
      req.authUser = await verifier(token);
      next();
    } catch {
      logger.warn('auth_required_rejected', {
        requestId: req.requestId,
      });
      res.status(401).json({ error: 'Authentication token is invalid or expired.' });
    }
  };

  return { optionalAuth, requireAuth };
}
