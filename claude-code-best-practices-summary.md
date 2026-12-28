# Claude Code Best Practices: Talk Summary

**Main point:** Lydia, from the Claude Code team at Anthropic, argues that developers are moving from supervising every step to managing many long-running sessions. The old best practices still apply, but the model, the harness or the environment now handles most of them.

## Steering → the model

- Newer models such as Opus 5.5 and Fable 5.2 need much less mid-session correction.
- Limit CLAUDE.md to what Claude can't learn from the code. Shouted rules like "IMPORTANT!" can make results worse.
- `doctor prompt audit` checks your CLAUDE.md and skills for instructions the current model no longer needs.

## Approvals → auto mode

- A classifier allows commands it considers safe and blocks those it's unsure about.
- If it blocks too much, list your trusted repos, domains and buckets in settings, in plain English.

## Safety → deny rules and isolation

- In an Anthropic study, auto mode blocked 89% of clearly dangerous commands, while only about 14% of people caught one. Since some still get through, use deny rules for anything you can't undo.
- Deny rules can't see what a script does once it's running. A sandbox limits the files and hosts that shell commands can reach.
- Cloud sessions isolate the whole session and keep running with your laptop closed. Pushes and messages still have real effects, so keep auto mode and deny rules on.

## Checking → tests, hooks and CI

- Define what "done" looks like, with pass/fail checks along the way, and ask to see the actual output.
- Use hooks for checks that must run. They need to **exit with code 2** to send Claude back to fix a failure; with code 1, the task is still marked complete.
- CI applies the same checks to every PR, and autofix can handle failures. Her team has a fresh Claude session review each PR, then adds human reviewers based on risk.

## Starting sessions → an orchestrator

- In Claude Code projects (beta), one main session splits up the work, starts other sessions and checks their results.
- She suggests Fable for the orchestrator and Opus 5.5 for the workers.

## Her suggested first step

Make sure your CI catches what matters and configure a cloud environment. Then give Claude a much bigger task than usual, and wherever you're still needed is the next thing to hand over.
