# Security Policy

## Supported Versions

Security fixes are provided for the latest published `0.x` minor release of `@ihyeon/flow-qa`.

| Version | Supported |
| --- | --- |
| Latest published `0.x` minor | Yes |
| Older `0.x` minors | No |

## Reporting a Vulnerability

Please report security vulnerabilities privately through GitHub Security Advisories:

- https://github.com/hyeonse-swing/flow-qa/security/advisories/new

Do **not** open a public issue or pull request for undisclosed security vulnerabilities.

When reporting, please include:
- The affected surface (CLI, local web UI, programmatic API, or schema/report parser) and version
- Clear reproduction steps or a minimal proof of concept
- Expected impact and any known mitigations

You can expect an initial acknowledgment within 7 days.

## Security Model & Telemetry

Flow QA is local-first and sends zero product telemetry:

- The CLI and web UI run locally (`127.0.0.1` by default) and store workspaces, suites, and reports on your machine.
- Target and model URLs require HTTPS (HTTP is restricted to loopback addresses).
- Optional model API keys are referenced by environment variable name in `flowqa.config.json` rather than storing secret values on disk.
