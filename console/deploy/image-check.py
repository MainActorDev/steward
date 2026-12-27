#!/usr/bin/env python3
"""Checks a built Console image (phase-3 plan §12.2, §12.4; used by .github/workflows/console-image.yml).

  image-check.py index <index.json | ->
      The image index (OCI index or Docker manifest list, e.g. `docker buildx imagetools inspect --raw <ref>@<digest>`)
      lists exactly linux/amd64 and linux/arm64 (D5): no other platform, no duplicate, and no `unknown/unknown`
      attestation entry (the build runs with provenance and SBOM off; the one attestation is GitHub's, P21).

  image-check.py layout <oci-layout.tar> [--build-platform linux/x64] [--marker <path> --what <text>]
      The same check on an OCI layout tarball (`docker/build-push-action` with `outputs: type=oci,dest=…`, the pull
      request build that pushes nothing), then reads /app/console/web/build-platform from every platform's image and
      requires each to equal --build-platform: the web app was built once, on the runner's platform, and copied into
      both images (P21; without `FROM --platform=$BUILDPLATFORM` the arm64 image would say linux/arm64).
      --marker names another image's marker file (serve-image.yml: usr/local/share/steward-serve/build-platform, the
      platform that ran tsc for the steward serve image) and --what the build it stands for, in messages.
      --sbom-packages a,b (serve-image.yml, S6 review L2) also requires each platform's SBOM attestation (BuildKit's
      SPDX, in-toto predicate https://spdx.dev/Document) to list those packages; it implies --sbom.

  --sbom (index and layout)
      The index may, and must, hold one BuildKit attestation manifest per platform (platform unknown/unknown,
      annotations vnd.docker.reference.type=attestation-manifest and vnd.docker.reference.digest=<that platform's
      manifest>): the serve image's SBOMs. Any other unknown/unknown entry still fails.

Exit code 0 when every check passes, 1 with one line per failure otherwise. Standard library only.
"""

import argparse
import gzip
import io
import json
import sys
import tarfile

EXPECTED = ("linux/amd64", "linux/arm64")
MARKER = "app/console/web/build-platform"
INDEX_TYPES = ("application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json")


def platform_of(entry):
    p = entry.get("platform") or {}
    name = f"{p.get('os', '?')}/{p.get('architecture', '?')}"
    variant = p.get("variant")
    # containerd normalises linux/arm64/v8 to linux/arm64; registries show either
    if variant and not (p.get("architecture") == "arm64" and variant == "v8"):
        name += f"/{variant}"
    return name


ATTESTATION = "attestation-manifest"


def check_index(index, expected=EXPECTED, sbom=False, attestations=None):
    """returns (errors, {platform: manifest descriptor}); with sbom, fills attestations {platform: descriptor}"""
    errors = []
    media = index.get("mediaType")
    if media is not None and media not in INDEX_TYPES:
        errors.append(f"not an image index: mediaType {media}")
    entries = index.get("manifests") or []
    if sbom:
        att = [e for e in entries if (e.get("annotations") or {}).get("vnd.docker.reference.type") == ATTESTATION]
        entries = [e for e in entries if e not in att]
    seen = {}
    for e in entries:
        name = platform_of(e)
        if name in seen:
            errors.append(f"platform {name} listed twice")
        seen[name] = e
    extra = sorted(set(seen) - set(expected))
    missing = sorted(set(expected) - set(seen))
    if extra:
        errors.append(f"unexpected platforms: {', '.join(extra)}")
    if missing:
        errors.append(f"missing platforms: {', '.join(missing)}")
    if sbom:
        by_digest = {d.get("digest"): name for name, d in seen.items()}
        found = {}
        for a in att:
            ref = a["annotations"].get("vnd.docker.reference.digest")
            name = by_digest.get(ref)
            if name is None:
                errors.append(f"an attestation manifest refers to {ref}, which is no platform of this index")
            elif name in found:
                errors.append(f"{name}: two attestation manifests")
            else:
                found[name] = a
        for name in sorted(set(seen) & set(expected)):
            if name not in found:
                errors.append(f"{name}: no SBOM attestation manifest")
        if attestations is not None:
            attestations.update(found)
    return errors, seen


class Layout:
    def __init__(self, path):
        self.tar = tarfile.open(path, mode="r:")

    def read(self, name):
        f = self.tar.extractfile(name)
        if f is None:
            raise KeyError(name)
        return f.read()

    def blob(self, digest):
        algo, hexd = digest.split(":", 1)
        return self.read(f"blobs/{algo}/{hexd}")

    def json_blob(self, digest):
        return json.loads(self.blob(digest))


def find_in_layers(layout, manifest, path):
    """the file's bytes from the topmost layer that holds it, else None"""
    for layer in reversed(manifest.get("layers") or []):
        raw = layout.blob(layer["digest"])
        media = layer.get("mediaType", "")
        if media.endswith("+gzip") or media.endswith(".gzip") or raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        elif media.endswith("+zstd"):
            raise ValueError(f"zstd layer {layer['digest']}: not supported by this check")
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as t:
            for name in (path, "./" + path):
                try:
                    m = t.getmember(name)
                except KeyError:
                    continue
                f = t.extractfile(m)
                if f is not None:
                    return f.read()
    return None


def cmd_index(args):
    data = sys.stdin.read() if args.file == "-" else open(args.file, encoding="utf-8").read()
    att = {}
    errors, seen = check_index(json.loads(data), sbom=args.sbom, attestations=att)
    for name in sorted(seen):
        print(f"{name} {seen[name].get('digest')}")
        if name in att:
            print(f"{name}: SBOM attestation {att[name].get('digest')}")
    return errors


def sbom_packages(layout, attestation):
    """the package names of the attestation manifest's SPDX layer, or None when it has none"""
    manifest = layout.json_blob(attestation["digest"])
    for layer in manifest.get("layers") or []:
        if (layer.get("annotations") or {}).get("in-toto.io/predicate-type", "").startswith("https://spdx.dev/Document"):
            statement = json.loads(layout.blob(layer["digest"]))
            return {p.get("name") for p in (statement.get("predicate") or {}).get("packages") or []}
    return None


def cmd_layout(args):
    layout = Layout(args.file)
    top = json.loads(layout.read("index.json"))
    entries = top.get("manifests") or []
    # buildx writes one entry: the multi-platform image index
    index = top
    if len(entries) == 1 and entries[0].get("mediaType") in INDEX_TYPES:
        index = layout.json_blob(entries[0]["digest"])
    want = [p for p in (args.sbom_packages or "").split(",") if p]
    att = {}
    errors, seen = check_index(index, sbom=args.sbom or bool(want), attestations=att)
    for name in sorted(seen):
        if want and name in att:
            names = sbom_packages(layout, att[name])
            if names is None:
                errors.append(f"{name}: the attestation manifest holds no SPDX SBOM")
            else:
                lacking = [p for p in want if p not in names]
                for p in lacking:
                    errors.append(f"{name}: the SBOM does not list {p}")
                if not lacking:
                    print(f"{name}: SBOM lists {', '.join(want)} ({len(names)} packages)")
        manifest = layout.json_blob(seen[name]["digest"])
        got = find_in_layers(layout, manifest, args.marker)
        text = got.decode().strip() if got is not None else None
        print(f"{name}: /{args.marker} = {text}")
        if text is None:
            errors.append(f"{name}: /{args.marker} is missing")
        elif args.build_platform and text != args.build_platform:
            errors.append(f"{name}: {args.what} was built on {text}, not once on the runner's {args.build_platform}")
    return errors


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("index")
    a.add_argument("file")
    a.add_argument("--sbom", action="store_true")
    b = sub.add_parser("layout")
    b.add_argument("file")
    b.add_argument("--build-platform", default="linux/x64")
    b.add_argument("--marker", default=MARKER)
    b.add_argument("--what", default="the web app")
    b.add_argument("--sbom", action="store_true")
    b.add_argument("--sbom-packages", default="")
    args = ap.parse_args(argv)
    errors = cmd_index(args) if args.cmd == "index" else cmd_layout(args)
    for e in errors:
        print(f"IMAGE CHECK FAILED: {e}", file=sys.stderr)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
