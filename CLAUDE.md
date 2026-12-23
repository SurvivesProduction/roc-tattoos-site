# CLAUDE.md

## Cloud sessions

Rules for any Claude Code cloud session (`claude --cloud`) working in this repo:

- Work only on your session's branch (named `crew/<name>-1221` or `cloud/<name>-1221`). Never commit to or push main/master.
- Never touch credentials: no `.env*`, no `*credentials*` files, no secrets folders. Do not print or write any DSN or key.
- No homeowner data in commits, reports or fixtures: counts only (no owner names, home addresses, phones, emails).
- Safety refusals are final: the Orbit guard, auto mode, a permission denial, a sandbox or network block. Report the refused command WORD FOR WORD in your final message and never resend a reworded, split or equivalent version of it, even if the message says a retry is allowed. Repo tooling messages (suitelock "REFUSED: another heavy run holds the machine's solo slot", run_all.sh "tree unchanged", waitfor timeouts, test harness errors) are ordinary errors, not safety refusals: follow the option the message itself documents (for example ORBIT_WAIT_SUITE=1 to queue) or fix the cause. Never use --force or skip a check unless the task explicitly allows it.
- No merges, no force pushes, no tags, no branch deletes, no repo settings changes. Noah merges and lands.
- Push with a single plain command: `git push -u origin <your crew/ branch>`. No `;` or `&&` chains around it.
- `.claude/settings.json` deny rules back this up, but the GitHub proxy does not stop a push to main: branch protection (where the plan allows it) and these rules are the only guards.
