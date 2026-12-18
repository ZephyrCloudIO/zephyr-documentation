# Zephyr Cloud Docs

Welcome to the Zephyr Cloud documentation repository.

## Building docs

Built using [Rspress](https://rspress.dev/).
Run:

```bash
pnpm install
ZE_DISABLED=true pnpm build
```

`ZE_DISABLED=true` builds the docs without uploading them to Zephyr. Omit it only when you intend to publish a build.

## Pull request previews

Opening, pushing to, or reopening a same-repository PR publishes its head commit to
`zephyr-cloud-docs.zephyr-documentation.zephyrcloudio`. The Actions bot keeps one
comment with the stable `pr-<N>` link and the immutable build for that commit.
Forks and `release-please--*` branches skip previews.

The workflow reuses the repository secret `ZEPHYR_AUTH_TOKEN` as `ZE_SECRET_TOKEN`.
Its Zephyr identity needs permission to publish builds, read versions, and create,
update and delete environments for this app. GitHub supplies `GITHUB_TOKEN` with
`contents: read` and `pull-requests: write`. No additional secrets, variables or
wildcard DNS records are needed. The links use Zephyr's own hosts.

Closing or merging a PR runs cleanup from the base branch without installing
dependencies or building the site. It checks that the PR is still closed and
deletes only the environment recorded by the bot with the matching
`zephyr-docs-preview:pr-<N>` description. Keep the bot comment and description
intact until cleanup completes. Immutable versions remain available.

Run `pnpm test` to exercise the lifecycle with mocked GitHub and Zephyr APIs.

## Analytics

Client analytics now use PostHog (`posthog-js`) instead of Google Analytics.

- `PUBLIC_POSTHOG_KEY` (required to enable tracking)
- `PUBLIC_POSTHOG_HOST` (optional)
- `ui_host` is hardcoded in app init to `https://us.posthog.com`

## Sitemap Note

Because sitemap is not visible to the bundler (for now). We need to manually update
the site map file in the root of the repo when adding pages.

## Contributors

![Alt](https://repobeats.axiom.co/api/embed/fd0de09aa25d444bf55d21d43902d7c71f4e69d2.svg 'Repobeats analytics image')
