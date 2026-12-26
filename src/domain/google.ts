import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { DomainError } from './errors.ts';

export interface GoogleIdentity { sub: string; email: string; name: string; ownsEmail: boolean }
export interface GoogleSignIn { clientId: string; verify: (credential: string) => Promise<GoogleIdentity> }

/** Checks the signed note that Google's button hands to the browser. No client secret is involved. */
export function createGoogleSignIn(clientId: string, keys: JWTVerifyGetKey = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))): GoogleSignIn {
  return {
    clientId,
    verify: async (credential) => {
      const { payload } = await jwtVerify(credential, keys, {
        // The audience check stops a note issued to another website from being replayed here.
        audience: clientId, issuer: ['https://accounts.google.com', 'accounts.google.com'], algorithms: ['RS256'], requiredClaims: ['sub', 'email', 'exp'],
      }).catch((error) => {
        console.warn('Google sign-in refused:', error instanceof Error ? error.message : error);
        throw new DomainError('GOOGLE_SIGN_IN_FAILED', 'Google sign-in did not work. Try again.', {}, 401);
      });
      const email = String(payload.email).toLowerCase();
      if (payload.email_verified !== true) throw new DomainError('EMAIL_NOT_VERIFIED', 'Verify this email with Google first.', {}, 401);
      // Google only vouches for current ownership of Gmail and Workspace addresses.
      return { sub: payload.sub!, email, name: String(payload.name ?? ''), ownsEmail: email.endsWith('@gmail.com') || !!payload.hd };
    },
  };
}
