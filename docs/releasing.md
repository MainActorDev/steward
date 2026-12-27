# Releasing the SDK to npm

`@mainactordev/steward` is published from a `vX.Y.Z` tag by
[`.github/workflows/publish.yml`](../.github/workflows/publish.yml). Nobody runs `npm publish` by hand, and no step
that holds the publish credential runs project code:

| Job | Permissions | What it does |
|---|---|---|
| `build` | `contents: read` | Guard (the tag is exactly `vX.Y.Z`, equal to `package.json` and `STEWARD_VERSION`, on `main`), `pnpm install --frozen-lockfile`, typecheck, `pnpm pack`, the consumer smoke test on Node 24.24.0, upload the tarball and its sha256 |
| `smoke-minimum` | `contents: read` | The same tarball (sha256 checked) through the smoke test on Node 24.12.0 |
| `publish` | `id-token: write` only, environment `npm` | Download the tarball, check its sha256 against `build`'s output, set up Node 24.24.0, print the auth path (bootstrap: stop unless the registry answers), pick the dist-tag, `npm stage publish <tarball> --provenance --access public --ignore-scripts --tag <dist-tag>`. No checkout, no install, no project code |

`npm stage publish` uploads the version without making it public. A maintainer then approves it with 2FA on
npmjs.com (or `npm stage approve`). That approval is the release's human gate, together with the required reviewer
on the `npm` environment.

The workflow has two auth paths, chosen by the `npm` environment's variable `NPM_BOOTSTRAP`:

- **Trusted publishing (OIDC), the normal path** (`NPM_BOOTSTRAP` unset or not `true`): no token exists. npm
  exchanges the job's OIDC token for a short-lived publish credential and adds provenance automatically.
- **Bootstrap** (`NPM_BOOTSTRAP=true`), for the first publish only: a stage-only granular token in the environment's
  secret `NPM_TOKEN`. npm can only configure a trusted publisher for a package that already exists. The step refuses
  when `@mainactordev/steward` already has a released version.

The run's log and annotations say which path ran (`npm auth: trusted publishing (OIDC), no token` or
`npm auth: bootstrap token …`).

## What npm's docs say (read 2026-12-27)

| Fact | Source |
|---|---|
| Trusted publishing needs npm ≥ 11.5.1 and Node ≥ 22.14.0; "The npm CLI automatically detects OIDC environments and uses them for authentication before falling back to traditional tokens." | [Trusted publishing](https://docs.npmjs.com/trusted-publishers) (last edited 2026-10-06) |
| A trusted publisher is added in the package's settings ("Navigate to your package settings on npmjs.com"); the CLI: "Package must exist: The package you're configuring must already exist on the npm registry." | [Trusted publishing](https://docs.npmjs.com/trusted-publishers); [`npm trust`](https://docs.npmjs.com/cli/v11/commands/npm-trust) (2026-06-02) |
| "Allowed actions (optional): npm stage publish is always allowed. Choose whether this trusted publisher can also publish directly with npm publish …"; configurations created after Sep 03, 2026 "are automatically set to allow npm stage publish". | [Trusted publishing](https://docs.npmjs.com/trusted-publishers) |
| "A newly created trusted publisher configuration must complete its first successful publish within 2 days", or it expires and must be deleted and re-created. | [Trusted publishing](https://docs.npmjs.com/trusted-publishers) |
| With trusted publishing from GitHub Actions, provenance is generated "by default—you don't need to add the --provenance flag" (public repository, public package). | [Trusted publishing](https://docs.npmjs.com/trusted-publishers); [Generating provenance statements](https://docs.npmjs.com/generating-provenance-statements) (2026-05-04) |
| After trusted publishing works: package Settings → Publishing access → "Require two-factor authentication and disallow tokens"; "Your trusted publishers will continue to work normally." Stage-only trusted publishers plus disallowed tokens is "the maximum security posture". | [Trusted publishing](https://docs.npmjs.com/trusted-publishers); [Requiring 2FA for package publishing](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification) (2026-08-03) |
| "You can use staged publishing for both new and existing packages. When you stage a package that does not yet exist, npm publishes a placeholder version of the package with the version 0.0.0-stage. This placeholder version is publicly available …" Needs npm ≥ 11.15.0. `npm stage publish` "does not require 2FA"; approve needs 2FA. | [Staged publishing](https://docs.npmjs.com/staged-publishing) (2026-11-10); [`npm stage`](https://docs.npmjs.com/cli/v11/commands/npm-stage) |
| "As of November 2025, only Granular access tokens are supported. Legacy access tokens have been removed." A token can be "Read and write (stage only)"; `npm publish` with it fails `E_STAGE_REQUIRED`. "The ability to publish new package versions directly with a granular access token will be removed in January 2027." | [About access tokens](https://docs.npmjs.com/about-access-tokens) (2026-09-10); [Creating and viewing access tokens](https://docs.npmjs.com/creating-and-viewing-access-tokens) |
| `npm stage list/view/approve/reject` "require interactive authentication and cannot use OIDC tokens". | [Trusted publishing](https://docs.npmjs.com/trusted-publishers) |
| `npm stage publish`'s `--tag` "follows the same logic as npm publish … For pre-release versions … and non-latest semver versions, the tag must be explicitly provided"; "The tag is an immutable property of the staged package." | [`npm stage`](https://docs.npmjs.com/cli/v11/commands/npm-stage) (2026-09-29) |
| "Tags that can be interpreted as valid semver ranges will be rejected … use tags that do not begin with a number or the letter v." | [`npm dist-tag`](https://docs.npmjs.com/cli/v11/commands/npm-dist-tag) (2025-10-04) |
| npx: "If any requested packages are not present in the local project dependencies, then a prompt is printed, which can be suppressed by providing either --yes or --no. When standard input is not a TTY or a CI environment is detected, --yes is assumed." | [`npm exec`](https://docs.npmjs.com/cli/v11/commands/npm-exec) (2025-10-04) |

Node 24.24.0 ships npm 11.21.3 (has `npm stage`); Node 24.12.0 ships npm 11.6.2 (`Unknown command: "stage"`). The
publish job uses 24.24.0.

## One-time setup and the first publish (owner)

Do these in order. Steps 1–4 can be done any time before the release; steps 5–9 are the release itself.

**1. Claim the npm scope.** The registry has no user or organization `mainactordev` yet
(`GET https://registry.npmjs.org/-/org/mainactordev/package` → `Scope not found`, 2026-12-27). On npmjs.com, sign in,
click your avatar → **Add Organization**, name it `mainactordev`, choose the free plan (unlimited public packages).
Skip this if your npm username is `mainactordev`.

**2. Turn on 2FA** for your npm account (avatar → **Account** → **Two-Factor Authentication** → enable, preferably a
security key or an authenticator app). Staged approval needs it.

**3. GitHub: the `npm` environment.** On github.com/MainActorDev/steward → **Settings** → **Environments** → **New
environment** → name `npm` → **Configure environment**:
   - **Required reviewers**: tick it, add the maintainers who may release, and tick **Prevent self-review** if more
     than one maintainer can approve.
   - **Deployment branches and tags** → **Selected branches and tags** → **Add deployment branch or tag rule** → Ref
     type **Tag**, name pattern `v*` → **Add rule**.
   - **Save protection rules**.

**4. GitHub: a tag ruleset**, so only maintainers can create release tags. **Settings** → **Rules** → **Rulesets** →
**New ruleset** → **New tag ruleset**:
   - Ruleset name `release tags`, **Enforcement status** **Active**.
   - **Bypass list** → **Add bypass** → **Repository admin** (or the maintainers' team).
   - **Target tags** → **Add target** → **Include by pattern** → `v*`.
   - Rules: **Restrict creations**, **Restrict updates**, **Restrict deletions**, **Block force pushes**.
   - **Create**.

**5. npm: a bootstrap token** (stage only, short-lived). npmjs.com → avatar → **Access Tokens** → **Generate New
Token**:
   - Name `steward-bootstrap`, **Expiration** 7 days.
   - **Packages and scopes** → **Permissions** **Read and write (stage only)** → **Only select packages and scopes** →
     `@mainactordev`.
   - **Organizations**: No access. Leave **Bypass two-factor authentication** unticked.
   - **Generate token** and copy it (shown once).

**6. GitHub: give the token to the `npm` environment only.** **Settings** → **Environments** → `npm`:
   - **Environment secrets** → **Add environment secret** → name `NPM_TOKEN`, value the token.
   - **Environment variables** → **Add environment variable** → name `NPM_BOOTSTRAP`, value `true`.

**7. Tag the release** (a maintainer, on the release commit on `main`, after `package.json` and `src/version.ts` say
X.Y.Z):

   ```bash
   git tag -a v0.17.0 -m "Steward 0.17.0" && git push origin v0.17.0
   ```

   `build` and `smoke-minimum` run; `publish` waits for a required reviewer (**Actions** → the run → **Review
   deployments** → tick `npm` → **Approve and deploy**). The `npm auth mode` step must say
   `npm auth: bootstrap token …`; the stage step prints `@mainactordev/steward@0.17.0 (staged)`.

**8. npm: approve the staged version.** npmjs.com → avatar → **Staged Packages** → `@mainactordev/steward` 0.17.0 →
check the version, the publisher and that the SHASUM equals the one in the workflow run's summary (the publish job
prints the staged tarball's sha1, npm's SHASUM, and its sha256) → **Approve** → 2FA. Or from a terminal logged in to npm: `npm stage list @mainactordev/steward`, then
`npm stage approve <stage-id>`. Check: `npm view @mainactordev/steward dist-tags` shows `latest: '0.17.0'`.

**9. Close the bootstrap** right after the approval:
   - GitHub **Settings** → **Environments** → `npm`: delete the secret `NPM_TOKEN`, delete the variable
     `NPM_BOOTSTRAP` (or set it to `false`).
   - npmjs.com → **Access Tokens** → delete `steward-bootstrap`.
   - npmjs.com → the package → **Settings** → **Publishing access** → **Require two-factor authentication and disallow
     tokens** → **Update Package Settings**.

The placeholder `0.0.0-stage` that npm created at step 7 stays listed; npm's docs don't say it can be removed. If you
want it marked: `npm deprecate @mainactordev/steward@0.0.0-stage "placeholder from the first staged publish"`.

## Every later release

**10. Within 2 days before the next tag, add the trusted publisher** (an unused configuration expires after 2 days;
if one expired, delete it and add it again). npmjs.com → the package → **Settings** → **Trusted Publisher** →
**GitHub Actions**:
   - **Organization or user** `MainActorDev`, **Repository** `steward`, **Workflow filename** `publish.yml`,
     **Environment name** `npm`.
   - **Allowed actions**: leave **npm publish** and **npm dist-tag** unticked (stage only; `npm stage publish` is
     always allowed).
   - Save. npm doesn't check the fields when you save; a typo shows up as `ENEEDAUTH` at the next release.

**11. Tag** as in step 7. The `npm auth mode` step must say `npm auth: trusted publishing (OIDC), no token`; approve
the deployment, then approve the staged version as in step 8, the same day (below).

After that, only steps 7 (tag), the deployment approval and 8 (npm approval) repeat.

**Approve the staged version the same day you stage it**, above all on the first trusted run after step 10: npm's docs
say a new trusted-publisher configuration must complete its "first successful publish within 2 days", and they don't
say whether a stage that is still waiting for approval counts as that publish. Approving the same day keeps either
reading safe; if a configuration expires anyway, delete it and add it again (step 10), then approve.

**A release below the current `latest`** (a backport: 0.17.1 after 0.18.0) is staged with its line's dist-tag
(`latest-0.17` before 1.0, `latest-X` after; the `npm dist-tag` step prints which), so `latest` stays on the newest
line, the way npm tags its own older lines (`latest-6`, `latest-7`). Users install it with
`npm install @mainactordev/steward@latest-0.17`.

## If something fails

- `NPM_BOOTSTRAP is true but @mainactordev/steward is already on npm`: the package has a released version; finish
  step 9 and use trusted publishing (step 10).
- `ENEEDAUTH` / `Unable to authenticate` on the trusted path: the trusted publisher's fields must match exactly
  (`MainActorDev`, `steward`, `publish.yml`, `npm`), the configuration may have expired (2 days), and `package.json`'s
  `repository.url` must be `git+https://github.com/MainActorDev/steward.git`.
- A version can't be staged or published twice. A re-pushed tag fails at the stage step; bump the version instead.
- `npm view @mainactordev/steward … failed (<code>)` in `npm auth mode` or `npm dist-tag`: the registry didn't answer
  (unreachable, 5xx, 429). Nothing was staged; re-run the job when npm is up (Actions → the run → **Re-run failed
  jobs**).
- `smoke-minimum` or `build` red: nothing reached npm; fix on `main`, delete the tag and re-tag.
