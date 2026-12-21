# CLAUDE.md

## Cloud sessions

Rules for any Claude Code cloud session (`claude --cloud`) working in this repo:

- Work only on your session's branch (named `crew/<name>-1221` or `cloud/<name>-1221`). Never commit to or push main/master.
- Never touch credentials: no `.env*`, no `*credentials*` files, no secrets folders. Do not print or write any DSN or key.
- No homeowner data in commits, reports or fixtures: counts only (no owner names, home addresses, phones, emails).
- ANY refusal ends that step: a guard, auto mode, a permission denial, a safety check, or a CLI refusal. Report the refused command word for word. Never resend a reworded, split or equivalent version of it, even if the refusal message says a retry is allowed.
- No merges, no force pushes, no tags, no branch deletes, no repo settings changes. Noah merges and lands.
- `.claude/settings.json` deny rules back this up, but the GitHub proxy does not stop a push to main: branch protection (where the plan allows it) and these rules are the only guards.
