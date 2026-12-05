# Quick start

## Prerequisites

- macOS or Linux; Node.js **22.23+**, or a supported newer LTS.
- Terraform **>=1.10, <2**; templates pin CI to 1.17.3.
- Git and GitHub CLI (`gh`), authenticated for repository/workflow creation.
- Cloudflare account with R2 already enabled and a workers.dev subdomain.
- Cloudflare account with an Account API token holding Account API Tokens: Edit,
  or a cf OAuth login that can mint Account API tokens.
- GitHub account with permission to create repositories, environments and
  Actions secrets. Setup verifies this when writing secrets; it never falls
  back to repository secrets or makes a private project public.

## Create locally

```sh
npx cf-stack create
```

Use the package manager selector to view pnpm, Yarn or Bun launcher commands.
Yarn examples use modern Yarn (`yarn dlx`), not Yarn Classic.
Generated projects still require `npm install`: setup and CI depend on
`package-lock.json`. The selector leaves npm installation and registry
maintenance commands unchanged.

Or use an explicit, non-interactive request:

```sh
npx cf-stack create my-service \
  --visibility private \
  --resource d1:DB --resource kv:CACHE \
  --non-interactive --json
cd my-service
npm install
npm run dev
```

To run from a source checkout, use
`node /path/to/cf-stack/bin/cf-stack.js` or `npm link`.

## Authenticate locally

Inside the generated project:

```sh
gh auth login --scopes workflow

# Recommended: an Account API token with Account API Tokens: Edit
export CF_STACK_BOOTSTRAP_TOKEN=...
```

Account API token creation is not reliably available through cf OAuth. Create
the bootstrap token in **Manage account → Account API tokens** with Account API
Tokens: Edit, Account Settings Read and the selected Worker/KV/D1/R2 permissions.
`CLOUDFLARE_API_TOKEN` works as a fallback. The token is used only for local
setup, never stored or uploaded. Revoke it when you no longer need credential
rotations.

Alternatively, `npx cf auth login --use-keyring` works only if
`cf auth whoami --json` shows `account_api_tokens:create`. Tokens created by
setup cannot exceed the bootstrap credential's permissions. An existing Wrangler
login is not reused.

## Preview and set up

```sh
npx cf-stack setup --account <32-hex-account-id> \
  --repo <your-login/my-service> --dry-run --json

npx cf-stack setup --account <32-hex-account-id> \
  --repo <your-login/my-service> --yes --deploy
```

`--yes` authorizes the displayed remote setup. `--deploy` separately authorizes
the initial commit/push and waiting for a verified deployment.

For an already committed repo, setup refuses to auto-commit dirty changes.
Review and commit changes yourself before using `--deploy`.

## Add a resource

```sh
npx cf-stack add r2 --binding FILES
git diff
npm run check
```

If adding a new service category, rerun setup to update the deployment token
before pushing. After setup, main pushes deploy automatically.
