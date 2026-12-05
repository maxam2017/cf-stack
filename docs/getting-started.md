# Quick start

## Prerequisites

- macOS or Linux; Node.js **22.23+**, or a supported newer LTS.
- Terraform **>=1.10, <2**; templates pin CI to 1.17.3.
- Git and GitHub CLI (`gh`), authenticated for repository/workflow creation.
- Cloudflare account with R2 already enabled and a workers.dev subdomain.
- Cloudflare Super Administrator or API Token Provisioning role.
- GitHub Pro for private-repository environment secrets. Public works on Free.

## Create locally

```sh
npx cf-stack create
```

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

The package is not available from npm until its first release. While developing
cf-stack itself, use `node /path/to/cf-stack/bin/cf-stack.js` or `npm link`.

## Authenticate locally

Inside the generated project:

```sh
npx cf auth login --use-keyring
gh auth login --scopes workflow
```

Review the browser's granted scopes; cf needs token-provisioning, R2 bootstrap,
and the selected application service permissions. `cf auth scopes` shows granted
scopes. Tokens cannot exceed your own role or the OAuth permissions granted.
An existing Wrangler login is not reused.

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
