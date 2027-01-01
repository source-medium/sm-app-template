# Security

## Reporting a vulnerability

Report security issues privately through GitHub: on this repository's
**Security** tab, choose **Report a vulnerability**. Please do not open a
public issue.

If your report involves a live credential, do not include it. If you believe
an app key or password was exposed, follow
[replacing secrets](docs/operations.md#replacing-secrets) and contact
SourceMedium immediately. For an exposed developer token, an admin or editor
revokes it under **Manage developer tokens** in the app's settings.

## Supported versions

Until the first release, security fixes go to `main`; afterward they go to the
latest release of this template. An app SourceMedium hosts takes them on its own
while it runs the standard template. Your copy is your code: to take a fix,
commit your work and follow [the update guide](docs/updating.md) through plan,
apply and verify. `pnpm template:update` alone only prints the plan. The files
that carry a "Template version" header are where fixes usually land.

## Scope and design limits

The app is built for trusted internal viewers who may all see the app's whole
warehouse scope. On a copy you deploy yourself, the shared password is one
identity for everyone. These are design limits, documented in
[docs/auth.md](docs/auth.md), not vulnerabilities. Changes you make to your copy
are outside SourceMedium's support.
