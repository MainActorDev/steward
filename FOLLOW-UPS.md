# Follow-ups

Known gaps that were found during a phase, judged not to block its release, and left for later. Each entry says where
it came from, what is wrong, and a proposed fix. Remove an entry in the PR that fixes it.

## Steward Console

### The Console image is tagged before its published digest is tested (found in the steward serve S6 review)

- **Where:** `.github/workflows/console-image.yml`, on `main` and on `console-vX.Y.Z` tags.
- **What:** `publish` pushes the image with its tags (`edge`, `sha-<commit>`, `X.Y.Z`, `X.Y`), and `verify` tests that
  digest afterwards, on amd64 only. A release whose digest fails `verify` is already public under `X.Y.Z`, which the
  runbook says never to move; arm64 is never smoke-tested. The serve image fixed the same order in S6
  (`serve-image.yml`: push by digest, verify on both platforms, then tag behind an approval). It was left out of S6
  because the Console's verify runs the Compose smoke test with PostgreSQL and Caddy, and Console 0.9.0 (migration
  0011) was that change's first run.
- **Proposed fix (before the next Console release):** do it as `serve-image.yml` does. `publish` pushes by digest
  only; `verify` becomes a matrix with a native arm64 leg (`ubuntu-24.04-arm`) running the same Compose smoke test; a
  final job sets the tags with `docker buildx imagetools create` and checks that each resolves to the verified digest;
  release tags wait in a `console-image` environment with required reviewers. Update `docs/releasing.md` and the tag
  table in `docs/console.md`.
