# Private Coach MCP plugin architecture

Status: Current

## Decision

Coach uses a private web Plugin whose runtime behaviour is bootstrapped from the connected MCP server. A separately activated Skill is not required for private operation.

```text
ChatGPT web
   ↓
Coach Preview custom Plugin
   ↓
Preview MCP initialize handshake
   ↓
short server-level instructions
   ↓
coach_get_context
   ↓
workflow/context tools + bounded state tools
   ↓
Coach domain service
   ↓
Preview environment data
```

## Division of responsibility

### MCP server owns

- canonical athlete/training truth;
- authority and environment boundaries;
- versioned behavioural bootstrap;
- deterministic workflow/context gathering;
- tool semantics;
- trust-sensitive enforcement through the domain/service layer.

### ChatGPT owns

- coaching judgement;
- prioritisation;
- semantic interpretation;
- conversational style;
- concise synthesis.

### Domain/service layer enforces

- authentication and authorization;
- cross-athlete isolation;
- validation;
- optimistic versions/conflicts;
- idempotency;
- locked-plan baseline integrity;
- relational/database invariants.

## Server instructions

Initialization instructions should remain short and cross-tool only. They tell the host to:

- bootstrap Coach before substantive work;
- treat MCP state as canonical;
- establish an explicit athlete before athlete-scoped work;
- load the current behavioural contract before writes;
- never treat tool failure as success;
- stay in the environment identified by the current connection.

They are not a full personality prompt.

## Bootstrap tool

`coach_get_context` is read-only and returns the versioned behavioural contract plus explicit runtime identity.

It does not select an athlete and does not return athlete data.

The current revision is `coach-everyday-v2` on MCP 0.5.0. If the host omits the context tool, the same contract is available in the top-level `coach` field of athlete list and athlete context responses. Keep that field separate from identity selection. The older tool menu may not expose new operations. Treat missing discovery separately from a failed write and never report an unverified save.

## Workflow/context tools

Coach already has useful deterministic context aggregation:

- `coach_get_athlete_context`;
- `coach_get_planning_context`;
- `coach_get_plan`;
- `coach_get_today`;
- `coach_get_everyday` for goals, topic entries, versions, invitations and comparisons;
- `coach_get_exercise_history`;
- `coach_get_progress`.

These reduce the need for the model to reconstruct important workflows manually from many atomic reads.

## Bounded writes

`coach_record_decision_trace` remains the specialised non-destructive observability write.

`coach_write` remains the validated bounded write union. Trust-sensitive rules are enforced server-side rather than relying on instructions alone.

## Environment strategy

Preview and Production are separate integration identities.

```text
Coach Preview
  → Preview MCP
  → Preview behavioural revision
  → Preview data

Coach
  → Production MCP
  → pinned production behavioural revision
  → production data
```

Do not repoint one Plugin between environments. Preview may move ahead; Production changes only through explicit release/promotion.

## Personal trails

The [stamp book](../product/personal-trails.md) extends the existing saveEveryday entry union and daily reads. The authoring contract and examples of field syntax travel in the runtime guide. A stamp save can return both the ordinary structured receipt and an MCP image block. Hosts that have discovered coach_get_stamp can request one picture. Older lists can read the earned date with coach_get_today. Art is rendered on the same server from the same geometry as the app. Never send raw athlete content to an external rendering service.

## Skill role

`skills/coach/SKILL.md` remains a distribution/reference representation of the behavioural specification. It is not required for private runtime correctness. A later submitted Plugin may bundle a Skill while using the same MCP server.

## Verification

Conversational-runtime changes should verify:

1. MCP initialization still advertises the short instructions;
2. `coach_get_context` returns the expected environment and revision;
3. bootstrap contains no athlete identity/data;
4. existing read/write tools remain available;
5. behavioural acceptance scenarios still hold;
6. athlete isolation and live-data preservation remain unchanged;
7. remote Preview evidence is used only when host integration itself must be tested.

## Connected training

The [TrainerDay integration](trainerday-preview.md) adds a branch-gated trainerDay operation to coach_write, with an external-write annotation. Chat and the web profile share the same delivery reservations and checks. An opted-in lockPlan or tracked adaptPlan returns weekly results. Inspect weekStatus before retrying. Prevent silent calendar deletions and external edit replacements. Never submit credentials to the tool. Use syncRides for a fresh debrief, rideReview for saved summaries and resolveRide for rider-approved corrections. These share the domain service used by Profile. Keep activities, routes, credentials and provider payloads out of tool responses. No new ChatGPT plugin is required.
