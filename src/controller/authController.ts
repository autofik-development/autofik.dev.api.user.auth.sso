import jwt from 'jsonwebtoken';
import jwksRsa from 'jwks-rsa';
import crypto from 'crypto';
import { Response } from 'express';
import { getRedisClient, AuthentikClient } from '../config';
import { AuthentikServiceUtiles } from '../utils/authentikUtiles';
import { SessionServiceUtiles } from '../utils/sessionUtiles';
import { UserService } from '../services/userService';
import { generateCodeChallenge, generateCodeVerifier } from '../utils/pkce';
import { AuthError, ErrorCodeUtiles } from '../utils';
import { AppDataSource } from '../config';
import { User, VerifyToken } from '../entities';
import { TokenStatus, LoginType } from '../enum';

const baseUrl = (process.env.AUTHENTIK_URL || '').replace(/\/$/, '');
const slug = process.env.AUTHENTIK_APP_SLUG || 'authentik-user';
const jwksClient = jwksRsa({
  jwksUri: `${baseUrl}/application/o/${slug}/jwks/`,
  cache: true,
  rateLimit: true,
});

export class AuthController {
  private authentikService: AuthentikServiceUtiles;
  private sessionService: SessionServiceUtiles;
  private userService: UserService;
  private client: AuthentikClient;

  constructor() {
    this.authentikService = new AuthentikServiceUtiles();
    this.sessionService = new SessionServiceUtiles();
    this.userService = new UserService();
    const env = (name: string) => {
      const v = process.env[name];
      if (!v) throw new Error(`Missing required environment variable: ${name}`);
      return v;
    };
    this.client = new AuthentikClient({
      baseUrl: env('AUTHENTIK_URL'),
      clientId: env('AUTHENTIK_CLIENT_ID'),
      clientSecret: env('AUTHENTIK_CLIENT_SECRET'),
      redirectUri: env('AUTHENTIK_REDIRECT_URI'),
      apiToken: env('AUTHENTIK_API_TOKEN'),
      appSlug: env('AUTHENTIK_APP_SLUG'),
      publicClient: String(process.env.AUTHENTIK_PUBLIC_CLIENT || '').toLowerCase() === 'true',
    });

    this.authorize = this.authorize.bind(this);
    this.callback = this.callback.bind(this);
    this.validateLoginToken = this.validateLoginToken.bind(this);
  }

  private requireEnv(name: string): string {
    const v = process.env[name];
    if (!v) throw new Error(`Missing required environment variable: ${name}`);
    return v;
  }

  async authorize(req: { query: { redirect_uri?: string; login_token?: string } }, res: Response): Promise<void> {
    try {
      const redirectUri = req.query.redirect_uri;
      if (!redirectUri || typeof redirectUri !== 'string') {
        res.status(400).json({ error: 'redirect_uri is required', code: ErrorCodeUtiles.INVALID_REQUEST.code });
        return;
      }

      const codeVerifier = generateCodeVerifier();
      const codeChallenge = generateCodeChallenge(codeVerifier);
      const state = crypto.randomUUID();

      const pkceState = {
        codeVerifier,
        redirectUri,
        loginToken: req.query.login_token,
        createdAt: Date.now(),
      };

      const redis = getRedisClient();
      await redis.setex(`pkce:${state}`, 600, JSON.stringify(pkceState));

      const authUrl = this.client.getAuthorizationUrl(codeChallenge, state, redirectUri);
      res.json({
        redirectUrl: authUrl,
        state,
        authorizationParams: {
          response_type: 'code',
          client_id: process.env.AUTHENTIK_CLIENT_ID,
          redirect_uri: redirectUri,
          scope: 'openid profile email offline_access',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          state,
        },
      });
    } catch (err) {
      this.handleError(res, err);
    }
  }

  async callback(req: { query: { code?: string; state?: string; error?: string; error_description?: string } }, res: Response): Promise<void> {
    try {
      const { code, state, error, error_description } = req.query;

      if (error) {
        res.status(400).json({ error: error_description || error, code: ErrorCodeUtiles.INVALID_REQUEST.code });
        return;
      }

      if (!code || !state) {
        res.status(400).json({ error: 'Missing code or state', code: ErrorCodeUtiles.INVALID_REQUEST.code });
        return;
      }

      const redis = getRedisClient();
      const stored = await redis.get(`pkce:${state}`);
      if (!stored) {
        res.status(400).json({ error: 'Invalid or expired state', code: ErrorCodeUtiles.INVALID_REQUEST.code });
        return;
      }
      
      const pkceData = JSON.parse(stored);
      const codeVerifier = pkceData.codeVerifier;
      const redirectUri = pkceData.redirectUri;
      const loginToken = pkceData.loginToken;

      console.log('Callback state:', state);
      console.log('PKCE data:', pkceData);
      console.log('Redirect URI:', redirectUri);
      console.log('Code:', code);

      if (loginToken) {
        const loginTokenData = await redis.get(`login_token:${loginToken}`);
        if (!loginTokenData) {
          res.status(400).json({ error: 'Invalid or expired login token', code: ErrorCodeUtiles.INVALID_TOKEN.code });
          return;
        }
        await redis.del(`login_token:${loginToken}`);
      }

      const result = await this.client.exchangeCode(code as string, codeVerifier, redirectUri);
      console.log('Authentik exchangeCode result:', result);
      if (!result.success || !result.accessToken) {
        res.status(400).json({ error: result.error || 'Token exchange failed', code: ErrorCodeUtiles.AUTHENTIK_ERROR.code });
        return;
      }

      let userPhone: string | undefined;
      if (result.idToken) {
        try {
          const decoded = jwt.decode(result.idToken, { complete: true }) as { header?: { kid?: string } } | null;
          const kid = decoded?.header?.kid;
          if (kid) {
            const signingKey = await jwksClient.getSigningKey(kid);
            const publicKey = signingKey.getPublicKey();
            const payload = jwt.verify(result.idToken, publicKey, {
              issuer: `${baseUrl}/application/o/${slug}/`,
              audience: process.env.AUTHENTIK_CLIENT_ID,
            }) as Record<string, unknown>;
            userPhone = (payload.preferred_username as string | undefined) || undefined;
          }
        } catch {
          // ignore id_token parse errors
        }
      }

      const phone = userPhone ? `+${userPhone}` : undefined;
      if (!phone) {
        res.status(400).json({ error: 'Unable to identify user from token', code: ErrorCodeUtiles.INVALID_TOKEN.code });
        return;
      }

      let user = await this.userService.findByPhone(phone);
      if (!user) {
        user = await this.userService.createWithPhone(phone, LoginType.PHONE);
      }

      const sessionRepo = AppDataSource.getRepository(VerifyToken);
      let session = await sessionRepo.findOne({ where: { userId: user.id } });
      if (!session) {
        session = sessionRepo.create({ userId: user.id, deviceId: crypto.randomUUID() });
      }
      session.refreshToken = result.refreshToken;
      session.otpVerify = true;
      session.status = TokenStatus.SUCCESS;
      const savedSession = await sessionRepo.save(session);

      const expiresIn = result.expiresIn || 3600;
      const backendPayload = {
        sub: user.id,
        phone,
        sessionId: savedSession.id,
        authentikSub: user.authentikUserId,
      };

      const { signBackendJwt } = require('../utils');
      const accessToken = signBackendJwt(backendPayload, expiresIn);

      res.json({
        access_token: accessToken,
        refresh_token: result.refreshToken,
        id_token: result.idToken,
        expires_in: expiresIn,
        session_id: savedSession.id,
      });
    } catch (err) {
      this.handleError(res, err);
    }
  }

  async validateLoginToken(req: { query: { token?: string } }, res: Response): Promise<void> {
    try {
      const { token } = req.query;

      if (!token || typeof token !== 'string') {
        res.status(400).json({ error: 'token is required', code: ErrorCodeUtiles.INVALID_REQUEST.code });
        return;
      }

      const redis = getRedisClient();
      const data = await redis.get(`login_token:${token}`);

      if (!data) {
        res.status(400).json({ error: 'Invalid or expired login token', code: ErrorCodeUtiles.INVALID_TOKEN.code });
        return;
      }

      const parsed = JSON.parse(data);
      await redis.del(`login_token:${token}`);

      res.json({
        valid: true,
        userId: parsed.userId,
        phone: parsed.phone,
        deviceId: parsed.deviceId,
      });
    } catch (err) {
      this.handleError(res, err);
    }
  }

  private handleError(res: Response, err: unknown): void {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
      });
      return;
    }

    console.error(err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Internal server error',
    });
  }
}
