# Generated OTLP trace messages

The `*_pb.ts` files below this folder are generated **once** and checked in (phase-9 plan §16, owner-approved
dependency `@bufbuild/protobuf`). Do not edit them by hand; regenerate instead.

- Source: `open-telemetry/opentelemetry-proto` tag `v1.12.0`, commit `ecc4a208ffff407fe3d29740ae7cc7f998e4a9d0`.
- Files: `trace/v1/trace.proto` and what it imports (`common/v1/common.proto`, `resource/v1/resource.proto`), plus
  `collector/trace/v1/trace_service.proto` for `ExportTraceServiceRequest` / `ExportTraceServiceResponse` (the
  request and the `partial_success` answer of `POST /otlp/v1/traces`).
- Generator: `@bufbuild/protoc-gen-es` 2.17.0 (`target=ts,import_extension=ts`), run through `@bufbuild/buf` 1.76.0.
  Neither is a dependency of this repo; the runtime is `@bufbuild/protobuf` 2.x (same major as the generator).

To regenerate, in an empty scratch folder outside the repo:

```sh
git clone --depth 1 --branch v1.12.0 https://github.com/open-telemetry/opentelemetry-proto.git
npm install @bufbuild/buf@1.76.0 @bufbuild/protoc-gen-es@2.17.0
cat > buf.gen.yaml <<'EOF'
version: v2
plugins:
  - local: ./node_modules/.bin/protoc-gen-es
    out: gen
    opt: [target=ts, import_extension=ts]
EOF
P=opentelemetry-proto/opentelemetry/proto
npx buf generate opentelemetry-proto --template buf.gen.yaml \
  --path $P/collector/trace/v1/trace_service.proto --path $P/trace/v1/trace.proto \
  --path $P/common/v1/common.proto --path $P/resource/v1/resource.proto
```

then copy `gen/opentelemetry/` here, keep the four-line header on each file (update the tag, commit and versions), and
run `test/otlp-proto.test.ts`.

Decoding rules live in `../decode-proto.ts`: `readUnknownFields: false` and the library's default recursion limit
of 100 nested messages (plan §5.1 D4).
