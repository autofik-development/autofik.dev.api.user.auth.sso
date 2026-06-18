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
      baseURL: config.baseUrl.replace(/\/$/, ''), // normalize
      headers: {
        'Content-Type': 'application/json',
      },
    });

    // ✅ Add interceptor for debugging
    this.client.interceptors.response.use(
      (res) => res,
      (err) => {
        console.error('Authentik API Error:', parseAuthentikError(err));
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

          // 🔥 Optional: auto login
          const token = await this.getToken(username, password);

          return {
            success: true,
            user,
            token: token.success ? token : null,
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

          // 🔥 Optional: auto login
          const token = await this.getToken(username, password);

          return {
            success: true,
            user,
            token: token.success ? token : null,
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
}
