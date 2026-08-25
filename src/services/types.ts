export interface VerifyOtpParams {
  phone?: string;
  code: string;
  requestId?: string;
  clientDeviceId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface VerifySmsOtpParams {
  phone?: string;
  code: string;
  requestId?: string;
  clientDeviceId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface VerifyOtpResult {
  // 'register': brand-new user, or an existing user who hasn't finished the
  //   profile step (username + image) yet — send them to profile setup.
  // 'resume_onboarding': profile step is done but the vehicle step isn't —
  //   send them straight to vehicle setup.
  // 'login': profile and vehicle are both done.
  state: 'register' | 'resume_onboarding' | 'login';
  isNewUser: boolean;
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface OtpRequestResult {
  requestId: string;
  expiresAt: string;
  expiredCodeIn: number;
  channel: 'telegram' | 'sms';
}

export interface OtpVerifyResult {
  status: 'success' | 'failure';
  verified: boolean;
  error?: string;
  otpToken?: string;
  channel?: import('../enum').Channel;
  phone?: string;
}

export interface DeviceInfo {
  userAgent?: string;
  ip?: string;
}
