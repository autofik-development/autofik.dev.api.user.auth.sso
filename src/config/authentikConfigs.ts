import crypto from 'crypto';
import axios, { AxiosInstance } from 'axios';
import qs from 'qs';

interface AuthentikError {
  response?: {
    status: number;
    data: any;
  };
  message?: string;
}

function parseAuthentikError(error: AuthentikError): string {
  if (!error) return 'Unknown Authentik error';

  const data = error.response?.data;

  if (data) {
    if (data.detail) return data.detail;
    if (data.error_description) return data.error_description;
    if (data.error) return data.error;

    if (typeof data === 'object') {
      return Object.entries(data)
        .map(([k, v]) => (Array.isArray(v) ? `${k}: ${v.join(', ')}` : `${k}: ${v}`))
        .join(' | ');
    }
  }

  return error.message || 'Unknown Authentik error';
}

export interface AuthentikConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  apiToken?: string;
}

export class AuthentikClient {
  private client: AxiosInstance;

  constructor(private config: AuthentikConfig) {
    this.client = axios.create({
      baseURL: config.baseUrl.replace(/\/$/, ''),
      timeout: 15000,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    this.client.interceptors.response.use(
      (res) => res,
      (err) => {
        if (err.response?.status !== 404) {
          console.error('Authentik API Error:', parseAuthentikError(err));
        }
        return Promise.reject(err);
      },
    );
  }

  private getAuthHeader() {
    if (!this.config.apiToken) {
      throw new Error('Missing AUTHENTIK_API_TOKEN');
    }

    return {
      Authorization: `Bearer ${this.config.apiToken}`,
    };
  }
  async registerUserByEmailProvider(
    username: string,
    email: string,
    password: string,
    firstName?: string,
    lastName?: string,
  ) {
    try {
      const name = `${firstName || ''} ${lastName || ''}`.trim();

      let user;

      try {
        // Try create
        const userRes = await this.client.post(
          '/api/v3/core/users/',
          {
            username,
            email,
            name,
            is_active: true,
            type: 'external',
          },
          { headers: this.getAuthHeader() },
        );

        user = userRes.data;

        // Set password ONLY for new user
        await this.client.post(
          `/api/v3/core/users/${user.pk}/set_password/`,
          { password },
          { headers: this.getAuthHeader() },
        );

        return { success: true, user, isNew: true };
      } catch (error: any) {
        const parsed = parseAuthentikError(error);

        // ✅ HANDLE EXISTING USER
        if (parsed.includes('must be unique')) {
          // 🔥 Fetch existing user instead of using null
          const existing = await this.client.get(`/api/v3/core/users/?username=${username}`, {
            headers: this.getAuthHeader(),
          });

          user = existing.data.results?.[0];

          if (!user) {
            return {
              success: false,
              error: 'User exists but cannot fetch user data',
            };
          }

          return {
            success: true,
            user,
            isNew: false,
          };
        }

        throw error;
      }
    } catch (error: any) {
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }
  // login user by phone provider sms getway
  async loginUserByPhone(
    username: string,
    email: string,
    password: string,
    firstName?: string,
    lastName?: string,
  ) {
    try {
      const name = `${firstName || ''} ${lastName || ''}`.trim();

      let user;

      try {
        // Try create
        const userRes = await this.client.post(
          '/api/v3/core/users/',
          {
            username,
            email,
            name,
            is_active: true,
            type: 'external',
          },
          { headers: this.getAuthHeader() },
        );

        user = userRes.data;

        // Set password ONLY for new user
        await this.client.post(
          `/api/v3/core/users/${user.pk}/set_password/`,
          { password },
          { headers: this.getAuthHeader() },
        );

        return { success: true, user, isNew: true };
      } catch (error: any) {
        const parsed = parseAuthentikError(error);

        // ✅ HANDLE EXISTING USER
        if (parsed.includes('must be unique')) {
          // 🔥 Fetch existing user instead of using null
          const existing = await this.client.get(`/api/v3/core/users/?username=${username}`, {
            headers: this.getAuthHeader(),
          });

          user = existing.data.results?.[0];

          if (!user) {
            return {
              success: false,
              error: 'User exists but cannot fetch user data',
            };
          }

          return {
            success: true,
            user,
            isNew: false,
          };
        }

        throw error;
      }
    } catch (error: any) {
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }
  // ✅ FIXED OAuth (URL-encoded)
  async getToken(username: string, password: string) {
    try {
      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify({
          grant_type: 'password',
          username,
          password,
        }),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization:
              'Basic ' +
              Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64'),
          },
        },
      );

      return {
        success: true,
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token,
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  async refreshToken(refreshToken: string) {
    try {
      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        }),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization:
              'Basic ' +
              Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64'),
          },
        },
      );

      return {
        success: true,
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token,
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  async mintToken(
    username: string,
    appPasswordKey: string,
  ): Promise<{ accessToken: string; expiresIn: number }> {
    try {
      const scope = process.env.AUTHENTIK_SCOPE || 'openid profile';
      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify({
          grant_type: 'password',
          username,
          password: appPasswordKey,
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          scope,
        }),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        },
      );

      return {
        accessToken: response.data.access_token,
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      throw new Error(`Failed to mint token: ${parseAuthentikError(error)}`);
    }
  }

  async getUserInfo(accessToken: string) {
    try {
      const res = await this.client.get('/application/o/userinfo/', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      return { success: true, user: res.data };
    } catch (error: any) {
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  async revokeToken(token: string, tokenTypeHint?: 'access_token' | 'refresh_token') {
    try {
      await this.client.post(
        '/application/o/revoke/',
        qs.stringify({
          token,
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          ...(tokenTypeHint ? { token_type_hint: tokenTypeHint } : {}),
        }),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        },
      );

      return { success: true };
    } catch (error: any) {
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }
  async setUserPassword(userPk: string, password: string): Promise<void> {
    try {
      await this.client.post(
        `/api/v3/core/users/${userPk}/set_password/`,
        { password },
        { headers: this.getAuthHeader() },
      );
    } catch (error: any) {
      throw new Error(`setUserPassword(pk=${userPk}): ${parseAuthentikError(error)}`);
    }
  }

  async getTokensByPassword(
    username: string,
    password: string,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const scope = process.env.AUTHENTIK_SCOPE || 'openid profile offline_access';

    try {
      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify({
          grant_type: 'password',
          username,
          password,
          scope,
          client_id: this.config.clientId,
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );
      return {
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token ?? '',
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      throw new Error(`getTokensByPassword(${username}): ${parseAuthentikError(error)}`);
    }
  }

  buildAuthUrl(state: string): string {
    const base = this.config.baseUrl.replace(/\/$/, '');
    const scope = process.env.AUTHENTIK_SCOPE || 'openid profile';
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      scope,
      state,
    });
    return `${base}/application/o/authorize/?${params}`;
  }

  async exchangeAuthCode(
    code: string,
    codeVerifier?: string,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const tokenEndpoint = '/application/o/token/';

    try {
      const body: Record<string, string> = {
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.config.redirectUri,
      };
      if (codeVerifier) body.code_verifier = codeVerifier;

      const response = await this.client.post(tokenEndpoint, qs.stringify(body), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization:
            'Basic ' +
            Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64'),
        },
      });
      return {
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token ?? '',
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      console.error(
        '[Auth Exchange] failed — endpoint:',
        tokenEndpoint,
        '| status:',
        error?.response?.status,
        '| body:',
        JSON.stringify(error?.response?.data),
      );
      throw new Error(`OAuth code exchange failed: ${parseAuthentikError(error)}`);
    }
  }

  async refreshOAuthToken(
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    try {
      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );
      return {
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token ?? refreshToken,
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      throw new Error(`OAuth token refresh failed: ${parseAuthentikError(error)}`);
    }
  }

  async buildOneTimeLoginUrl(userPk: string, state: string): Promise<string> {
    const recoveryLink = await this.createRecoveryLink(userPk);

    const baseScope = process.env.AUTHENTIK_SCOPE || 'openid profile';
    const scope = baseScope.includes('offline_access') ? baseScope : `${baseScope} offline_access`;

    const authorizeParams = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      scope,
      state,
    });

    const nextPath = `/application/o/authorize/?${authorizeParams}`;
    const sep = recoveryLink.includes('?') ? '&' : '?';
    return `${recoveryLink}${sep}next=${encodeURIComponent(nextPath)}`;
  }

  async createRecoveryLink(userPk: string): Promise<string> {
    try {
      const res = await this.client.post(
        `/api/v3/core/users/${userPk}/recovery/`,
        {},
        { headers: this.getAuthHeader() },
      );
      return res.data.link as string;
    } catch (error: any) {
      throw new Error(`createRecoveryLink(pk=${userPk}): ${parseAuthentikError(error)}`);
    }
  }

  async getAuthCodeViaRecovery(
    userPk: string,
    state: string,
    username?: string,
    password?: string,
  ): Promise<{ code: string; codeVerifier: string }> {
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

    const recoveryLink = await this.createRecoveryLink(userPk);
    const recoveryUrl = new URL(recoveryLink);
    const flowToken = recoveryUrl.searchParams.get('flow_token');
    const pathParts = recoveryUrl.pathname.split('/').filter(Boolean);
    const flowIdx = pathParts.indexOf('flow');
    const initialFlowSlug =
      flowIdx >= 0 && pathParts[flowIdx + 1] ? pathParts[flowIdx + 1] : 'default-recovery-flow';


    const baseScope = process.env.AUTHENTIK_SCOPE || 'openid profile';
    const scope = baseScope.includes('offline_access') ? baseScope : `${baseScope} offline_access`;
    const authorizeParams = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      scope,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    const nextPath = `/application/o/authorize/?${authorizeParams}`;

    const base = this.config.baseUrl.replace(/\/$/, '');
    const redirectUri = this.config.redirectUri;

    // Track cookies manually — simpler and more reliable than tough-cookie URL matching
    const cookieMap = new Map<string, string>();

    const parseCookieHeaders = (setCookieHeaders: string | string[] | undefined) => {
      if (!setCookieHeaders) return;
      const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
      for (const raw of list) {
        const nameValue = raw.split(';')[0].trim();
        const eqIdx = nameValue.indexOf('=');
        if (eqIdx > 0) cookieMap.set(nameValue.slice(0, eqIdx), nameValue.slice(eqIdx + 1));
      }
    };

    const getCookieHeader = () =>
      Array.from(cookieMap.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');

    const doRequest = async (
      method: 'get' | 'post',
      url: string,
      body?: Record<string, unknown>,
      json = true,
    ) => {
      const cookieHeader = getCookieHeader();
      const csrfToken = cookieMap.get('csrftoken') ?? cookieMap.get('authentik_csrf') ?? '';
      const headers: Record<string, string> = {
        ...(json ? { Accept: 'application/json' } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        ...(method === 'post' && csrfToken ? { 'X-CSRFToken': csrfToken } : {}),
      };
      const resp = await axios({
        method,
        url,
        data: body,
        maxRedirects: 0,
        validateStatus: () => true,
        headers,
      });
      parseCookieHeaders(resp.headers['set-cookie']);
      return resp;
    };

    // If a URL points to an Authentik flow SPA, return the executor API URL for it.
    // Returns the base executor URL (no flow_token) — the session cookie tracks flow state.
    const executorUrlForHref = (href: string): string | null => {
      const m = href.match(/\/if\/flow\/([^/?#]+)\//);
      if (!m) return null;
      const slug = m[1];
      return `${base}/api/v3/flows/executor/${slug}/`;
    };

    // Initial GET includes flow_token to establish the flow session.
    // All subsequent POSTs use the base executor URL — session cookie tracks state.
    const initialGetUrl = `${base}/api/v3/flows/executor/${initialFlowSlug}/?flow_token=${flowToken}&next=${encodeURIComponent(nextPath)}`;
    let executorUrl = `${base}/api/v3/flows/executor/${initialFlowSlug}/`;
    let currentUrl = initialGetUrl;
    let resp = await doRequest('get', initialGetUrl);

    for (let step = 0; step < 20; step++) {
      // ── HTTP redirect ──────────────────────────────────────────────────────
      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers['location'] as string;
        const resolved = location?.startsWith('http') ? location : `${base}${location}`;

        if (resolved.startsWith(redirectUri)) {
          const code = new URL(resolved).searchParams.get('code');
          if (!code) throw new Error('No authorization code in HTTP redirect');
          return { code, codeVerifier: verifier };
        }

        // Redirect into an Authentik flow SPA → use executor for that flow
        const execUrl = executorUrlForHref(resolved);
        if (execUrl) {
          executorUrl = execUrl;
          currentUrl = execUrl;
          resp = await doRequest('get', execUrl);
        } else {
          // Recovery flow completed (e.g. redirected to /if/user/). Session is now
          // established — navigate directly to the authorize endpoint to get the code.
          const authorizeUrl = `${base}${nextPath}`;
          currentUrl = authorizeUrl;
          resp = await doRequest('get', authorizeUrl, undefined, false);
        }
        continue;
      }

      // ── 200 HTML (SPA page) ───────────────────────────────────────────────
      if (resp.status === 200 && typeof resp.data === 'string') {
        const execUrl = executorUrlForHref(currentUrl);
        if (execUrl) {
          executorUrl = execUrl;
          currentUrl = execUrl;
          resp = await doRequest('get', execUrl);
          continue;
        }
        // HTML at a non-flow URL means the session is established but we haven't
        // hit the authorize endpoint yet. Navigate there now.
        if (!currentUrl.includes('/application/o/authorize/')) {
          const authorizeUrl = `${base}${nextPath}`;
          currentUrl = authorizeUrl;
          resp = await doRequest('get', authorizeUrl, undefined, false);
          continue;
        }
        throw new Error(
          `Authentik returned an HTML page at ${currentUrl} — ` +
            `ensure the application's authorization flow uses implicit consent (no user prompts)`,
        );
      }

      // ── JSON from executor ─────────────────────────────────────────────────
      if (resp.status !== 200 || typeof resp.data !== 'object' || resp.data === null) {
        throw new Error(`Unexpected Authentik response at ${currentUrl} (HTTP ${resp.status})`);
      }

      const data = resp.data as Record<string, unknown>;
      const component = data.component as string | undefined;
      const dataType = data.type as string | undefined;

      // Redirect instruction (xak-flow-redirect has no `type` field)
      if (component === 'xak-flow-redirect' || dataType === 'redirect') {
        const to = data.to as string;
        const resolved = to.startsWith('http') ? to : `${base}${to}`;

        if (resolved.startsWith(redirectUri)) {
          const code = new URL(resolved).searchParams.get('code');
          if (!code) throw new Error('No authorization code in flow redirect');
          return { code, codeVerifier: verifier };
        }

        const execUrl = executorUrlForHref(resolved);
        if (execUrl) {
          executorUrl = execUrl;
          currentUrl = execUrl;
          resp = await doRequest('get', execUrl);
        } else {
          // Flow finished (e.g. to /if/user/). Session established — go to authorize.
          const authorizeUrl = `${base}${nextPath}`;
          currentUrl = authorizeUrl;
          resp = await doRequest('get', authorizeUrl, undefined, false);
        }
        continue;
      }

      // Native stage — advance via POST to the current executor
      if (component) {

        if (component === 'ak-stage-flow-error') {
          const errMsg = (data.error as string) ?? (data.message as string) ?? JSON.stringify(data).slice(0, 300);
          throw new Error(`Authentik flow error: ${errMsg}`);
        }

        let postBody: Record<string, unknown>;

        if (component === 'ak-stage-identification') {
          postBody = { uid_field: username ?? '' };
        } else if (component === 'ak-stage-password') {
          postBody = { password: password ?? '' };
        } else if (component === 'ak-stage-consent') {
          const consentToken = (data.token as string) ?? '';
          const rawPermissions = (data.permissions as Array<{ id?: string; name?: string }>) ?? [];
          const permissions = rawPermissions.map((p) =>
            typeof p === 'string' ? p : (p.id ?? p.name ?? ''),
          );
          postBody = { token: consentToken, permissions };
        } else if (component === 'ak-stage-prompt') {
          const fields = (data.fields ?? []) as Array<{ field_key: string; type: string }>;
          const sharedPassword = crypto.randomBytes(24).toString('base64url');
          postBody = Object.fromEntries(
            fields.map((f) => [
              f.field_key,
              f.type === 'password' || f.field_key.includes('password') ? sharedPassword : '',
            ]),
          );
        } else {
          postBody = {};
        }

        const postResp = await doRequest('post', executorUrl, postBody);

        // Authentik's executor returns 302 after each stage completes (like the SPA does).
        // On 302: if it's the final redirect_uri we're done; otherwise GET the executor
        // for the next stage — do NOT follow the redirect URL itself.
        if (postResp.status >= 300 && postResp.status < 400) {
          const location = (postResp.headers['location'] as string) ?? '';
          const resolved = location.startsWith('http') ? location : `${base}${location}`;
          if (resolved.startsWith(redirectUri)) {
            const code = new URL(resolved).searchParams.get('code');
            if (!code) throw new Error('No authorization code in POST redirect');
            return { code, codeVerifier: verifier };
          }
          // Stage done → fetch next stage
          resp = await doRequest('get', executorUrl);
        } else {
          resp = postResp;
        }
        continue;
      }

      throw new Error(`Unhandled flow executor response: ${JSON.stringify(data).slice(0, 300)}`);
    }

    throw new Error('Authorization code not obtained: flow executor step limit exceeded');
  }

  async findUserByUsername(username: string) {
    try {
      const res = await this.client.get(
        `/api/v3/core/users/?username=${encodeURIComponent(username)}`,
        { headers: this.getAuthHeader() },
      );
      const user = res.data.results?.[0] ?? null;
      return { success: true, exists: !!user, user };
    } catch (error: any) {
      return { success: false, exists: false, user: null, error: parseAuthentikError(error) };
    }
  }

  // --- App Password Management ---

  /**
   * Create a device-bound app-password token
   */
  async createAppPassword(userPk: string, deviceId: string) {
    const identifier = `tg-${userPk}-${deviceId}`;
    try {
      try {
        await this.client.post(
          '/api/v3/core/tokens/',
          {
            identifier,
            intent: 'app_password',
            user: userPk,
            expiring: false,
          },
          { headers: this.getAuthHeader() },
        );
      } catch (createError: any) {
        const msg = parseAuthentikError(createError);
        if (!msg.toLowerCase().includes('already exists')) {
          return { success: false, error: msg };
        }
        // Token already exists — fall through to view_key retrieval below
      }

      const keyRes = await this.client.get(`/api/v3/core/tokens/${identifier}/view_key/`, {
        headers: this.getAuthHeader(),
      });

      return {
        success: true,
        identifier,
        key: keyRes.data.key as string,
      };
    } catch (error: any) {
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  /**
   * Read the key back (needed on refresh)
   */
  async getAppPasswordKey(identifier: string) {
    try {
      const res = await this.client.get(`/api/v3/core/tokens/${identifier}/view_key/`, {
        headers: this.getAuthHeader(),
      });

      return {
        success: true,
        key: res.data.key as string,
      };
    } catch (error: any) {
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  /**
   * Delete the app password on logout
   */
  async deleteAppPassword(identifier: string) {
    try {
      await this.client.delete(`/api/v3/core/tokens/${identifier}/`, {
        headers: this.getAuthHeader(),
      });

      return { success: true };
    } catch (error: any) {
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }
  // --- User Management & Groups ---
  /**
   * Update custom attributes for a specific user in Authentik.
   */
  async setUserAttributes(userPk: string | number, attributes: Record<string, unknown>) {
    try {
      const response = await this.client.patch(
        `/api/v3/core/users/${userPk}/`,
        { attributes },
        { headers: this.getAuthHeader() },
      );
      return { success: true, user: response.data };
    } catch (error: unknown) {
      return { success: false, error: parseAuthentikError(error as AuthentikError) };
    }
  }
  /**
   * Find a group by name and add a user to it.
   */
  async addUserToGroup(userPk: string | number, groupName: string) {
    try {
      // 1. Find group by name
      const groups = await this.client.get(
        `/api/v3/core/groups/?name=${encodeURIComponent(groupName)}`,
        { headers: this.getAuthHeader() },
      );

      const group = groups.data.results?.[0];
      if (!group) {
        return { success: false, error: `Group '${groupName}' not found in Authentik` };
      }

      // 2. Add user to the group (Fixed endpoint from your snippet)
      await this.client.post(
        `/api/v3/core/groups/${group.pk}/add_user/`,
        { pk: userPk },
        { headers: this.getAuthHeader() },
      );

      return { success: true };
    } catch (error: unknown) {
      return { success: false, error: parseAuthentikError(error as AuthentikError) };
    }
  }
}
