# OTLP fixtures recorded from the official OpenTelemetry JS exporters (A12)

These four files are what the official exporters sent to a local catcher, byte for byte, for the same eight spans:

| File | Exporter | `content-type` | `content-encoding` |
|---|---|---|---|
| `traces.json` | `@opentelemetry/exporter-trace-otlp-http` | `application/json` | — |
| `traces.json.gz` | `@opentelemetry/exporter-trace-otlp-http` (`compression: 'gzip'`) | `application/json` | `gzip` |
| `traces.pb` | `@opentelemetry/exporter-trace-otlp-proto` | `application/x-protobuf` | — |
| `traces.pb.gz` | `@opentelemetry/exporter-trace-otlp-proto` (`compression: 'gzip'`) | `application/x-protobuf` | `gzip` |

`manifest.json` lists the Node version, the exact package versions and each request's headers (never a key).
`record.mjs` is the recording script; it documents the spans it creates (an HTTP root with a priced chat call, a
tool call, a call to an unknown model, a failed downstream call, a span whose parent never arrives, and one trace from
Steward's own tracer carrying its run id and cost).

The Console server's `test/a12-otlp.test.ts` posts each file through `/otlp/v1/traces` and checks that all four store
the same rows and the same priced usage.

## Re-recording

The exporters are never a dependency of this repository. Install them in a scratch folder outside the repo, then run
the script from this folder (the ids and timestamps change on every recording, and the test reads them from
`traces.json`):

```sh
mkdir -p /tmp/otel-rec && cd /tmp/otel-rec && echo '{"private":true}' > package.json
npm install --ignore-scripts @opentelemetry/sdk-trace@3.2.0 @opentelemetry/resources@3.2.0 @opentelemetry/api@1.10.0 \
  @opentelemetry/exporter-trace-otlp-http@0.303.0 @opentelemetry/exporter-trace-otlp-proto@0.303.0
cd -   # back to contracts/otlp/v1
OTEL_DIR=/tmp/otel-rec OUT_DIR=. node record.mjs
```
