import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { recordSpanError } from '../../src/utils/telemetryUtiles';

function fakeSpan() {
  const span = { setAttributes: vi.fn(), addEvent: vi.fn(), setStatus: vi.fn() };
  vi.spyOn(trace, 'getActiveSpan').mockReturnValue(span as never);
  return span;
}

afterEach(() => vi.restoreAllMocks());

describe('recordSpanError', () => {
  it('is a no-op when nothing is being traced', () => {
    vi.spyOn(trace, 'getActiveSpan').mockReturnValue(undefined);
    expect(() => recordSpanError({ code: 'X', status: 500 })).not.toThrow();
  });

  it('tags 4xx with code/state but does not mark the span as errored', () => {
    const span = fakeSpan();
    recordSpanError({ code: 'INVALID_TOKEN', status: 401, state: 'user_info_get' });
    expect(span.setAttributes).toHaveBeenCalledWith({
      'app.error.code': 'INVALID_TOKEN',
      'app.error.status': 401,
      'app.endpoint.state': 'user_info_get',
    });
    expect(span.setStatus).not.toHaveBeenCalled();
    expect(span.addEvent).not.toHaveBeenCalled();
  });

  it('marks 5xx as ERROR and records only the exception type', () => {
    const span = fakeSpan();
    class QueryFailedError extends Error {
      constructor(m: string) {
        super(m);
        this.name = 'QueryFailedError';
      }
    }
    recordSpanError({
      code: 'INTERNAL_SERVER_ERROR',
      status: 500,
      state: 'user_profile_get',
      cause: new QueryFailedError('phone +85512345678 not found'),
    });
    expect(span.setStatus).toHaveBeenCalledWith({
      code: SpanStatusCode.ERROR,
      message: 'INTERNAL_SERVER_ERROR',
    });
    expect(span.addEvent).toHaveBeenCalledWith('exception', {
      'exception.type': 'QueryFailedError',
      'exception.escaped': false,
    });
    expect(JSON.stringify([span.addEvent.mock.calls, span.setStatus.mock.calls])).not.toContain(
      '85512345678',
    );
  });

  it('still marks 5xx as ERROR when there is no cause', () => {
    const span = fakeSpan();
    recordSpanError({ code: 'CONFIG_ERROR', status: 500 });
    expect(span.setStatus).toHaveBeenCalled();
    expect(span.addEvent).not.toHaveBeenCalled();
  });
});
