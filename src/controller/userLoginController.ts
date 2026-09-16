import crypto from 'crypto';
import { Request, Response } from 'express';
import { UserAuthService, VerifyOtpParams, VerifyOtpResult } from '../services';
import {
  AuthError,
  ErrorCodeUtiles,
  ApiResponse,
  extractNonUuidBearer,
  verifyLogoutToken,
} from '../utils';

export class UserLoginController {
  private authService: UserAuthService;

  constructor() {
    this.authService = new UserAuthService();

    this.requestTelegramOtp = this.requestTelegramOtp.bind(this);
    this.requestSmsOtp = this.requestSmsOtp.bind(this);
    this.verifySmsOtp = this.verifySmsOtp.bind(this);
    this.verifyTelegramOtp = this.verifyTelegramOtp.bind(this);
    this.resendOtp = this.resendOtp.bind(this);
    this.refreshSession = this.refreshSession.bind(this);
    this.logout = this.logout.bind(this);
    this.logoutAll = this.logoutAll.bind(this);
    this.backchannelLogout = this.backchannelLogout.bind(this);
    this.authStart = this.authStart.bind(this);
    this.authCallback = this.authCallback.bind(this);
    this.bootstrapSession = this.bootstrapSession.bind(this);
    this.authState = this.authState.bind(this);
  }

  /**
   * Where onboarding stands for the customer behind the bearer token.
   *
   * The app calls this straight after Authentik returns its tokens, in place of
   * the old session handover: the middleware has already verified the token and
   * provisioned the local user, so all that is left is to say which screen the
   * customer belongs on. Nothing is created or issued here.
   */
  async authState(req: Request, res: Response) {
    const state = 'user_auth_state';
    try {
      const auth = req.auth;
      if (!auth) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      }

      const result = await this.authService.onboardingState(auth.sub);

      return ApiResponse.success(
        res,
        {
          state: result.state,
          profileCompleted: result.profileCompleted,
          verified: result.verified,
          userId: auth.sub,
        },
        'Authentication state resolved successfully',
        'AUTH_STATE_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  private getClientInfo(req: Request) {
    return {
      ipAddress: req.ip || (req.headers['x-forwarded-for'] as string) || undefined,
      userAgent: req.get('user-agent') || undefined,
    };
  }

  private handleError(res: Response, err: unknown, state: string) {
    if (err instanceof AuthError) {
      return ApiResponse.failure(res, err.message, err.code, err.statusCode, state);
    }
    console.error(err);
    return ApiResponse.error(
      res,
      err instanceof Error ? err.message : 'Internal server error',
      'INTERNAL_SERVER_ERROR',
      500,
      undefined,
      state,
    );
  }

  private async handleOtpVerify(
    req: Request,
    res: Response,
    serviceFn: (params: VerifyOtpParams) => Promise<VerifyOtpResult>,
    successMsg: string,
    successCode: string,
    state: string,
  ) {
    try {
      const { phone, code, requestId, deviceId } = req.body || {};
      if (!code || (!phone && !requestId)) {
        return ApiResponse.failure(
          res,
          'code is required (phone or requestId)',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }
      const { ipAddress, userAgent } = this.getClientInfo(req);
      const serviceCode = (req.headers['service-code'] as string | undefined)?.trim();
      if (!serviceCode) {
        return ApiResponse.failure(
          res,
          'service-code header is required',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }
      const result = await serviceFn({
        phone: phone ? String(phone) : undefined,
        code: String(code),
        requestId: requestId ? String(requestId) : undefined,
        clientDeviceId: deviceId ? String(deviceId) : undefined,
        ipAddress,
        userAgent,
        serviceCode,
      });
      return ApiResponse.success(res, result, successMsg, successCode, 200, state);
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async requestTelegramOtp(req: Request, res: Response) {
    const state = 'user_otp_request_telegram';
    try {
      const { phone, appHash } = req.body || {};
      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400, state);
      }
      const result = await this.authService.requestOtp(
        String(phone),
        appHash ? String(appHash) : undefined,
        res.locals?.lang,
      );
      return ApiResponse.success(
        res,
        result,
        'OTP request sent successfully',
        'REQUEST_OTP_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async requestSmsOtp(req: Request, res: Response) {
    const state = 'user_otp_request_sms';
    try {
      const { phone, appHash } = req.body || {};
      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400, state);
      }
      const result = await this.authService.requestSmsOtp(
        String(phone),
        appHash ? String(appHash) : undefined,
        res.locals?.lang,
      );
      return ApiResponse.success(
        res,
        result,
        'SMS OTP request sent successfully',
        'REQUEST_SMS_OTP_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async verifyTelegramOtp(req: Request, res: Response) {
    return this.handleOtpVerify(
      req,
      res,
      this.authService.verifyOtp.bind(this.authService),
      'Telegram OTP verified successfully',
      'OTP_VERIFY_SUCCESS',
      'user_otp_verify_telegram',
    );
  }

  async verifySmsOtp(req: Request, res: Response) {
    return this.handleOtpVerify(
      req,
      res,
      this.authService.verifySmsOtp.bind(this.authService),
      'SMS OTP verified successfully',
      'SMS_OTP_VERIFY_SUCCESS',
      'user_otp_verify_sms',
    );
  }

  async resendOtp(req: Request, res: Response) {
    const state = 'user_otp_resend';
    try {
      const { phone, appHash } = req.body || {};
      if (!phone) {
        return ApiResponse.failure(res, 'phone is required', 'VALIDATION_ERROR', 400, state);
      }
      const result = await this.authService.resendOtp(
        String(phone),
        appHash ? String(appHash) : undefined,
        res.locals?.lang,
      );
      return ApiResponse.success(
        res,
        result,
        'OTP resent successfully',
        'RESEND_OTP_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async refreshSession(req: Request, res: Response) {
    const state = 'user_token_refresh';
    try {
      const auth = req.auth;
      if (!auth) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      }
      // Legacy endpoint: it renews a token this API minted, using the refresh
      // token it stored against the session. A customer on the resource-server
      // flow has neither — their refresh token is theirs, held on the device
      // and redeemed directly at Authentik — so there is nothing to renew here,
      // and saying so plainly beats a confusing "session not found".
      if (!auth.sessionId) {
        return ApiResponse.failure(
          res,
          'This login has no API session; refresh the access token directly with Authentik',
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      }
      // Optional: the access token this refresh replaces. Only used to revoke
      // it at Authentik so its token list collapses to the new token alone —
      // the bearer here is the session UUID, so this is the only way the
      // literal value reaches us. Same body field name as logout.
      const { accessToken: bodyAccessToken } = req.body || {};
      const result = await this.authService.refreshSession(
        auth.sessionId,
        typeof bodyAccessToken === 'string' ? bodyAccessToken : undefined,
      );
      return ApiResponse.success(
        res,
        result,
        'Session refreshed successfully',
        'TOKEN_REFRESH_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  /**
   * Adopts an Authentik login the app completed on its own, so the token it is
   * holding resolves on every later call. Deliberately not behind requireAuth:
   * this is the call that creates the session requireAuth would look for.
   */
  async bootstrapSession(req: Request, res: Response) {
    const state = 'user_auth_session_bootstrap';
    try {
      const accessToken = extractNonUuidBearer(req);
      if (!accessToken) {
        return ApiResponse.failure(
          res,
          'Missing bearer access token',
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      }

      const serviceCode = (req.headers['service-code'] as string | undefined)?.trim();
      if (!serviceCode) {
        return ApiResponse.failure(
          res,
          'service-code header is required',
          'VALIDATION_ERROR',
          400,
          state,
        );
      }

      // `refreshToken` is deliberately not read from the body, even if an older
      // client still sends one: the customer's refresh token is theirs to hold
      // and redeem at Authentik, and accepting a copy here would make this API
      // the custodian of a credential it cannot rotate and does not need.
      const { deviceId } = req.body || {};
      const { ipAddress, userAgent } = this.getClientInfo(req);

      const result = await this.authService.bootstrapSessionFromAuthentik({
        accessToken,
        clientDeviceId: deviceId ? String(deviceId) : undefined,
        ipAddress,
        userAgent,
        serviceCode,
      });

      return ApiResponse.success(
        res,
        result,
        'Session established successfully',
        'SESSION_BOOTSTRAP_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async authStart(req: Request, res: Response) {
    const state = 'user_oauth_start';
    try {
      const { deviceId } = req.query;
      const cookieToken = crypto.randomUUID();
      const authUrl = await this.authService.buildOAuthUrl(
        (deviceId as string) || crypto.randomUUID(),
        cookieToken,
      );
      res.cookie('oauth_session', cookieToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 5 * 60 * 1000,
      });
      return ApiResponse.success(
        res,
        { authUrl },
        'Authorization URL generated',
        'OAUTH_START',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async authCallback(req: Request, res: Response) {
    const state = 'user_oauth_callback';
    try {
      const { code, state: oauthState, error, error_description } = req.query;
      if (error) {
        return ApiResponse.failure(
          res,
          String(error_description || error),
          'OAUTH_DENIED',
          400,
          state,
        );
      }
      if (!code || !oauthState) {
        return ApiResponse.failure(res, 'Missing code or state', 'VALIDATION_ERROR', 400, state);
      }
      const cookieToken = req.cookies?.oauth_session as string | undefined;
      res.clearCookie('oauth_session');
      const { ipAddress, userAgent } = this.getClientInfo(req);
      const result = await this.authService.handleOAuthCallback(String(code), String(oauthState), {
        ipAddress,
        userAgent,
        cookieToken,
      });
      return ApiResponse.success(
        res,
        result,
        'OAuth login successful',
        'OAUTH_LOGIN_SUCCESS',
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  // Shared body of /logout and /logout/all: same auth guard and token
  // extraction, different service call and response wording.
  private async handleLogoutRequest(
    req: Request,
    res: Response,
    doLogout: (
      sessionId: string | undefined,
      bearerToken?: string,
      bodyAccessToken?: string,
      userId?: string,
    ) => Promise<void>,
    successMsg: string,
    successCode: string,
    state: string,
  ) {
    try {
      const auth = req.auth;
      if (!auth) {
        return ApiResponse.failure(
          res,
          ErrorCodeUtiles.INVALID_TOKEN.message,
          ErrorCodeUtiles.INVALID_TOKEN.code,
          401,
          state,
        );
      }
      const bearerToken = extractNonUuidBearer(req);
      const { accessToken: bodyAccessToken } = req.body || {};
      await doLogout(
        auth.sessionId,
        bearerToken,
        typeof bodyAccessToken === 'string' ? bodyAccessToken : undefined,
        auth.sub,
      );
      return ApiResponse.success(
        res,
        { sessionId: auth.sessionId },
        successMsg,
        successCode,
        200,
        state,
      );
    } catch (err) {
      return this.handleError(res, err, state);
    }
  }

  async logout(req: Request, res: Response) {
    return this.handleLogoutRequest(
      req,
      res,
      (sessionId, bearer, bodyToken, userId) =>
        this.authService.logout(sessionId, bearer, bodyToken, userId),
      'Logged out successfully',
      'LOGOUT_SUCCESS',
      'user_logout',
    );
  }

  async logoutAll(req: Request, res: Response) {
    return this.handleLogoutRequest(
      req,
      res,
      (sessionId, bearer, bodyToken, userId) =>
        this.authService.logoutAllDevices(sessionId, bearer, bodyToken, userId),
      'Logged out from all devices successfully',
      'LOGOUT_ALL_SUCCESS',
      'user_logout_all',
    );
  }

  // OIDC Back-Channel Logout receiver (the provider's configured Logout URI).
  // Called server-to-server by Authentik, not by our clients — authentication
  // is the logout_token's signature, not requireAuth. Per spec: 200 on
  // success, 400 for an invalid token, Cache-Control: no-store on responses.
  async backchannelLogout(req: Request, res: Response) {
    res.set('Cache-Control', 'no-store');
    const logoutToken = req.body?.logout_token;
    if (typeof logoutToken !== 'string' || !logoutToken) {
      return res.status(400).json({ error: 'invalid_request' });
    }
    try {
      const payload = await verifyLogoutToken(logoutToken);
      await this.authService.handleBackchannelLogout({
        sub: typeof payload.sub === 'string' ? payload.sub : undefined,
        sid: typeof payload.sid === 'string' ? payload.sid : undefined,
      });
      return res.status(200).end();
    } catch (err) {
      console.warn(
        '[BackchannelLogout] rejected logout_token:',
        err instanceof Error ? err.message : err,
      );
      return res.status(400).json({ error: 'invalid_request' });
    }
  }
}
