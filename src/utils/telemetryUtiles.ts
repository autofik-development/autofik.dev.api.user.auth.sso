import { Span, SpanStatusCode, trace } from '@opentelemetry/api';

// Shared tracer for calls this service makes out to external systems
// (Telegram Gateway, Authentik). Kept separate from the auto-instrumentation
// spans in src/tracing.ts so failures can be tagged with business context
// (which method, which provider) instead of just an HTTP status.
const tracer = trace.getTracer('autofik-sso-external-calls');

// Wraps an outbound call in its own span and marks it errored either when
// `fn` throws, or — for clients like TelegramGatewayClient/AuthentikClient
// that swallow failures into a `{ success: false, error }` result instead of
// throwing — when `isError` extracts an error message from the result.
export async function traceExternalCall<T>(
  spanName: string,
  attributes: Record<string, string | number | boolean>,
  fn: () => Promise<T>,
  isError?: (result: T) => string | undefined,
): Promise<T> {
  return tracer.startActiveSpan(spanName, { attributes }, async (span: Span) => {
    try {
      const result = await fn();
      const errorMessage = isError?.(result);
      if (errorMessage) {
        span.setAttribute('error.message', errorMessage);
        span.setStatus({ code: SpanStatusCode.ERROR, message: errorMessage });
      } else {
        span.setStatus({ code: SpanStatusCode.OK });
      }
      return result;
    } catch (error: any) {
      span.recordException(error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message });
      throw error;
    } finally {
      span.end();
    }
  });
}

export { tracer as externalCallTracer };
