# Quota Reset for BB

Experimental local plugin for opt-in automatic redemption of existing Codex reset credits. No reset purchases, API keys, or private pool-token access.

## Setup

Installed disabled. In Settings > Plugins > Quota Reset set:

- `threads`: exact allowed thread IDs, comma separated.
- `accountEmail`: exact local Codex ChatGPT account email (see `bb quota-reset inspect --json`).
- `beforeHours`: natural recovery must be strictly less than this many hours away (default 2).
- `maxResets`: total authorization budget, including uncertain/reserved attempts (default 1).
- `expiresAt`: explicit ISO timestamp, e.g. `2026-12-01T00:00:00Z`.
- `enabled`: true, only after checking the above.

The same settings are accessible with `bb plugin config quota-reset set <key> <value>`. Disable immediately with `bb plugin config quota-reset set enabled false`.

`bb quota-reset status --json` shows configuration and the persistent journal. `bb quota-reset inspect --json` reads local account and reset availability, without redemption. Settings and diagnostics are accessible through BB's normal full-trust plugin/CLI interfaces; this is not a security boundary against arbitrary local code.

## Behavior

Handles allowlisted local Codex turn failures classified as rate-limit/429. Serializes operations within the plugin. Checks server host, rejects pooled routing (including parent pools), pins identity, requires known blocking-window recovery inside the threshold, and persists a reservation plus UUID before consuming. Confirms identity in the redemption app-server connection. Reads usage again and requests a retry by failed request ID through the normal dispatch path only when recovery is confirmed and the thread has not changed.

The core enforces a single live retry for the original turn. Scheduling/rescheduling against the built-in Provider Retry must still be validated on a real failed turn before unattended use. The plugin never uses Send-now. Existing Provider Retry remains responsible for normal waiting.

## Limits

- Local Codex login on the BB server host only. Account Pooler routes are refused, even bypassed threads when global Codex pooling is enabled (conservative).
- No automatic `/goal resume`; durable goals that stop without turn.failed are not supported yet.
- No replay of missed failure events on startup. Persisted unresolved redemptions block further spending and require manual investigation; the plugin never blindly retries them or releases their budget.
- Budget is cumulative for the installation. Re-enabling does not reset it. Increasing the maximum is a new user authorization.
- Account pool status must be readable. An unavailable/disabled pool command fails closed.
- Unknown or unsupported response schemas fail closed.
- Revocation prevents new redemptions but cannot undo a request already sent.

## Validation

`npm run check`, `npm test`, `bb plugin build`, `node --test integration.test.mjs`.
Real reset consumption and continuation of a real blocked turn have not been exercised. Installation does not enable spending.
