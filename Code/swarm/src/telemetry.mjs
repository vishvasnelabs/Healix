// OpenTelemetry tracing (stage 7.3). Started via --import ./src/otel-bootstrap.mjs
// before application modules load (auto-instruments HTTP, pg and fetch).
// Traces go OTLP/HTTP to the collector, which tail-samples: 100% of errors,
// 20% of normal traces, then writes to Tempo.

import { trace, SpanStatusCode } from '@opentelemetry/api';

let started = false;
let plugin = null;
let sdk = null;

export function telemetryEnabled() {
  return process.env.SWARM_OTEL !== '0' && String(process.env.OTEL_SDK_DISABLED || '').toLowerCase() !== 'true';
}

export async function startTelemetry() {
  if (!telemetryEnabled() || started) return false;
  const { NodeSDK } = await import('@opentelemetry/sdk-node');
  const { OTLPTraceExporter } = await import('@opentelemetry/exporter-trace-otlp-http');
  const { BatchSpanProcessor } = await import('@opentelemetry/sdk-trace');
  const { resourceFromAttributes } = await import('@opentelemetry/resources');
  const { getNodeAutoInstrumentations } = await import('@opentelemetry/auto-instrumentations-node');
  const { OpenTelemetryPlugin } = await import('@temporalio/interceptors-opentelemetry');

  const role = process.env.SWARM_PROCESS_ROLE || 'api';
  const serviceName = process.env.OTEL_SERVICE_NAME || (role === 'worker' ? 'healix-worker' : 'healix-api');
  const base = String(process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://127.0.0.1:4318').replace(/\/$/, '');
  const resource = resourceFromAttributes({
    'service.name': serviceName,
    'service.version': process.env.SWARM_VERSION || 'local',
    'deployment.environment.name': process.env.SWARM_ENV || 'local',
    'healix.process.role': role,
  });
  const exporter = new OTLPTraceExporter({ url: `${base}/v1/traces`, timeoutMillis: 5000 });
  const innerProcessor = new BatchSpanProcessor({
    exporter,
    maxQueueSize: 2048, maxExportBatchSize: 256,
    scheduledDelayMillis: 1000, exportTimeoutMillis: 5000,
  });
  // The Temporal interceptor package still emits v1-shaped workflow spans;
  // normalise those to the v2 SDK shape (instrumentationScope + resource)
  // before the OTLP exporter serialises them.
  const processor = {
    onStart(span, parent) { try { innerProcessor.onStart(span, parent); } catch { /* ignore */ } },
    onEnd(span) {
      if (!span) return;
      const scope = span.instrumentationScope || span.instrumentationLibrary;
      const normalised = new Proxy(span, {
        get(target, prop) {
          if (prop === 'instrumentationScope') return scope && scope.name ? scope : { name: 'temporal-workflow', version: '1.28.0' };
          if (prop === 'resource') return target.resource || resource;
          if (prop === 'instrumentationLibrary') return undefined;
          const v = target[prop];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
      return innerProcessor.onEnd(normalised);
    },
    shutdown: () => innerProcessor.shutdown(),
    forceFlush: () => innerProcessor.forceFlush(),
  };
  // Temporal client/worker plugin: propagates context across workflow/activity
  // boundaries and exports workflow spans through the same span processor.
  plugin = new OpenTelemetryPlugin({ resource, spanProcessor: processor });
  sdk = new NodeSDK({
    resource,
    spanProcessors: [processor],
    instrumentations: [getNodeAutoInstrumentations({
      '@opentelemetry/instrumentation-fs': { enabled: false },
      '@opentelemetry/instrumentation-dns': { enabled: false },
      '@opentelemetry/instrumentation-net': { enabled: false },
    })],
  });
  sdk.start();
  started = true;
  return true;
}

export function getOtelPlugin() {
  return plugin;
}

export async function shutdownTelemetry() {
  if (!started || !sdk) return;
  started = false;
  try { await sdk.shutdown(); } catch { /* best effort */ }
}

export async function withSpan(name, attributes, fn) {
  const tracer = trace.getTracer('healix');
  return tracer.startActiveSpan(name, { attributes: cleanAttrs(attributes) }, async (span) => {
    try {
      const result = await fn(span);
      if (span.status?.code !== SpanStatusCode.ERROR) span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (e) {
      span.recordException(e);
      span.setStatus({ code: SpanStatusCode.ERROR, message: String(e?.message || e).slice(0, 300) });
      throw e;
    } finally {
      span.end();
    }
  });
}

export function markSpanError(span, message) {
  if (!span) return;
  span.setStatus({ code: SpanStatusCode.ERROR, message: String(message || 'error').slice(0, 300) });
}

export function setSpanAttributes(attributes) {
  const span = trace.getActiveSpan();
  if (!span) return;
  for (const [k, v] of Object.entries(cleanAttrs(attributes))) {
    if (v !== undefined && v !== null) span.setAttribute(k, v);
  }
}

function cleanAttrs(attrs = {}) {
  const out = {};
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === '') continue;
    out[k] = typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : JSON.stringify(v).slice(0, 300);
  }
  return out;
}
