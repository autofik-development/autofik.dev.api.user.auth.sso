import { describe, expect, it } from 'vitest';
import { translateMessage } from '../../src/utils/translate.helper';
import { Language } from '../../src/enum';

describe('translateMessage', () => {
  it('returns the original message unchanged for English', () => {
    expect(translateMessage('User not found', Language.EN)).toBe('User not found');
  });

  it('translates a known message to Khmer', () => {
    expect(translateMessage('User not found', Language.KM)).toBe('រកមិនឃើញអ្នកប្រើប្រាស់');
  });

  it('falls back to the original message when no Khmer translation exists', () => {
    const dynamic = 'Something unexpected happened from a downstream provider';
    expect(translateMessage(dynamic, Language.KM)).toBe(dynamic);
  });

  it('translates templated upload-size messages by substituting the dynamic value', () => {
    expect(translateMessage('Image too large. Maximum size is 5.0MB.', Language.KM)).toBe(
      'រូបភាពមានទំហំធំពេក។ ទំហំអតិបរមាគឺ 5.0MB។',
    );
    expect(translateMessage('Video too large. Maximum size is 50MB.', Language.KM)).toBe(
      'វីដេអូមានទំហំធំពេក។ ទំហំអតិបរមាគឺ 50MB។',
    );
  });

  it('translates the OTP-not-found-or-expired message thrown from the service layer', () => {
    expect(translateMessage('OTP request not found or expired', Language.KM)).toBe(
      'រកមិនឃើញការស្នើសុំ OTP ឬបានផុតកំណត់ហើយ',
    );
  });

  it('translates the other OTP verification failure literals', () => {
    expect(translateMessage('Invalid OTP', Language.KM)).toBe('កូដ OTP មិនត្រឹមត្រូវ');
    expect(translateMessage('Invalid verification code', Language.KM)).toBe(
      'កូដផ្ទៀងផ្ទាត់មិនត្រឹមត្រូវ',
    );
    expect(translateMessage('Too many attempts, request a new code', Language.KM)).toBe(
      'ព្យាយាមច្រើនដងពេក សូមស្នើសុំកូដថ្មី',
    );
    expect(translateMessage('OTP expired', Language.KM)).toBe('កូដ OTP បានផុតកំណត់ហើយ');
    expect(translateMessage('OTP not verified', Language.KM)).toBe(
      'កូដ OTP មិនទាន់បានផ្ទៀងផ្ទាត់ទេ',
    );
    expect(translateMessage('Verification failed', Language.KM)).toBe('ការផ្ទៀងផ្ទាត់បរាជ័យ');
  });

  it('translates the missing service-code header message', () => {
    expect(translateMessage('service-code header is required', Language.EN)).toBe(
      'service-code header is required',
    );
    expect(translateMessage('service-code header is required', Language.KM)).toBe(
      'តម្រូវឱ្យមាន header service-code',
    );
  });

  it('translates the account-too-new template by substituting the age and the date', () => {
    expect(
      translateMessage(
        'Your account must be at least 30 days old to delete it. You can delete it after 2026-12-31 10:00:00.',
        Language.KM,
      ),
    ).toBe(
      'គណនីរបស់អ្នកត្រូវមានអាយុយ៉ាងតិច 30 ថ្ងៃ ទើបអាចលុបបាន។ អ្នកអាចលុបវាបានបន្ទាប់ពី 2026-12-31 10:00:00។',
    );
  });

  it('translates the rate-limit template by substituting the wait time', () => {
    expect(
      translateMessage(
        'Too many OTP requests. Please wait 45 seconds before trying again.',
        Language.KM,
      ),
    ).toBe('សំណើ OTP ច្រើនពេក។ សូមរង់ចាំ 45 វិនាទី មុននឹងព្យាយាមម្តងទៀត។');
  });

  it('translates the Authentik username phone-resolution error template', () => {
    expect(
      translateMessage('Cannot resolve phone from Authentik username: alice', Language.KM),
    ).toBe('មិនអាចកំណត់លេខទូរស័ព្ទពីឈ្មោះអ្នកប្រើប្រាស់ Authentik: alice បានទេ');
  });
});
