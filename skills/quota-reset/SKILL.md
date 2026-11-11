---
name: quota-reset
description: Inspect local Codex reset credits and the automatic reset policy in BB.
---
Use `bb quota-reset status --json` for policy, reserved budget and operation journal.
Use `bb quota-reset inspect --json` to read the local Codex account and credits without spending a reset.
Configure via BB plugin settings or `bb plugin config quota-reset set <key> <value>`.
Never enable or expand authorization unless the user explicitly requests it. The plugin does not expose a redemption tool to the model.
Current scope: local server-host Codex, allowlisted threads, ordinary turn.failed errors. No Account Pooler, remote hosts or automatic durable-goal resume. A pooled route always blocks redemption.
