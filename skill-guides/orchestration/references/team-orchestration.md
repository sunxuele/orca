# Project team orchestration

A project chat whose team is configured runs as a coordinator: it turns work into team plans, Orca
schedules the configured members, and the coordinator reviews each report before dependent work
continues. This reference is the complete protocol for that loop — the operation formats, waiting and
waking, parallel dependency rules, conversation reuse, and failure recovery. The coordinator prompt
names the command that serves this document.

## Read this reference

This file ships with the Orca CLI as a bundled `orchestration` skill reference, so it works offline in
any workspace:

```bash
orca skills get orchestration --reference references/team-orchestration.md
```

`orca skills get orchestration --references` lists every bundled orchestration reference. Use the
same executable that runs `orca orchestration team`; the CLI binary selected for this session is the
one that serves its own version-matched copy.

## Authority and scope

- A session's team is frozen when the chat is created. Only an explicit user-interface model remap
  on the executing host may change its model and effort (see
  [Session model remap](#session-model-remap-user-interface-only)); agents and the CLI cannot remap
  it. Only that session's coordinator agent may submit a `plan`; the same coordinator session owns
  every plan and conversation it can inspect.
- A dispatched worker cannot create plans or change plan state. Its write is `report`, and only the
  currently dispatched worker for that step may send it.
- Plans, steps, attempts, and conversations stay inside the project and execution host that created
  the session. Cross-project or cross-session reuse is rejected.
- Every call routes through a verified project chat session. `--from <handle>` overrides the caller
  identity for tooling; normal coordinators omit it and Orca resolves the terminal.

## CLI entry point

Write the operation to a UTF-8 JSON file and pass it with `--spec-file`. Never build JSON with shell
heredocs; a file keeps quoting and Unicode predictable.

```bash
orca orchestration team --spec-file <UTF-8 JSON file> --json
```

`--json` prints the runtime envelope `{"ok":true,"result":{...}}`. A rejected operation exits
non-zero and writes `error: <code>: <message>` to stderr. Operations are strict objects: unknown
fields are rejected.

The CLI is a thin wrapper over the `orchestration.team` RPC: it sends `{from, body}`, where `from`
is the resolved coordinator handle and `body` is the operation below. Orca's own rerun control uses
`orchestration.teamRerun` with `{session, body}`, which only accepts an authenticated user interface;
agents use the CLI `rerun` operation.

| Operation  | Purpose                                      | Result                               |
| ---------- | -------------------------------------------- | ------------------------------------ |
| `inspect`  | Read plans, conversations, and frozen roster | `{plans, conversations, team?}`      |
| `plan`     | Create a plan and schedule eligible steps    | `{planId}`                           |
| `report`   | Worker submits one attempt's outcome         | `{planId, status: "awaitingReview"}` |
| `review`   | Accept or rework a reported step             | `{planId}`                           |
| `rerun`    | Reset one step and its downstream steps      | `{planId}`                           |
| `cancel`   | Close a plan and stop its active workers     | `{planId}`                           |
| `finalize` | Close a fully accepted plan                  | `{planId}`                           |

`plan`, `report`, `review`, `rerun`, `cancel`, and `finalize` require a fresh UUID `requestId`.
`inspect` does not. `review`, `rerun`, `cancel`, and `finalize` also require `planId` and the current
`expectedRevision`. Read that revision from the latest `inspect`; never hardcode it.

## Model

- **Plan** — one objective, its roster snapshot, and 1–32 steps. Status is `active`, `completed`, or
  `cancelled`; every persisted change increments `revision`.
- **Step** — a unit of work with a stable `key`, one member, an objective, `acceptance` criteria, and
  `dependsOn` step keys. Status is `pending`, `running`, `awaitingReview`, `accepted`, or `failed`.
  Re-running creates a new task, increments `attempt`, and keeps earlier attempts in `history`.
- **Task and dispatch** — each attempt gets a `taskId`; the dispatch is the worker conversation that
  is actually running it. `inspect` returns both.
- **Conversation** — a completed dispatch with its Orca session. Reuse continues that worker session
  instead of starting a new one.

## `inspect`

Start every turn here. `inspect` reconciles lost workers, advances scheduling, and returns the state
after it settled, so the returned revisions are current.

```json
{ "operation": "inspect", "view": "summary" }
```

Without `planId`, the summary returns only unclosed (`active`) plans with `id`, `revision`, `status`,
and steps (`key`, `memberId`, `taskId`, `attempt`, `status`); closed plans are omitted. The frozen
`team` appears once at top level rather than on each plan. `conversations` lists only each step's
current attempt as `{ planId, stepKey, memberId, dispatchId, topic }`; `topic` is the step's short
topic, or a single-line excerpt (up to 64 characters) of its objective when none was provided.
Eligibility and ownership checks are unchanged, and earlier attempts remain available in full view.
The summary skips report bodies, errors, full objectives, reviews and earlier attempts. With
`planId`, the summary still returns that one plan with its `team` and all of its conversation
references.

For a step notification or review, use `{ "operation": "inspect", "planId": "<plan ID>" }`.
It returns the plan's latest `revision`, `team`, `objective`, and steps with `execution`/reuse
fields, `objective`, `acceptance`, `dependsOn`, `taskId`, `attempt`, `status`, `error`, and
timestamps. Only `awaitingReview` steps include their current `report`; it omits `history`,
processed reports, and `review` decisions and reasons so routine review stays small. Match the
current step and attempt before acting. To read a plan in full, including `history`, all step
reports, and `review` decisions with reasons, pass `"view": "full"` with or without `planId`.
Omitting both `planId` and `view` still returns all visible plans in full. The full result contains:

- `plans`: each plan's `id`, `sessionId`, `workspaceId`, `runId`, `objective`, `revision`, `status`,
  `summary`, `team`, and `steps`. A step carries `key`, `memberId`, `execution`, `reusePlanId`,
  `reuseStepKey`, `reuseDispatchId`, `objective`, `acceptance`, `dependsOn`, `taskId`, `attempt`,
  `status`, `report`, `error`, `history`, `review`, and optional `assignedAt`, `reportedAt`,
  `reviewedAt` timestamps (ISO).
- `conversations`: completed dispatches the coordinator may continue, each with `planId`, `stepKey`,
  `memberId`, `taskId`, `dispatchId`, `sessionId`, and `topic` (the step's short topic or objective
  excerpt, as in the summary). Orca lists only sources that pass the same eligibility check as a
  dispatch: the conversation is recoverable on this host, its terminal is not busy, and no newer
  dispatch supersedes it. This full shape includes earlier attempts; the no-`planId` summary uses
  the slimmer current-attempt form described above. A worker's inspect sees the plan state but not
  conversations it does not own.

When the caller is a team-bound coordinator without an active dispatch and supplies no `planId`, the
summary carries a top-level `team`: the frozen roster (member IDs, responsibilities, models, and
`maxParallelSteps`) captured when the conversation started. It comes from the persisted session
binding even while plans are open or after every plan is closed, so member IDs can be restored after
context compaction without reading current repository settings; legacy sessions without a binding
use the frozen team snapshot in their own plans. The full no-`planId` view also carries the
top-level `team` when no plans exist, but omits it once a plan exists; each full plan keeps its own
`team` snapshot. Workers, unbound conversations, and conversations started without a team never
receive a top-level `team`.

Use this output to choose the plan, step, task, dispatch, and revision for the next operation. A
revision conflict means another write landed: inspect again and rebuild the operation from the new
state.

## Session model remap (user interface only)

An existing team conversation can be re-matched to the models of the execution host that runs it
without starting a new chat. This is a trusted user-interface write; agents, the CLI, and paired
agent callers are rejected. The interface sends the `orchestration.teamSessionRemap` RPC to the
runtime that owns the session's execution host (for a paired computer, that computer's runtime),
using the session's current frozen binding and execution workspace. Read that binding first from
`orchestration.sessionWorkers` (`team`, `workspaceId`, `provider`, and `templateId`) and use it as
`expected`. A controller runtime refuses a session recorded on another host (remote or WSL); call
the RPC on the runtime that runs that session.

```json
{
  "session": "orca-session:<id>",
  "body": {
    "operation": "remap",
    "requestId": "<new UUID>",
    "confirmed": true,
    "expected": {
      "sessionId": "<same session>",
      "workspaceId": "<execution workspace ID>",
      "provider": "<coordinator agent>",
      "team": {
        "coordinator": {
          "agent": "claude",
          "responsibility": "<coordinator role>",
          "model": "<current model>",
          "effort": "high"
        },
        "workers": [
          {
            "id": "<roster UUID>",
            "agent": "codex",
            "responsibility": "<worker role>",
            "model": "<current model>",
            "effort": "medium"
          }
        ]
      },
      "templateId": "<template ID or null>"
    },
    "selections": {
      "coordinator": { "model": "<exact host model ID>", "effort": "high" },
      "worker:0": { "model": "<exact host model ID>", "clearedEffort": true }
    }
  }
}
```

- `confirmed` must be `true`: the first switch is always explicitly confirmed, never silent.
- `expected` is the session's current frozen binding. Its `sessionId`, `workspaceId`, `provider`,
  `templateId` (when supplied), and `team` must match the persisted binding and every active plan's
  team snapshot; a stale expectation fails without effects.
- `selections` has exactly one entry for each model-bearing member: `coordinator` when the
  coordinator has a model, and `worker:<index>` for each such worker in frozen roster order. Members
  without a model are left untouched and cannot be selected. Missing, extra, or unknown keys are
  rejected.
- `model` is the exact model ID listed for that member's agent in the workspace on the execution
  host; names are never matched or normalized in the host. The host verifies the catalog, installed
  and enabled agent, and workspace folder there.
- Put `effort` to set a reasoning effort. To remove an effort the member previously had, send
  `clearedEffort: true`; never send both, and never clear an effort that was not set. Omitting both
  is accepted only when the member had no effort and the target model's supported efforts are
  known. Unsupported efforts and models with unknown efforts are rejected; effort is never
  silently dropped.
- `requestId` is idempotent: retrying the same body replays the stored response even after the
  team changed. Reusing the ID with a different body is rejected. The method is a durable
  orchestration mutation, so RPC callers send the current contract version and may use the same
  request ID as the orchestration request ID.

The response is:

```json
{
  "sessionId": "<session>",
  "team": {
    "coordinator": {
      "agent": "claude",
      "responsibility": "<coordinator role>",
      "model": "<new model>",
      "effort": "high"
    },
    "workers": [
      {
        "id": "<roster UUID>",
        "agent": "codex",
        "responsibility": "<worker role>",
        "model": "<new model>"
      }
    ]
  },
  "plans": [{ "id": "<active plan>", "revision": 4 }],
  "coordinator": {
    "model": "<new model or null>",
    "effort": "high",
    "options": { "model": "<new model>", "effort": "high" }
  },
  "changed": true
}
```

In one transaction Orca updates the session binding's `team`, refreshes the `team` snapshot of each
active plan (incrementing `revision` and recording a `session-remap` event), stores the remap
replay response, and updates the coordinator session's persisted options so its next turn actually
starts with `coordinator.options`. Existing options other than `model` and `effort` are preserved.
Members' identities, responsibilities, agent types, concurrency, and the binding's template ID never
change.

Running work and steps awaiting review continue uninterrupted; Orca starts, stops, migrates, and
reruns nothing. Plans that are completed or cancelled, their step attempts, reports, reviews,
history, and global templates are unchanged. The response lists only active plans whose snapshot
was changed, and `changed` is `false` for an identical re-selection.

Later dispatches use the updated roster: new plans, pending steps in active plans, and manual
failed-step retries schedule with the new model and effort. Old conversations launched with a
previous model are not reused — implicit reuse falls back to a fresh launch, while explicit
`reuse` fails — and remapping never automatically reruns a failed step. To retry after remapping,
inspect first and use the normal manual `rerun` operation; see
[Failure recovery](#failure-recovery). Validation or catalog failures return an error with
`effectsApplied: false`; if the team transaction fails after coordinator options were written, Orca
restores the previous coordinator options.

## `plan`

```json
{
  "operation": "plan",
  "requestId": "<new UUID>",
  "objective": "<goal for this plan>",
  "steps": [
    {
      "key": "audit",
      "memberId": "<roster UUID>",
      "topic": "audit current flow",
      "execution": "fresh",
      "objective": "<self-contained work>",
      "dependsOn": [],
      "acceptance": ["<verifiable criterion>"]
    },
    {
      "key": "fix",
      "memberId": "<roster UUID>",
      "topic": "fix failing path",
      "objective": "<work that consumes the audit>",
      "dependsOn": ["audit"],
      "acceptance": ["<verifiable criterion>", "<check that must pass>"]
    }
  ]
}
```

Field rules:

- `step.key` matches `^[a-zA-Z0-9_-]{1,64}$` and must be unique in the plan.
- `memberId` is a UUID from the plan's `team.workers`; a step from an unknown member is rejected.
- `topic` is an optional short reuse clue, 1–64 characters after trimming; the coordinator should
  provide one. Without it, `inspect` uses a short objective excerpt. It never selects a conversation
  automatically.
- `dependsOn` names existing step keys (up to 32). The dependency graph must be acyclic; Orca stores
  the stable topological order.
- `acceptance` needs 1–16 non-empty criteria. They are delivered to the worker and are the standard
  for `review`.
- `objective`, `reason`, `summary`, and other free text are trimmed and limited to 12,000 characters.
- `execution` on a new plan is `fresh` by default. Omitting it, or sending the legacy `"auto"`, never
  reuses an earlier conversation. See [Conversation reuse](#conversation-reuse) for `reuse`.

Make a step objective self-contained: the target, the change, constraints, what may be edited, and
the evidence that proves completion. Workers also follow the project's own conventions and checks
(for example `AGENTS.md`); put project-specific requirements in `acceptance` when they must be
proven.

### Parallel planning

- Split work into parallel steps when the parts are genuinely independent: separate files, separate
  questions, or separate verification that can run at the same time, so the steps overlap.
- Assign each step according to the members' stated responsibilities first. Spread steps only among
  members whose responsibilities cover the work, within each member's `maxParallelSteps`.
- Use `dependsOn` only for real ordering, when a step needs an accepted result or a changed
  workspace. A dependency gates the start of its dependents until it is accepted.
- Do not split one coherent piece of work just to add steps. More steps add review and coordination
  cost without shortening the critical path.
- A member's `maxParallelSteps` (default 1) caps how many of its steps run at once across every
  open plan in the conversation. A step starts only when the plan is active, it is `pending`, all
  dependencies are `accepted`, and its member has a free slot. A cancelled plan's worker still
  occupies a slot until reconciliation proves the dispatch settled.
- One conversation never runs two attempts at once. Scheduling refills a freed slot after a report,
  a review, a rerun, or a failure.

Submitting a plan returns `{planId}`. That receipt proves only that the plan was created; Orca
schedules eligible steps after the write and a launch can fail. Do not report a step started until
`inspect` shows a running worker and that worker accepted its task input; for a structured worker,
`worker-show` reports the accepted input stage and the working activity. Later writes can start more
steps, so `inspect` before assuming a step is still pending.

## `report` (worker)

Orca delivers this format in the worker's task preamble, including its `taskId`:

```json
{
  "operation": "report",
  "requestId": "<new UUID>",
  "taskId": "<assigned task ID>",
  "outcome": "succeeded",
  "summary": "<result and verification>",
  "artifacts": [{ "path": "<file>", "description": "<deliverable>" }]
}
```

- `outcome` is `succeeded` or `failed`; `artifacts` may be empty and holds at most 32 entries.
- Only the active dispatched worker can report its step while the plan is active. A report settles
  the dispatch, marks the step `awaitingReview`, and notifies the coordinator.
- A `failed` report is recorded like any other outcome. It still needs a `review`; a failed result
  cannot be accepted, so the only valid decision is `rework`.
- The coordinator must not fabricate or resubmit a worker's report on its behalf.

## `review`

Review after checking the report's summary, artifacts, and acceptance evidence.

```json
{
  "operation": "review",
  "requestId": "<new UUID>",
  "planId": "<plan ID>",
  "expectedRevision": 3,
  "stepKey": "audit",
  "decision": "accept",
  "reason": "<verification of the acceptance criteria>"
}
```

- The step must be `awaitingReview`.
- `accept` requires a `succeeded` report and accepts the step; dependent steps become eligible
  immediately. Do not send `execution` or reuse fields with `accept`.
- `rework` requires a reason and resets the reviewed step plus every downstream dependent to
  `pending` with new task IDs and preserved history. The reason is carried into the next attempt.
- On rework, omit `execution` (or use `"auto"`) to prefer that step's previous available
  conversation; use `"fresh"` to force a new one, or an explicit reuse target. Affected workers must
  be settled first, or the operation fails with "Wait for affected workers to settle before
  rerunning".

## `rerun`

Rerun a step whose attempt failed or whose accepted result must be replaced:

```json
{
  "operation": "rerun",
  "requestId": "<new UUID>",
  "planId": "<plan ID>",
  "expectedRevision": 3,
  "stepKey": "audit",
  "execution": "fresh"
}
```

`rerun` invalidates the step and all downstream acceptance, keeps every prior attempt in `history`,
and sets the plan back to `active`. It is the only mutation that may reopen a closed plan. The same
conversation rules as rework apply:

- omitted `execution` or `"auto"` prefers the step's latest settled conversation, falling back to a
  fresh launch when it cannot be continued;
- `"fresh"` always starts a new conversation;
- `"reuse"` requires an eligible source (see below), with `reusePlanId`, `reuseStepKey`, and
  optionally `reuseDispatchId`.

## `cancel`

```json
{
  "operation": "cancel",
  "requestId": "<new UUID>",
  "planId": "<plan ID>",
  "expectedRevision": 3,
  "reason": "<why the plan is abandoned>"
}
```

Cancelling closes the plan and stores the reason as its summary. Orca stops active workers where it
can; a kept-open terminal may keep running, and its dispatch still counts against the member's
parallel limit until it settles. A cancelled plan cannot be reviewed or finalized, but `rerun` can
reopen it.

## `finalize`

```json
{
  "operation": "finalize",
  "requestId": "<new UUID>",
  "planId": "<plan ID>",
  "expectedRevision": 5,
  "summary": "<verified final result>"
}
```

Every step must be `accepted` before finalizing. `finalize` marks the plan `completed` and stores the
summary. Then report the verified result to the user. After finalizing, the only further mutation for
that plan is a `rerun`.

## Conversation reuse

Reuse continues an existing worker session, preserving its context and workspace changes. Orca
validates technical eligibility and the recorded relation only; whether that context helps is the
coordinator's call.

- **Check candidates first**: before planning, check `inspect` summary `conversations`; each row's
  `topic` is the step's short topic or a single-line excerpt (up to 64 characters) of its objective.
  Treat it only as a clue: never select by string matching. When a candidate directly continues the
  same task, feature, bug, or deliverable and its context helps, prefer explicit reuse; otherwise
  (unrelated, no usable source, or still uncertain after checking) use `fresh`. Cross-plan reuse
  needs a direct relation; if unconfirmed, use `fresh`. A shared project, module, responsibility, or
  tech stack, or an idle conversation, is not a reuse reason. The summary clue is normally enough;
  read full view or history only when needed.
- **New plan step, same plan**: set `"execution":"reuse"` and only `"reuseStepKey":"<dependency>"`.
  Omitted `reusePlanId` means this plan. The source must be a reachable dependency with the same
  member. Plan creation checks the graph relation; Orca pins the dependency's accepted attempt when
  the step is actually scheduled. Do not send `reuseDispatchId` here.
- **New plan step, earlier plan**: prefer `"execution":"reuse"` with `"reusePlanId":"<plan ID>"` and
  `"reuseStepKey":"<step>"`. The source plan must be `completed` and the source step `accepted` in
  the same coordinator session and workspace, and the new step must directly continue that work.
  Add `reuseDispatchId` to pin one attempt; omit it to use the latest completed attempt.
- **Rework or rerun**: omitted `execution` or `"auto"` prefers the same step's previous available
  conversation. `"reuse"` may explicitly continue that earlier attempt, a reachable dependency in
  the plan, or an accepted step of an earlier completed plan. A bare `reuseDispatchId` is resolved
  against this plan; when it belongs to another step, that step must be an accepted reachable
  dependency.
- **Eligibility**: the source step must use the same member, agent, model, and thinking effort; the
  coordinator session, workspace, and execution host must match; and the source dispatch must be
  settled (completed, or the step's own earlier attempt). A busy, lost, superseded, or otherwise
  unaddressable conversation cannot be reused and `inspect` omits it from `conversations`.
- **Fallback**: an implicit `auto` reuse that cannot continue falls back to a fresh launch. Explicit
  `reuse` fails instead of silently starting a new conversation.
- A new plan never guesses from task wording or repository matching. Omitted execution and legacy
  `"auto"` on a new plan always mean `fresh`; cross-plan reuse must be specified explicitly with
  `reusePlanId` and `reuseStepKey`.

## Waiting and waking

Orca drives the loop with events, not with a coordinator turn that stays open:

- A turn ends after it handles what is in front of it: dispatch and confirm input acceptance, fix an
  immediate start failure, review each `awaitingReview` report, answer each waiting worker question,
  then stop. Do not end a turn while one of those is still waiting on you.
- Orca wakes the coordinator when a step reports and awaits review, a worker asks a question, or a
  step fails. That wake is mailbox mail that starts the coordinator's turn when it is idle and queues
  behind a running one, so the coordinator never has to watch a worker.
- Start every wake with `inspect`: it reconciles lost workers, advances scheduling, and returns
  current revisions. Act on what it shows.
- Do not poll. A sleep-then-`inspect` loop, repeated `inspect` calls, or an open turn kept alive to
  watch a worker burns a coordinator turn and races the reports Orca already delivers.
- A dispatch that is still starting has not started: confirm its accepted input before reporting the
  step, and treat a launch failure as a start failure to recover from.

## Failure recovery

1. **Inspect first.** Every conflict, lost worker, or surprising status starts with `inspect`. It
   reconciles dispatches and returns current revisions.
2. **Revision conflict** (`Plan revision changed. Inspect before retrying`): discard the stale
   revision, inspect, and rebuild the operation from the new state with a new `requestId`. If the
   previous operation's outcome was unknown and the body is exactly unchanged, retrying with the
   same `requestId` is safe: Orca replays the recorded response. A different body with a used
   `requestId` is rejected.
3. **Worker disappeared**: `inspect` marks a `running` step `failed` when its task has no active
   dispatch and no structured report. Its `error` names the failed task; `rerun` that step.
4. **Worker reported `failed`**: review with `"decision":"rework"`, not `accept`, and give a reason
   that tells the next attempt what to fix.
5. **Rerun blocked by a live worker**: wait for the affected workers to settle, then inspect again.
6. **Transient model error**: Orca retries once in the same dispatch, then starts one fresh attempt
   for the step automatically. If that also fails, the normal report or escalation arrives; inspect
   and continue with `rerun` or `cancel`.
7. **Start failure**: the step is marked `failed` with the start error; fix the cause (member,
   agent/model availability, workspace) and `rerun` it. When a reuse dispatch failed and no worker is
   active for that step, recover the same step with `rerun` and `"execution":"fresh"`. Do not turn
   every reuse into `fresh`: an explicit `reuse` target keeps its meaning and still fails instead of
   silently starting a new conversation.
8. **Abandon the plan**: `cancel` with a reason. Do not leave a plan active with no path to
   acceptance.
9. **Idempotency**: use a new UUID for every operation. Reuse a `requestId` only for an exact retry
   of the same operation, never for a changed body or a different step.

## Coordinator loop

1. `inspect` to read plans, revisions, and conversations; while no plans exist, a bound coordinator
   recovers its frozen `team` roster here.
2. `plan` with parallel independent steps, real dependencies, self-contained objectives, and
   verifiable acceptance. Then `inspect` and confirm each worker accepted its task before reporting
   it started.
3. Handle what is in front of you, then end the turn: a start failure, each `awaitingReview` report,
   and every worker question still waiting. Orca wakes you when a step awaits review, a worker asks,
   or a step fails; do not poll for it.
4. On each wake, `inspect` first: it reconciles lost workers and returns current revisions.
5. `review` each `awaitingReview` step: accept proven work, rework the rest with a concrete reason.
6. `rerun` failed or superseded steps; `cancel` work that should be abandoned.
7. `finalize` after every step is accepted and report the verified result to the user.
