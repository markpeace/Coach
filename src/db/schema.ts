import { primaryKey, boolean, date, index, integer, jsonb, numeric, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const planStatus = pgEnum("plan_status", ["draft", "locked", "completed", "superseded"]);
export const workoutStatus = pgEnum("workout_status", ["not_started", "in_progress", "completed", "partial", "skipped", "missed"]);

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const athletes = pgTable("athletes", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  displayName: text("display_name").notNull(),
  timezone: text("timezone").notNull().default("Europe/London"),
  active: boolean("active").notNull().default(true),
  ...audit,
});

export const athleteContext = pgTable("athlete_context", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  active: boolean("active").notNull().default(true),
  ...audit,
});

export const metricDefinitions = pgTable("metric_definitions", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  displayName: text("display_name").notNull(),
  unit: text("unit").notNull(),
  active: boolean("active").notNull().default(true),
  ...audit,
}, (t) => [uniqueIndex("metric_def_athlete_key").on(t.athleteId, t.key)]);

export const metricReadings = pgTable("metric_readings", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  definitionId: uuid("definition_id").notNull().references(() => metricDefinitions.id, { onDelete: "cascade" }),
  measuredAt: timestamp("measured_at", { withTimezone: true }).notNull(),
  value: numeric("value").notNull(),
  source: text("source").notNull(),
  context: text("context"),
  confidence: text("confidence"),
  ...audit,
});

export const weeklyContext = pgTable("weekly_context", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  weekStart: date("week_start").notNull(),
  kind: text("kind").notNull(),
  effectiveFrom: date("effective_from").notNull(),
  effectiveTo: date("effective_to").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  active: boolean("active").notNull().default(true),
  ...audit,
});

export const plans = pgTable("plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  weekStart: date("week_start").notNull(),
  status: planStatus("status").notNull().default("draft"),
  version: integer("version").notNull().default(1),
  baselineVersion: integer("baseline_version"),
  rationale: text("rationale"),
  ...audit,
}, (t) => [uniqueIndex("plan_athlete_week").on(t.athleteId, t.weekStart)]);

export const planVersions = pgTable("plan_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  planId: uuid("plan_id").notNull().references(() => plans.id, { onDelete: "cascade" }),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  reason: text("reason").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  ...audit,
}, (t) => [uniqueIndex("plan_version_unique").on(t.planId, t.version)]);

export const exercises = pgTable("exercises", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").references(() => athletes.id, { onDelete: "cascade" }),
  canonicalName: text("canonical_name").notNull(),
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  category: text("category").notNull(),
  equipment: text("equipment"),
  ...audit,
});

export const workouts = pgTable("workouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  planId: uuid("plan_id").notNull().references(() => plans.id, { onDelete: "cascade" }),
  sessionKey: text("session_key").notNull(),
  modality: text("modality").notNull(),
  status: workoutStatus("status").notNull().default("not_started"),
  version: integer("version").notNull().default(1),
  originalPrescription: jsonb("original_prescription").$type<Record<string, unknown>>().notNull(),
  effectivePrescription: jsonb("effective_prescription").$type<Record<string, unknown>>().notNull(),
  actual: jsonb("actual").$type<Record<string, unknown>>(),
  feedback: jsonb("feedback").$type<Record<string, unknown>>(),
  evidence: jsonb("evidence").$type<Record<string, unknown>[]>(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  ...audit,
}, (t) => [uniqueIndex("workout_plan_session").on(t.planId, t.sessionKey)]);

export const setActuals = pgTable("set_actuals", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  workoutId: uuid("workout_id").notNull().references(() => workouts.id, { onDelete: "cascade" }),
  exerciseId: uuid("exercise_id").references(() => exercises.id),
  exerciseName: text("exercise_name").notNull(),
  setIndex: integer("set_index").notNull(),
  reps: numeric("reps"),
  load: numeric("load"),
  unit: text("unit"),
  completed: boolean("completed").notNull().default(true),
  ...audit,
}, (t) => [uniqueIndex("set_actual_unique").on(t.workoutId, t.exerciseName, t.setIndex)]);

export const reviews = pgTable("reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  summary: text("summary").notNull(),
  goalAssessments: jsonb("goal_assessments").$type<Record<string, unknown>[]>().notNull().default([]),
  recommendedDirection: text("recommended_direction").notNull(),
  evidenceRefs: jsonb("evidence_refs").$type<string[]>().notNull().default([]),
  ...audit,
});

export const observations = pgTable("observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  evidenceRefs: jsonb("evidence_refs").$type<string[]>().notNull().default([]),
  active: boolean("active").notNull().default(true),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
  ...audit,
});

export const decisionTraces = pgTable("decision_traces", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id, { onDelete: "cascade" }),
  interactionId: uuid("interaction_id").notNull().defaultRandom(),
  decisionType: text("decision_type").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  userIntentSummary: text("user_intent_summary"),
  decisionSummary: text("decision_summary").notNull(),
  rationaleSummary: text("rationale_summary").notNull(),
  evidenceRefs: jsonb("evidence_refs").$type<Record<string, unknown>[]>().notNull().default([]),
  assumptions: jsonb("assumptions").$type<string[]>().notNull().default([]),
  uncertainty: jsonb("uncertainty").$type<string[]>().notNull().default([]),
  outputRefs: jsonb("output_refs").$type<Record<string, unknown>[]>().notNull().default([]),
  runtimeMetadata: jsonb("runtime_metadata").$type<Record<string, unknown>>().notNull().default({}),
  traceSchemaVersion: integer("trace_schema_version").notNull().default(1),
  ...audit,
}, (t) => [index("decision_traces_athlete_time").on(t.athleteId, t.occurredAt)]);

export const mcpOauthCodes = pgTable("mcp_oauth_codes", {
  jti: text("jti").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const idempotency = pgTable("idempotency", {
  key: text("key").primaryKey(),
  operation: text("operation").notNull(),
  athleteId: uuid("athlete_id").references(() => athletes.id, { onDelete: "cascade" }),
  requestHash: text("request_hash").notNull(),
  response: jsonb("response").$type<Record<string, unknown> | Record<string, unknown>[] | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const everydayRecords = pgTable("everyday_records", {
  athleteId:uuid("athlete_id").notNull().references(()=>athletes.id,{onDelete:"cascade"}),
  itemKey:text("item_key").notNull(),
  version:integer("version").notNull(),
  onDate:date("on_date"),
  payload:jsonb("payload").$type<import("@/domain/everyday").Entry>().notNull(),
  createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow()
},t=>[primaryKey({columns:[t.athleteId,t.itemKey,t.version]}),index("everyday_period").on(t.athleteId,t.onDate)]);

export const tdAuth = pgTable("trainerday_auth", {
  upgradeRevision: uuid("upgrade_revision"),
  athleteId: uuid("athlete_id").primaryKey().references(() => athletes.id, {onDelete: "cascade"}),
  challenge: text("challenge").notNull().unique(),
  phase: text("phase").notNull(),
  browserHash: text("browser_hash"),
  pending: text("pending"),
  expiresAt: timestamp("expires_at",{withTimezone:true}).notNull(),
});
export const tdLinks = pgTable("trainerday_links", {
  athleteId: uuid("athlete_id").primaryKey().references(() => athletes.id, {onDelete: "cascade"}),
  account: text("account").notNull().unique(),
  revision: uuid("revision").notNull().defaultRandom(),
  grantBox: text("grant_box").notNull(),
  connectedAt: timestamp("connected_at",{withTimezone:true}).notNull().defaultNow(),
});
export const tdWeeks = pgTable("trainerday_weeks", {
  athleteId: uuid("athlete_id").notNull().references(() => tdLinks.athleteId, {onDelete:"cascade"}),
  scope: text("scope").notNull(),
  revision: uuid("revision").notNull(),
  enabled: boolean("enabled").notNull(),
  planVersion: integer("plan_version").notNull().default(0),
  generation: uuid("generation").notNull().defaultRandom(),
  pending: boolean("pending").notNull().default(false),
  report: jsonb("report").$type<import("../domain/calendar-week").WeekReport>(),
  changedAt: timestamp("changed_at",{withTimezone:true}).notNull().defaultNow(),
}, t=>[primaryKey({columns:[t.athleteId,t.scope]})]);

export const tdDeliveries = pgTable("trainerday_deliveries", {
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id,{onDelete:"cascade"}),
  account: text("account").notNull(),
  sessionRef: text("session_ref").notNull(),
  receiptId: uuid("receipt_id").notNull().defaultRandom(),
  requestKey: text("request_key").notNull().unique(),
  fingerprint: text("fingerprint").notNull(),
  snapshot: jsonb("snapshot").$type<import("../domain/cycling").AcceptedRide>().notNull(),
  status: text("status").notNull(),
  eventId: text("event_id"),
  workoutId: text("workout_id"),
  issues: jsonb("issues").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
  checkedAt: timestamp("checked_at",{withTimezone:true}),
  calendarHash: text("calendar_hash"),
  pendingChange: jsonb("pending_change").$type<import("../domain/calendar-week").PendingChange>(),
  retired: boolean("retired").notNull().default(false),
},t=>[primaryKey({columns:[t.athleteId,t.account,t.sessionRef]}), uniqueIndex("trainerday_event_unique").on(t.account,t.eventId)]);

export const tdSync = pgTable("trainerday_sync", {
  detailSince: timestamp("detail_since",{withTimezone:true}),
  detailRevision: integer("detail_revision").notNull().default(0),
  detailZones: jsonb("detail_zones").$type<import("@/cycling/model").Zones>().notNull().default({}),
  athleteId: uuid("athlete_id").primaryKey().references(() => tdLinks.athleteId, {onDelete:"cascade"}),
  revision: uuid("revision").notNull(),
  active: boolean("active").notNull().default(true),
  since: timestamp("since",{withTimezone:true}).notNull().defaultNow(),
  checkedAt: timestamp("checked_at",{withTimezone:true}),
  attemptedAt: timestamp("attempted_at",{withTimezone:true}),
  lease: uuid("lease"),
  issue: text("issue"),
});
export type RideResult = {
  durationMinutes:number; averagePower:number|null; averageCadence:number|null;
  averageHeartRate:number|null; maximumHeartRate:number|null; distanceKm:number|null; reportedRpe:number|null;
};
export const tdRides = pgTable("trainerday_rides", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => athletes.id,{onDelete:"cascade"}),
  account: text("account").notNull(),
  sourceKey: text("source_key").notNull(),
  startedAt: timestamp("started_at",{withTimezone:true}).notNull(),
  day: date("day").notNull(),
  result: jsonb("result").$type<RideResult>().notNull(),
  decision: text("decision").notNull().default("review"),
  workoutId: uuid("workout_id").unique().references(() => workouts.id,{onDelete:"set null"}),
  managedVersion: integer("managed_version"),
  version: integer("version").notNull().default(1),
},t=>[uniqueIndex("trainerday_ride_unique").on(t.athleteId,t.account,t.sourceKey),index("trainerday_ride_day").on(t.athleteId,t.day)]);

export const stravaPairings = pgTable("strava_pairings", {
  athleteId: uuid("athlete_id").primaryKey().references(() => athletes.id, {onDelete:"cascade"}),
  challenge: text("challenge").notNull().unique(),
  browserHash: text("browser_hash").notNull(),
  phase: text("phase").notNull(),
  box: text("box").notNull(),
  expiresAt: timestamp("expires_at",{withTimezone:true}).notNull(),
});
export const stravaLinks = pgTable("strava_links", {
  athleteId: uuid("athlete_id").primaryKey().references(() => athletes.id, {onDelete:"cascade"}),
  account: text("account").notNull().unique(),
  revision: uuid("revision").notNull().defaultRandom(),
  grantBox: text("grant_box").notNull(),
  active: boolean("active").notNull().default(true),
  lease: uuid("lease"),
  attemptedAt: timestamp("attempted_at",{withTimezone:true}),
  checkedAt: timestamp("checked_at",{withTimezone:true}),
  retryAt: timestamp("retry_at",{withTimezone:true}),
  issue: text("issue"),
  cacheBox: text("cache_box"),
  includePrivate: boolean("include_private").notNull().default(false),
  historyEnabled: boolean("history_enabled").notNull().default(false),
  scanId: uuid("scan_id"),
  scanBefore: timestamp("scan_before",{withTimezone:true}),
  scanPage: integer("scan_page").notNull().default(1),
  fullCheckedAt: timestamp("full_checked_at",{withTimezone:true}),
  connectedAt: timestamp("connected_at",{withTimezone:true}).notNull().defaultNow(),
});

export const stravaHistory = pgTable("strava_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  athleteId: uuid("athlete_id").notNull().references(() => stravaLinks.athleteId, {onDelete:"cascade"}),
  sourceKey: text("source_key").notNull(),
  sportKey: text("sport_key").notNull(),
  kindKey: text("kind_key").notNull(),
  startedAt: timestamp("started_at",{withTimezone:true}).notNull(),
  day: date("day").notNull(),
  box: text("box").notNull(),
  seenIn: uuid("seen_in").notNull(),
},t=>[uniqueIndex("strava_history_athlete_id_source_key_key").on(t.athleteId,t.sourceKey),
  index("strava_history_date").on(t.athleteId,t.day,t.startedAt,t.id)]);

export const cyclingStreams=pgTable('cycling_streams',{
  rideId:uuid('ride_id').primaryKey(),
  athleteId:uuid('athlete_id').notNull(),
  version:integer('version').notNull().default(1),
  startAt:timestamp('start_at',{withTimezone:true}).notNull(),
  capturedAt:timestamp('captured_at',{withTimezone:true}).notNull().defaultNow(),
  info:jsonb('info').$type<import('@/cycling/model').TraceInfo>(),
  packed:text('packed'),
  notes:jsonb('notes').$type<import('@/cycling/model').Annotation[]>().notNull().default([]),
  issue:text('issue'),
});
