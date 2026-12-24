#!/bin/sh
# p3: size, dependencies and licence of the protobuf decoder candidates (npm registry)
for p in protobufjs @bufbuild/protobuf long @opentelemetry/otlp-transformer; do
  echo "== $p"; npm view "$p" version dist.unpackedSize dependencies license --json
done
