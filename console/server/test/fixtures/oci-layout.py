#!/usr/bin/env python3
"""Writes a small OCI layout tarball shaped like `docker buildx build --output type=oci,dest=…` of a multi-platform
image, for test/workflows.test.ts (console/deploy/image-check.py). Standard library only.

  oci-layout.py <out.tar> '<json: [{"platform": "linux/amd64", "marker": "linux/x64" | null, "path"?: "<marker path>"}, …]>'
  ("path" defaults to the Console's app/console/web/build-platform; "sbom": [names] adds a BuildKit-style attestation
  manifest with an SPDX in-toto layer listing those packages)
"""

import gzip
import hashlib
import io
import json
import sys
import tarfile

out, spec = sys.argv[1], json.loads(sys.argv[2])
blobs = {}


def add(data):
    d = hashlib.sha256(data).hexdigest()
    blobs[d] = data
    return "sha256:" + d


def layer(files):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as t:
        for name, content in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(content)
            t.addfile(info, io.BytesIO(content))
    return gzip.compress(buf.getvalue())


manifests = []
attestations = []
for entry in spec:
    os_, arch, *variant = entry["platform"].split("/")
    layers = [layer({"app/other": b"x"})]
    if entry.get("marker") is not None:
        layers.append(layer({entry.get("path", "app/console/web/build-platform"): (entry["marker"] + "\n").encode()}))
    config = json.dumps({"architecture": arch}).encode()
    manifest = json.dumps({
        "schemaVersion": 2,
        "mediaType": "application/vnd.oci.image.manifest.v1+json",
        "config": {"mediaType": "application/vnd.oci.image.config.v1+json", "digest": add(config), "size": len(config)},
        "layers": [{"mediaType": "application/vnd.oci.image.layer.v1.tar+gzip", "digest": add(l), "size": len(l)} for l in layers],
    }).encode()
    platform = {"os": os_, "architecture": arch}
    if variant:
        platform["variant"] = variant[0]
    mdigest = add(manifest)
    manifests.append({"mediaType": "application/vnd.oci.image.manifest.v1+json", "digest": mdigest, "size": len(manifest), "platform": platform})
    if entry.get("sbom") is not None:
        statement = json.dumps({"_type": "https://in-toto.io/Statement/v0.1", "predicateType": "https://spdx.dev/Document",
                                "predicate": {"spdxVersion": "SPDX-2.3", "packages": [{"name": n} for n in entry["sbom"]]}}).encode()
        acfg = b"{}"
        amanifest = json.dumps({
            "schemaVersion": 2,
            "mediaType": "application/vnd.oci.image.manifest.v1+json",
            "config": {"mediaType": "application/vnd.oci.image.config.v1+json", "digest": add(acfg), "size": len(acfg)},
            "layers": [{"mediaType": "application/vnd.in-toto+json", "digest": add(statement), "size": len(statement),
                        "annotations": {"in-toto.io/predicate-type": "https://spdx.dev/Document"}}],
        }).encode()
        attestations.append({"mediaType": "application/vnd.oci.image.manifest.v1+json", "digest": add(amanifest), "size": len(amanifest),
                             "platform": {"os": "unknown", "architecture": "unknown"},
                             "annotations": {"vnd.docker.reference.digest": mdigest, "vnd.docker.reference.type": "attestation-manifest"}})
manifests += attestations

index = json.dumps({"schemaVersion": 2, "mediaType": "application/vnd.oci.image.index.v1+json", "manifests": manifests}).encode()
top = json.dumps({"schemaVersion": 2, "mediaType": "application/vnd.oci.image.index.v1+json",
                  "manifests": [{"mediaType": "application/vnd.oci.image.index.v1+json", "digest": add(index), "size": len(index)}]}).encode()

with tarfile.open(out, mode="w") as t:
    def put(name, data):
        info = tarfile.TarInfo(name)
        info.size = len(data)
        t.addfile(info, io.BytesIO(data))
    put("oci-layout", b'{"imageLayoutVersion":"1.0.0"}')
    put("index.json", top)
    for d, data in blobs.items():
        put(f"blobs/sha256/{d}", data)
