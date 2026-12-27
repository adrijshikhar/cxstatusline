# Payload contract v1

This is the JSON cxstatusline's renderer works from. `cxstatusline render` reads exactly one such
object on stdin and prints one to three lines on stdout. Custom commands receive the same JSON on
stdin.

In Codex, you do not build it yourself. Codex sends a snapshot of the session to cxstatusline, which
turns it into this payload and adds what it finds on your machine (Git, the pull request, the host
name). The contract is **frozen**: new keys may be added, `payload_version` changes only on a breaking
change, and the renderer ignores keys it does not know.

Every key except `payload_version` is optional. Absent and `null` mean the same thing: there is no
value right now. The renderer must still print a sane line.

Values are **typed, never pre-formatted**. Enum-valued fields carry identifiers, not display text, so
the renderer can style and translate them.

The last column says where each value comes from in the footer. Names such as `thread.id` are fields
of Codex's snapshot.

| Key | Type | Source in the footer |
|---|---|---|
| `payload_version` | `1` | constant |
| `model.name` | string | `thread.model.display_name`, or `thread.model.id` without one |
| `model.reasoning` | string | `thread.model.reasoning_level` |
| `git.branch` | string | `git`, run in the background |
| `git.changes` | `{additions, deletions}` | `git`: committed changes against the default branch |
| `git.pr` | number | open pull request for the branch, from `gh pr view` |
| `usage.context_used` | 0..1 | `thread.usage.context.used_percentage` / 100 |
| `usage.context_remaining` | 0..1 | 100 minus the used percentage, / 100 |
| `usage.context_tokens` | integer | `thread.usage.context.used_tokens` |
| `usage.context_window` | integer | `thread.usage.context.context_window_size` |
| `usage.used_tokens` | integer | uncached input (including cache writes) plus output |
| `usage.input_tokens` | integer | `thread.usage.total.total_input_tokens` |
| `usage.output_tokens` | integer | `thread.usage.total.output_tokens` |
| `usage.cached_input_tokens` | integer | `thread.usage.total.cache_read_input_tokens` |
| `usage.five_hour.used` | 0..1 | the 5-hour window of the `codex` entry in `account.rate_limits` |
| `usage.five_hour.resets_at` | ISO-8601 UTC | the same window's reset time |
| `usage.weekly.*` | as above | weekly window |
| `session.id` | string | `thread.id` |
| `session.thread_title` | string | `thread.name` |
| `session.cwd` | path | `thread.workspace.cwd` |
| `session.project_root` | path | the Git work tree that holds `cwd` |
| `session.hostname` | string | this machine's host name |
| `session.started_at` | ISO-8601 UTC | when the footer first saw the thread |
| `session.approval_mode` | string, such as `on-request` | `thread.approval.policy`; left out when it is not a plain string |
| `session.permissions` | `read-only\|workspace-write\|danger-full-access\|external-sandbox` | from `thread.permissions`; left out for custom profiles that cannot be told apart |
| `session.run_state` | string, such as `ready` | `thread.agent.state` |
| `session.codex_version` | string | `app.cli_version` |

In the footer, `git.branch` and `git.changes` are filled only when the layout has a custom command, and
`git.pr` only when it has the Git PR/MR widget or a custom command. The Git branch and changes widgets
look up what they show themselves.

In the footer, custom commands may also get `terminal_width` (integer, columns). It is added only when
the layout needs the width and the width is known.

`render` exit codes: `0` printed a line · `2` bad payload (message on stderr, nothing on stdout).

Golden fixture: `test/fixtures/payload-v1.json`.
