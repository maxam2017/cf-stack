# Choose a project

Pick a project by what you want to build. Each local project starts in a new
directory and includes code, commands, and a way to check the result. You do not
need to finish them in order.

If you have not run cf-stack before, start with the [quick start](getting-started.md).
To understand what the generated files do, read [how cf-stack works](how-it-works.md).

## Start with a template

| Project                           | What you build                                        | What you learn                                            | Cloud account needed? |
| --------------------------------- | ----------------------------------------------------- | --------------------------------------------------------- | --------------------- |
| [JSON API](worker-project.md)     | A Hono API with a custom JSON endpoint                | Worker routes, local development, and checks              | No                    |
| [SSR web app](web-app-project.md) | A React Router page with server data and an API route | Server rendering, resource routes, and production preview | No                    |

Choose the JSON API if you want a service without a browser UI. Choose the SSR
web app if you want pages and an API on the same origin. These are the two
supported [templates](templates.md), not different deployment modes of one app.

## Add persistence or caching

| Project                             | What you build                                           | What you learn                               | Cloud account needed? |
| ----------------------------------- | -------------------------------------------------------- | -------------------------------------------- | --------------------- |
| [D1 notes API](d1-project.md)       | An API that saves and lists notes                        | SQL migrations, bindings, and local D1       | No                    |
| [HTTP response cache](cache-api.md) | A public JSON endpoint with cache hit and miss responses | Cache keys, expiry, and local cache behavior | No                    |

D1 stores authoritative records. Cache API stores disposable HTTP responses.
Cache API is application code, not a resource you add with cf-stack.

The [resource reference](resources.md) also covers KV, R2, Durable Object
bindings, and Cron configuration. Those features do not yet have independent
project walkthroughs here. A Durable Object binding still needs an application
class export; `add do` does not write that class.

## Take a project to production

The [deployment and encrypted secrets walkthrough](tutorial.md) starts a separate
web-app project. Follow it to configure server secrets and public values, preview
cloud setup, deploy through GitHub Actions, and practice recovery.

That walkthrough requires Cloudflare and GitHub access. Local tutorial completion
does not authorize cloud resource creation or deployment.

For an app you have already built, use [cloud setup](setup.md) instead of creating
another project. Review [security and costs](security.md) before authorizing setup.

## Find a specific answer

- [Choose a template](templates.md).
- [Manage environment variables and secrets](environment.md).
- [Look up a CLI command](cli.md).
- [Declare a resource or change a D1 schema](resources.md).
- [Recover from a failed operation](troubleshooting.md).

Finish a project by running its verification steps. Then return here to choose
another project or continue to cloud setup.
