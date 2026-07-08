import axios, { AxiosInstance } from 'axios';
import qs from 'qs';

function parseAuthentikError(error: unknown): string {
  if (!error) return 'Unknown Authentik error';

  const data = (error as any)?.response?.data;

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

  return (error as any)?.message || 'Unknown Authentik error';
}

export interface AuthentikConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  apiToken?: string;
  appSlug?: string;
  publicClient?: boolean;
}

export class AuthentikClient {
  private client: AxiosInstance;

  constructor(private config: AuthentikConfig) {
    this.client = axios.create({
      baseURL: config.baseUrl.replace(/\/$/, ''), // normalize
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

  getAuthorizationUrl(
    codeChallenge: string,
    state: string,
    redirectUri: string,
    scope = 'openid profile email offline_access',
  ): string {
    const params = new URLSearchParams({
      'response_type': 'code',
      'client_id': this.config.clientId,
      'redirect_uri': redirectUri,
      'scope': scope,
      'code_challenge': codeChallenge,
      'code_challenge_method': 'S256',
      'state': state,
    });

    const baseUrl = this.config.baseUrl.replace(/\/$/, '');
    return `${baseUrl}/application/o/authorize/?${params.toString()}`;
  }

  async exchangeCode(
    code: string,
    codeVerifier: string,
    redirectUri: string,
  ): Promise<{
    success: boolean;
    accessToken?: string;
    refreshToken?: string;
    idToken?: string;
    expiresIn?: number;
    error?: string;
  }> {
    try {
      const body: Record<string, string> = {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      };

      const headers: Record<string, string> = {
        'Content-Type': 'application/x-www-form-urlencoded',
      };

      if (!this.config.publicClient) {
        headers.Authorization =
          'Basic ' +
          Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64');
      }

      console.log('[AuthentikClient] token request redirectUri=%s publicClient=%s clientId=%s', redirectUri, this.config.publicClient, this.config.clientId);

      const response = await this.client.post(
        '/application/o/token/',
        qs.stringify(body),
        { headers },
      );

      return {
        success: true,
        accessToken: response.data.access_token,
        refreshToken: response.data.refresh_token,
        idToken: response.data.id_token,
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      console.error('[AuthentikClient] token exchange failed:', parseAuthentikError(error));
      return {
        success: false,
        error: parseAuthentikError(error),
      };
    }
  }

  // login user by phone provider sms gateway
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
        const userRes = await this.client.post(
          '/api/v3/core/users/',
          {
            username,
            email,
            name,
            is_active: true,
          },
          { headers: this.getAuthHeader() },
        );

        user = userRes.data;

        await this.client.post(
          `/api/v3/core/users/${user.pk}/set_password/`,
          { password },
          { headers: this.getAuthHeader() },
        );

        return { success: true, user, isNew: true };
      } catch (error: any) {
        const parsed = parseAuthentikError(error);

        if (parsed.includes('must be unique')) {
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
        idToken: response.data.id_token,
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
  ): Promise<{ accessToken: string; refreshToken: string; idToken?: string; expiresIn: number }> {
    try {
      const scope = 'openid profile email offline_access';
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
        refreshToken: response.data.refresh_token,
        idToken: response.data.id_token,
        expiresIn: response.data.expires_in,
      };
    } catch (error: any) {
      throw new Error(`Failed to mint token: ${parseAuthentikError(error)}`);
    }
  }

  async revokeToken(token: string) {
    try {
      await this.client.post(
        '/application/o/revoke/',
        qs.stringify({
          token,
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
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
      return { success: false, error: parseAuthentikError(error) };
    }
  }
  /**
   * Find a group by name and add a user to it.
   */
  async addUserToGroup(userPk: string | number, groupName: string) {
    try {
      const groups = await this.client.get(
        `/api/v3/core/groups/?name=${encodeURIComponent(groupName)}`,
        { headers: this.getAuthHeader() },
      );

      const group = groups.data.results?.[0];
      if (!group) {
        return { success: false, error: `Group '${groupName}' not found in Authentik` };
      }

      await this.client.post(
        `/api/v3/core/groups/${group.pk}/add_user/`,
        { pk: userPk },
        { headers: this.getAuthHeader() },
      );

      return { success: true };
    } catch (error: unknown) {
      return { success: false, error: parseAuthentikError(error) };
    }
  }
}
