import { Resolver, Mutation, Query, Arg, ObjectType, Field } from "type-graphql";
import { AuthentikClient } from "../../config/authentik";
import { UserService } from "../../services/UserService";
import { SessionService } from "../../services/SessionService";
import { AuditLogService } from "../../services/AuditLogService";
import { AuditAction, AuditResource } from "../../entities/AuditLog";
import {
  User,
  AuthResponse,
  AuthToken,
  RegisterInput,
  LoginInput,
  UserInfoResponse,
} from "../types";

@Resolver()
export class AuthResolver {
  private authentikClient: AuthentikClient;
  private userService: UserService;
  private sessionService: SessionService;
  private auditLogService: AuditLogService;

  constructor(
    authentikClient: AuthentikClient,
    userService: UserService,
    sessionService: SessionService,
    auditLogService: AuditLogService
  ) {
    this.authentikClient = authentikClient;
    this.userService = userService;
    this.sessionService = sessionService;
    this.auditLogService = auditLogService;
  }

  @Mutation(() => AuthResponse)
  async register(@Arg("input") input: RegisterInput): Promise<AuthResponse> {
    try {
      // Register user in Authentik
      const registerResult = await this.authentikClient.registerUser(
        input.username,
        input.email,
        input.password,
        input.firstName,
        input.lastName
      );

      if (!registerResult.success) {
        const registrationError = registerResult.error?.trim() || "Unknown registration error";

        // Log failed registration attempt
        await this.auditLogService.logEvent(
          null, // No userId yet for failed registration
          AuditAction.REGISTER,
          AuditResource.USER,
          undefined,
          "Failed user registration",
          undefined,
          { username: input.username, email: input.email },
          undefined,
          undefined,
          undefined,
          false,
          registrationError
        );

        return {
          success: false,
          error: registrationError,
          message: "Registration failed",
        };
      }

      // Create user profile in PostgreSQL
      const userProfile = await this.userService.createUserProfile(
        registerResult.user.pk,
        registerResult.user.username,
        registerResult.user.email,
        registerResult.user.first_name,
        registerResult.user.last_name,
        {
          authentikCreatedAt: registerResult.user.date_joined,
          isActive: registerResult.user.is_active,
        }
      );

      // Log successful registration
      await this.auditLogService.logRegistration(
        userProfile.id,
        {
          username: userProfile.username,
          email: userProfile.email,
          firstName: userProfile.firstName,
          lastName: userProfile.lastName,
        }
      );

      // Automatically log in the user after registration
      const tokenResult = await this.authentikClient.getToken(
        input.username,
        input.password
      );

      if (!tokenResult.success) {
        return {
          success: true,
          user: {
            id: userProfile.id,
            username: userProfile.username,
            email: userProfile.email,
            firstName: userProfile.firstName,
            lastName: userProfile.lastName,
            isActive: userProfile.isActive,
            dateJoined: userProfile.createdAt,
          },
          message: "User registered successfully",
        };
      }

      // Create session in PostgreSQL
      const accessTokenExpiresAt = new Date(Date.now() + (tokenResult.expiresIn * 1000));
      const refreshTokenExpiresAt = new Date(Date.now() + (30 * 24 * 60 * 60 * 1000)); // 30 days

      const session = await this.sessionService.createSession(
        userProfile.id,
        tokenResult.accessToken,
        tokenResult.refreshToken!,
        accessTokenExpiresAt,
        refreshTokenExpiresAt
      );

      // Update last login
      await this.userService.updateLastLogin(userProfile.id);

      // Log successful login
      await this.auditLogService.logLogin(userProfile.id);

      return {
        success: true,
        user: {
          id: userProfile.id,
          username: userProfile.username,
          email: userProfile.email,
          firstName: userProfile.firstName,
          lastName: userProfile.lastName,
          isActive: userProfile.isActive,
          dateJoined: userProfile.createdAt,
        },
        token: {
          accessToken: tokenResult.accessToken,
          refreshToken: tokenResult.refreshToken,
          expiresIn: tokenResult.expiresIn,
          tokenType: "Bearer",
        },
        message: "User registered and logged in successfully",
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
        message: "An error occurred during registration",
      };
    }
  }

  @Mutation(() => AuthResponse)
  async login(@Arg("input") input: LoginInput): Promise<AuthResponse> {
    try {
      // Get token using username and password
      const tokenResult = await this.authentikClient.getToken(
        input.username,
        input.password
      );

      if (!tokenResult.success) {
        // Log failed login attempt
        await this.auditLogService.logFailedLogin(
          input.username,
          undefined, // ipAddress - would come from context
          undefined, // userAgent - would come from context
          tokenResult.error
        );

        return {
          success: false,
          error: tokenResult.error,
          message: "Login failed",
        };
      }

      // Get user info from Authentik
      const userResult = await this.authentikClient.getUserInfo(
        tokenResult.accessToken
      );

      if (!userResult.success) {
        return {
          success: false,
          error: userResult.error,
          message: "Failed to retrieve user information",
        };
      }

      const userInfo = userResult.user;

      // Find or create user profile in PostgreSQL
      let userProfile = await this.userService.findByAuthentikId(userInfo.sub);

      if (!userProfile) {
        // Create profile if it doesn't exist (for existing Authentik users)
        userProfile = await this.userService.createUserProfile(
          userInfo.sub,
          userInfo.preferred_username || input.username,
          userInfo.email,
          userInfo.given_name,
          userInfo.family_name,
          {
            emailVerified: userInfo.email_verified,
          }
        );
      }

      // Create session in PostgreSQL
      const accessTokenExpiresAt = new Date(Date.now() + (tokenResult.expiresIn * 1000));
      const refreshTokenExpiresAt = new Date(Date.now() + (30 * 24 * 60 * 60 * 1000)); // 30 days

      const session = await this.sessionService.createSession(
        userProfile.id,
        tokenResult.accessToken,
        tokenResult.refreshToken!,
        accessTokenExpiresAt,
        refreshTokenExpiresAt
      );

      // Update last login
      await this.userService.updateLastLogin(userProfile.id);

      // Log successful login
      await this.auditLogService.logLogin(userProfile.id);

      return {
        success: true,
        user: {
          id: userProfile.id,
          username: userProfile.username,
          email: userProfile.email,
          firstName: userProfile.firstName,
          lastName: userProfile.lastName,
          isActive: userProfile.isActive,
          dateJoined: userProfile.createdAt,
        },
        token: {
          accessToken: tokenResult.accessToken,
          refreshToken: tokenResult.refreshToken,
          expiresIn: tokenResult.expiresIn,
          tokenType: "Bearer",
        },
        message: "Login successful",
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
        message: "An error occurred during login",
      };
    }
  }

  @Mutation(() => AuthResponse)
  async refreshAccessToken(
    @Arg("refreshToken") refreshToken: string
  ): Promise<AuthResponse> {
    try {
      // Validate refresh token in PostgreSQL
      const session = await this.sessionService.validateRefreshToken(refreshToken);

      if (!session) {
        return {
          success: false,
          error: "Invalid or expired refresh token",
          message: "Token refresh failed",
        };
      }

      // Refresh token in Authentik
      const tokenResult = await this.authentikClient.refreshToken(refreshToken);

      if (!tokenResult.success) {
        // Revoke session if refresh failed
        await this.sessionService.revokeSession(session.id);

        return {
          success: false,
          error: tokenResult.error,
          message: "Token refresh failed",
        };
      }

      // Update session with new tokens
      const accessTokenExpiresAt = new Date(Date.now() + (tokenResult.expiresIn * 1000));
      const refreshTokenExpiresAt = new Date(Date.now() + (30 * 24 * 60 * 60 * 1000)); // 30 days

      await this.sessionService.updateSessionTokens(
        session.id,
        tokenResult.accessToken,
        tokenResult.refreshToken!,
        accessTokenExpiresAt,
        refreshTokenExpiresAt
      );

      // Log token refresh
      await this.auditLogService.logTokenRefresh(session.userId, session.id);

      return {
        success: true,
        token: {
          accessToken: tokenResult.accessToken,
          refreshToken: tokenResult.refreshToken,
          expiresIn: tokenResult.expiresIn,
          tokenType: "Bearer",
        },
        message: "Token refreshed successfully",
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
        message: "An error occurred during token refresh",
      };
    }
  }

  @Mutation(() => AuthResponse)
  async logout(@Arg("token") token: string): Promise<AuthResponse> {
    try {
      // Find session in PostgreSQL
      const session = await this.sessionService.validateAccessToken(token);

      if (session) {
        // Revoke session in PostgreSQL
        await this.sessionService.revokeSession(session.id);

        // Log logout
        await this.auditLogService.logLogout(session.userId, session.id);
      }

      // Revoke token in Authentik
      const result = await this.authentikClient.revokeToken(token);

      if (!result.success) {
        return {
          success: false,
          error: result.error,
          message: "Logout failed",
        };
      }

      return {
        success: true,
        message: "Logged out successfully",
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
        message: "An error occurred during logout",
      };
    }
  }

  @Query(() => UserInfoResponse, { nullable: true })
  async getCurrentUser(
    @Arg("accessToken") accessToken: string
  ): Promise<UserInfoResponse | null> {
    try {
      // Validate token in PostgreSQL
      const session = await this.sessionService.validateAccessToken(accessToken);

      if (!session) {
        return null;
      }

      // Get user info from PostgreSQL
      const userProfile = await this.userService.findById(session.userId);

      if (!userProfile) {
        return null;
      }

      // Also get info from Authentik for additional data
      const userResult = await this.authentikClient.getUserInfo(accessToken);

      if (!userResult.success) {
        return null;
      }

      const userInfo = userResult.user;

      return {
        sub: userProfile.id,
        email: userProfile.email,
        name: userProfile.fullName,
        given_name: userProfile.firstName,
        family_name: userProfile.lastName,
        email_verified: userProfile.emailVerified,
        ...userInfo, // Include additional Authentik data
      };
    } catch (error) {
      return null;
    }
  }
}
