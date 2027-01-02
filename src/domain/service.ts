import "server-only";
import { strava, evidence as stravaEvidence } from "@/integrations/strava-sync";
import { tdSync, tdLinks, tdWeeks } from "@/db/schema";
import { enabled, production } from "@/integrations/trainerday-oauth";
import { resultsFor } from "@/integrations/trainerday-ledger";
import { acceptedWeek, sendAfterAcceptance } from "@/integrations/trainerday-weeks";
import { trainerDay } from "@/integrations/trainerday-service";
import {journal} from "./journal";
import {brief,everyday,writeEveryday} from "./everyday-service";
import { isDeepStrictEqual } from "node:util";
import { offset } from "./everyday";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { athleteContext, athletes, decisionTraces, exercises, idempotency, metricDefinitions, metricReadings, observations, plans, planVersions, reviews, setActuals, weeklyContext, workouts } from "@/db/schema";
import { operationSchema, planPayloadSchema, type CoachOperation, validateContext } from "./contracts";
import { assertWorkoutMutable, DomainError, matchesExerciseName } from "./invariants";
import { buildMetricSeries, buildPlanReality, buildStrengthAnchors, summarisePlanReality } from "./progress";

type Json = Record<string, unknown>;
type Result = Json | Json[];

function hash(value: unknown) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

async function ensureAthlete(athleteId: string) {
  const [athlete] = await db().select().from(athletes).where(eq(athletes.id, athleteId)).limit(1);
  if (!athlete) throw new DomainError("NOT_FOUND", "Athlete not found");
  return athlete;
}

async function idempotent(op: CoachOperation & { idempotencyKey: string }, work: () => Promise<Result>): Promise<Result> {
  const requestHash = hash(op);
  const athleteId = "athleteId" in op ? op.athleteId : null;
  const [reservation] = await db().insert(idempotency).values({ key: op.idempotencyKey, operation: op.operation, athleteId, requestHash, response: null }).onConflictDoNothing().returning();
  if (!reservation) {
    const [existing] = await db().select().from(idempotency).where(eq(idempotency.key, op.idempotencyKey)).limit(1);
    if (!existing) throw new DomainError("CONFLICT", "Idempotent request is being resolved; retry with the same key");
    if (existing.operation !== op.operation || existing.requestHash !== requestHash || existing.athleteId !== ("athleteId" in op ? op.athleteId : null)) {
      throw new DomainError("CONFLICT", "Idempotency key was already used for a different request");
    }
    if (existing.response === null) throw new DomainError("CONFLICT", "Identical request is already in progress; retry with the same key");
    return existing.response;
  }
  try {
    const response = await work();
    await db().update(idempotency).set({ response }).where(eq(idempotency.key, op.idempotencyKey));
    return response;
  } catch (error) {
    await db().delete(idempotency).where(and(eq(idempotency.key, op.idempotencyKey), eq(idempotency.requestHash, requestHash)));
    throw error;
  }
}

async function contextFor(athleteId: string) {
  const athlete = await ensureAthlete(athleteId);
  const [entries, definitions, readings] = await Promise.all([
    db().select().from(athleteContext).where(and(eq(athleteContext.athleteId, athleteId), eq(athleteContext.active, true))).orderBy(asc(athleteContext.createdAt)),
    db().select().from(metricDefinitions).where(and(eq(metricDefinitions.athleteId, athleteId), eq(metricDefinitions.active, true))).orderBy(asc(metricDefinitions.displayName)),
    db().select().from(metricReadings).where(eq(metricReadings.athleteId, athleteId)).orderBy(desc(metricReadings.measuredAt)).limit(100),
  ]);
  return { athlete, entries, metrics: definitions.map(definition => ({ ...definition, readings: readings.filter(r => r.definitionId === definition.id) })) };
}

async function getPlanState(athleteId: string, planId?: string, weekStart?: string) {
  const filters = [eq(plans.athleteId, athleteId)];
  if (planId) filters.push(eq(plans.id, planId));
  if (weekStart) filters.push(eq(plans.weekStart, weekStart));
  const [plan] = await db().select().from(plans).where(and(...filters)).limit(1);
  if (!plan) throw new DomainError("NOT_FOUND", "Plan not found for this athlete");
  const versions = await db().select().from(planVersions).where(and(eq(planVersions.athleteId, athleteId), eq(planVersions.planId, plan.id))).orderBy(asc(planVersions.version));
  const current = versions.find(v => v.version === plan.version);
  const baseline = plan.baselineVersion ? versions.find(v => v.version === plan.baselineVersion) : undefined;
  if (!current) throw new DomainError("DATABASE", "Plan current version is missing");
  return { plan, versions, current, baseline };
}

function sessionFrom(payload: unknown, key: string) {
  const parsed = planPayloadSchema.parse(payload);
  const session = parsed.sessions.find(s => s.key === key);
  if (!session) throw new DomainError("NOT_FOUND", "Session not found in plan");
  return session;
}

export async function executeOperation(input: unknown, calendarAllowed=true): Promise<Result> {
  const op = operationSchema.parse(input);
  switch (op.operation) {
    case "strava": {
      if(!calendarAllowed)throw new DomainError("AUTH","Use your Coach profile or chat to check Strava");
      return strava(op);
    }
    case "trainerDay": {
      if(!calendarAllowed)throw new DomainError("AUTH","Use the Coach profile or chat to manage TrainerDay");
      if(["setRideDetail","rideContext","forgetDetail","setAutoWeeks","syncWeek","stopWeek","resolveCalendar"].includes(op.action))return idempotent(op,()=>trainerDay(op));
      return trainerDay(op);
    }
    case "getEveryday": return everyday(op.athleteId,op.date);
    case "saveEveryday": return writeEveryday(op);
    case "listAthletes": return db().select().from(athletes).where(eq(athletes.active, true)).orderBy(asc(athletes.displayName));
    case "createAthlete": return idempotent(op, async () => {
      const [created] = await db().insert(athletes).values({ name: op.name, displayName: op.displayName, timezone: op.timezone }).returning();
      return created;
    });
    case "updateAthlete": return idempotent(op, async () => {
      await ensureAthlete(op.athleteId);
      const [updated] = await db().update(athletes).set({ displayName: op.displayName, timezone: op.timezone, active: op.active, updatedAt: new Date() }).where(eq(athletes.id, op.athleteId)).returning();
      return updated;
    });
    case "getAthleteContext": {
      const foundation=await contextFor(op.athleteId);
      return {...foundation,everyday:brief(await everyday(op.athleteId,undefined,foundation.athlete.timezone))};
    }
    case "upsertPersona": return idempotent(op, async () => {
      await ensureAthlete(op.athleteId);
      return db().transaction(async tx => {
        await tx.update(athleteContext).set({ active: false, updatedAt: new Date() }).where(and(eq(athleteContext.athleteId, op.athleteId), eq(athleteContext.kind, "persona"), eq(athleteContext.active, true)));
        const [created] = await tx.insert(athleteContext).values({ athleteId: op.athleteId, kind: "persona", data: op.persona }).returning();
        return created;
      });
    });
    case "addContext": return idempotent(op, async () => {
      await ensureAthlete(op.athleteId);
      const data = validateContext(op.kind, op.data);
      const [created] = await db().insert(athleteContext).values({ athleteId: op.athleteId, kind: op.kind, data }).returning();
      return created;
    });
    case "retireContext": return idempotent(op, async () => {
      const [updated] = await db().update(athleteContext).set({ active: false, updatedAt: new Date() }).where(and(eq(athleteContext.id, op.contextId), eq(athleteContext.athleteId, op.athleteId))).returning();
      if (!updated) throw new DomainError("NOT_FOUND", "Context entry not found for this athlete");
      return updated;
    });
    case "defineMetric": return idempotent(op, async () => {
      await ensureAthlete(op.athleteId);
      const [created] = await db().insert(metricDefinitions).values({ athleteId: op.athleteId, ...op.definition }).returning();
      return created;
    });
    case "recordMetric": return idempotent(op, async () => {
      const [definition] = await db().select().from(metricDefinitions).where(and(eq(metricDefinitions.id, op.reading.definitionId), eq(metricDefinitions.athleteId, op.athleteId), eq(metricDefinitions.active, true))).limit(1);
      if (!definition) throw new DomainError("NOT_FOUND", "Metric definition not found for this athlete");
      const [created] = await db().insert(metricReadings).values({ athleteId: op.athleteId, definitionId: definition.id, measuredAt: new Date(op.reading.measuredAt), value: String(op.reading.value), source: `${op.reading.source.kind}:${op.reading.source.label}`, context: op.reading.context, confidence: op.reading.source.confidence }).returning();
      return created;
    });
    case "setWeeklyContext": return idempotent(op, async () => {
      await ensureAthlete(op.athleteId);
      if (op.entry.data.locationId) {
        const [location] = await db().select().from(athleteContext).where(and(eq(athleteContext.id, op.entry.data.locationId), eq(athleteContext.athleteId, op.athleteId), eq(athleteContext.kind, "location"), eq(athleteContext.active, true))).limit(1);
        if (!location) throw new DomainError("NOT_FOUND", "Location not found for this athlete");
      }
      const [created] = await db().insert(weeklyContext).values({ athleteId: op.athleteId, weekStart: op.entry.weekStart, kind: op.entry.kind, effectiveFrom: op.entry.effectiveFrom, effectiveTo: op.entry.effectiveTo, data: op.entry.data }).returning();
      return created;
    });
    case "getPlanningContext": {
      const foundation = await contextFor(op.athleteId);
      const [week, recentWorkouts, recentMetrics, latestReview, activeObservations] = await Promise.all([
        db().select().from(weeklyContext).where(and(eq(weeklyContext.athleteId, op.athleteId), eq(weeklyContext.weekStart, op.weekStart), eq(weeklyContext.active, true))).orderBy(asc(weeklyContext.effectiveFrom)),
        db().select().from(workouts).where(eq(workouts.athleteId, op.athleteId)).orderBy(desc(workouts.updatedAt)).limit(12),
        db().select().from(metricReadings).where(eq(metricReadings.athleteId, op.athleteId)).orderBy(desc(metricReadings.measuredAt)).limit(20),
        db().select().from(reviews).where(and(eq(reviews.athleteId, op.athleteId),lte(reviews.periodEnd,offset(op.weekStart,-1)))).orderBy(desc(reviews.periodEnd),desc(reviews.createdAt)).limit(1),
        db().select().from(observations).where(and(eq(observations.athleteId, op.athleteId), eq(observations.active, true))).orderBy(desc(observations.updatedAt)).limit(10),
      ]);
      const period=await everyday(op.athleteId,op.weekStart,foundation.athlete.timezone);
      const ids=recentWorkouts.filter(w=>w.status==="completed"&&w.modality==="strength").map(w=>w.id);
      const sets=ids.length?await db().select().from(setActuals).where(and(eq(setActuals.athleteId,op.athleteId),inArray(setActuals.workoutId,ids))):[];
      const strength=buildStrengthAnchors(recentWorkouts,sets).map(({exerciseName,latestSets,latestCompletedAt})=>({exerciseName,latestSets,latestCompletedAt}));
      const stravaFeed=calendarAllowed ? await stravaEvidence(op.athleteId,offset(op.weekStart,-14),offset(op.weekStart,-1)) : undefined;
      return { schemaVersion: "1.1", rideResults:calendarAllowed?(await resultsFor(op.athleteId,offset(op.weekStart,-28),offset(op.weekStart,-1))).slice(0,8):undefined, stravaFeed, everyday:brief(period),strength, athleteId: op.athleteId, weekStart: op.weekStart, foundation, weeklyContext: week, recentActuals: recentWorkouts.map(w => ({ id: w.id, modality: w.modality, status: w.status, actual: w.actual, feedback: w.feedback, completedAt: w.completedAt })), recentMetrics, previousReview: latestReview[0] ?? null, activeObservations, missing: { review: !latestReview[0], actuals: recentWorkouts.length === 0, metrics: recentMetrics.length === 0 } };
    }
    case "createDraftPlan": return idempotent(op, async () => {
      await ensureAthlete(op.athleteId);
      const existing = await db().select().from(plans).where(and(eq(plans.athleteId, op.athleteId), eq(plans.weekStart, op.weekStart))).limit(1);
      if (existing[0]) throw new DomainError("CONFLICT", "A plan already exists for this athlete and week");
      return db().transaction(async tx => {
        const [plan] = await tx.insert(plans).values({ athleteId: op.athleteId, weekStart: op.weekStart, rationale: op.plan.rationale }).returning();
        await tx.insert(planVersions).values({ planId: plan.id, athleteId: op.athleteId, version: 1, reason: "draft_created", payload: op.plan });
        return { ...plan, current: op.plan };
      });
    });
    case "reviseDraftPlan": return idempotent(op, async () => {
      const state = await getPlanState(op.athleteId, op.planId);
      if (state.plan.status !== "draft" || state.plan.version !== op.expectedVersion) throw new DomainError("CONFLICT", "Plan is locked or the version is stale");
      const next = state.plan.version + 1;
      return db().transaction(async tx => {
        const [updated] = await tx.update(plans).set({ version: next, rationale: op.plan.rationale, updatedAt: new Date() }).where(and(eq(plans.id, op.planId), eq(plans.athleteId, op.athleteId), eq(plans.status, "draft"), eq(plans.version, op.expectedVersion))).returning();
        if (!updated) throw new DomainError("CONFLICT", "Plan changed while revising");
        await tx.insert(planVersions).values({ planId: op.planId, athleteId: op.athleteId, version: next, reason: "draft_revised", payload: op.plan });
        return { ...updated, current: op.plan };
      });
    });
    case "lockPlan": return idempotent(op, async () => {
      const state = await getPlanState(op.athleteId, op.planId);
      if (state.plan.status !== "draft" || state.plan.version !== op.expectedVersion) throw new DomainError("CONFLICT", "Plan is already locked or the version is stale");
      const {updated,job}=await db().transaction(async tx=>{
      const [updated] = await tx.update(plans).set({ status: "locked", baselineVersion: state.plan.version, updatedAt: new Date() }).where(and(eq(plans.id, op.planId), eq(plans.athleteId, op.athleteId), eq(plans.status, "draft"), eq(plans.version, op.expectedVersion))).returning();
      if (!updated) throw new DomainError("CONFLICT", "Plan changed while locking");
      return {updated,job:await acceptedWeek(tx,op,updated.version,calendarAllowed)};
      });
      return { ...updated, baseline: state.current.payload,...await sendAfterAcceptance(job,op.trainerDay) };
    });
    case "adaptPlan": return idempotent(op, async () => {
      const state = await getPlanState(op.athleteId, op.planId);
      if (state.plan.status !== "locked" || state.plan.baselineVersion === null || state.plan.version !== op.expectedVersion) throw new DomainError("CONFLICT", "Only the current locked plan can be adapted");
      const next = state.plan.version + 1;
      const {updated,job}=await db().transaction(async tx => {
        const [updated] = await tx.update(plans).set({ version: next, rationale: op.plan.rationale, updatedAt: new Date() }).where(and(eq(plans.id, op.planId), eq(plans.athleteId, op.athleteId), eq(plans.status, "locked"), eq(plans.version, op.expectedVersion))).returning();
        if (!updated) throw new DomainError("CONFLICT", "Plan changed while adapting");
        const begun=await tx.select({key:workouts.sessionKey}).from(workouts).where(and(eq(workouts.athleteId,op.athleteId),eq(workouts.planId,op.planId)));
        for(const {key} of begun){
          if(!isDeepStrictEqual(sessionFrom(state.current.payload,key),op.plan.sessions.find(s=>s.key===key)))throw new DomainError("CONFLICT","This session already started. Adapt only the remaining sessions.");
        }
        await tx.insert(planVersions).values({ planId: op.planId, athleteId: op.athleteId, version: next, reason: `accepted_adaptation:${op.reason}`, payload: op.plan });
        return {updated,job:await acceptedWeek(tx,op,next,calendarAllowed)};
      });
      return { ...updated, baseline: state.baseline?.payload, current: op.plan,...await sendAfterAcceptance(job,op.trainerDay) };
    });
    case "getPlan": {
      const state = await getPlanState(op.athleteId, op.planId, op.weekStart);
      const workoutRows = await db().select().from(workouts).where(and(eq(workouts.athleteId, op.athleteId), eq(workouts.planId, state.plan.id)));
      const [calendar]=enabled()?await db().select({tracked:tdWeeks.enabled}).from(tdLinks)
        .leftJoin(tdWeeks,and(eq(tdWeeks.athleteId,tdLinks.athleteId),eq(tdWeeks.revision,tdLinks.revision),eq(tdWeeks.scope,state.plan.id)))
        .where(eq(tdLinks.athleteId,op.athleteId)):[];
      return { ...state, workouts: workoutRows, calendarConnected:!!calendar, calendarTracked:!!calendar?.tracked };
    }
    case "getToday": {
      const dayInfo=await everyday(op.athleteId,op.date);
      const weekPlans = await db().select({ plan: plans, payload: planVersions.payload })
        .from(plans)
        .innerJoin(planVersions, and(
          eq(planVersions.planId, plans.id),
          eq(planVersions.athleteId, plans.athleteId),
          eq(planVersions.version, plans.version),
        ))
        .where(and(
          eq(plans.athleteId, op.athleteId),
          inArray(plans.status, ["draft", "locked"]),
          sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${planVersions.payload}->'sessions') AS item
            WHERE item->>'date' BETWEEN ${dayInfo.start} AND ${offset(dayInfo.start,6)})`,
        ))
        .orderBy(desc(sql`${plans.status} = 'locked'`), desc(plans.weekStart));
      const parsed = weekPlans.map(row=>({plan:row.plan, payload:planPayloadSchema.parse(row.payload)}));
      const matchingPlans = parsed.filter(row=>row.payload.sessions.some(s=>s.date===op.date));
      const checkRides=enabled() && production() && !!(await db().select({active:tdSync.active}).from(tdSync).where(eq(tdSync.athleteId,op.athleteId)))[0]?.active;
      const stravaFeed=calendarAllowed ? await stravaEvidence(op.athleteId,op.date,op.date) : undefined;
      const rideResults=await resultsFor(op.athleteId,op.date,op.date);
      const journalData=await journal(dayInfo,parsed.flatMap(p=>p.payload.sessions.map(s=>({date:s.date,title:s.title,draft:p.plan.status==="draft"}))));
      if (!matchingPlans.length) {
        return { checkRides, rideResults, stravaFeed, journal:journalData, everyday:dayInfo, athleteId: op.athleteId, date: op.date, sessions: [], session: null, missing: "No session planned for this date" };
      }

      const dayWorkouts = await db().select().from(workouts).where(and(
        eq(workouts.athleteId, op.athleteId),
        inArray(workouts.planId, matchingPlans.map(({ plan }) => plan.id)),
      ));
      const sessions = matchingPlans.flatMap(({ plan, payload }) => payload.sessions
        .filter(session => session.date === op.date)
        .map(session => ({
          plan,
          session,
          workout: dayWorkouts.find(row => row.planId === plan.id && row.sessionKey === session.key) ?? null,
          adapted: plan.baselineVersion !== null && plan.version !== plan.baselineVersion,
        })));
      // Keep the single-session fields for existing web and conversational clients.
      return { checkRides, rideResults, stravaFeed, journal:journalData, everyday:dayInfo, athleteId: op.athleteId, date: op.date, ...sessions[0], sessions };
    }
    case "createExercise": return idempotent(op, async () => {
      await ensureAthlete(op.athleteId);
      const [created] = await db().insert(exercises).values({ athleteId: op.athleteId, canonicalName: op.canonicalName, aliases: op.aliases, category: op.category, equipment: op.equipment }).returning();
      return created;
    });
    case "getExerciseHistory": {
      await ensureAthlete(op.athleteId);
      const candidates = await db().select().from(exercises).where(or(eq(exercises.athleteId, op.athleteId), sql`${exercises.athleteId} IS NULL`));
      const needle = op.exerciseName.toLocaleLowerCase();
      const exercise = candidates.find(e => matchesExerciseName(e, op.exerciseName));
      const filters = [eq(setActuals.athleteId, op.athleteId)];
      if (exercise) filters.push(or(eq(setActuals.exerciseId, exercise.id), sql`lower(${setActuals.exerciseName}) = ${exercise.canonicalName.toLocaleLowerCase()}`)!);
      else filters.push(sql`lower(${setActuals.exerciseName}) = ${needle}`);
      const history = await db().select().from(setActuals).where(and(...filters)).orderBy(desc(setActuals.updatedAt)).limit(40);
      return { exercise: exercise ?? { canonicalName: op.exerciseName }, actualSets: history, source: "actuals_only" };
    }
    case "startWorkout": return idempotent(op, async () => {
      const state = await getPlanState(op.athleteId, op.planId);
      if (state.plan.version !== op.expectedPlanVersion || state.plan.status !== "locked") throw new DomainError("CONFLICT", "Workout must start from the current locked plan");
      const effective = sessionFrom(state.current.payload, op.sessionKey);
      const original = sessionFrom(state.baseline?.payload ?? state.current.payload, op.sessionKey);
      return db().transaction(async tx=>{
      const [current]=await tx.select().from(plans).where(and(eq(plans.id,op.planId),eq(plans.athleteId,op.athleteId))).for("update");
      if(current?.version!==op.expectedPlanVersion)throw new DomainError("CONFLICT","Refresh the changed plan before starting");
      const [existing] = await tx.select().from(workouts).where(and(eq(workouts.athleteId, op.athleteId), eq(workouts.planId, op.planId), eq(workouts.sessionKey, op.sessionKey))).limit(1);
      if (existing) return existing;
      const [created] = await tx.insert(workouts).values({ athleteId: op.athleteId, planId: op.planId, sessionKey: op.sessionKey, modality: effective.modality, status: "in_progress", originalPrescription: original, effectivePrescription: effective, startedAt: new Date() }).returning();
      return created;
      });
    });
    case "adaptWorkout": return idempotent(op, async () => {
      const [workout] = await db().select().from(workouts).where(and(eq(workouts.id, op.workoutId), eq(workouts.athleteId, op.athleteId))).limit(1);
      if (!workout) throw new DomainError("NOT_FOUND", "Workout not found for this athlete");
      assertWorkoutMutable(workout.status, workout.version, op.expectedVersion);
      const [updated] = await db().update(workouts).set({ effectivePrescription: { ...op.effectivePrescription, adaptationReason: op.reason }, version: workout.version + 1, updatedAt: new Date() }).where(and(eq(workouts.id, op.workoutId), eq(workouts.athleteId, op.athleteId), eq(workouts.version, op.expectedVersion))).returning();
      if (!updated) throw new DomainError("CONFLICT", "Workout changed while adapting");
      return updated;
    });
    case "logSet": return idempotent(op, async () => {
      const [workout] = await db().select().from(workouts).where(and(eq(workouts.id, op.workoutId), eq(workouts.athleteId, op.athleteId))).limit(1);
      if (!workout) throw new DomainError("NOT_FOUND", "Workout not found for this athlete");
      assertWorkoutMutable(workout.status, workout.version, op.expectedVersion);
      if (op.exerciseId) {
        const [exercise] = await db().select().from(exercises).where(and(eq(exercises.id, op.exerciseId), or(eq(exercises.athleteId, op.athleteId), sql`${exercises.athleteId} IS NULL`))).limit(1);
        if (!exercise) throw new DomainError("NOT_FOUND", "Exercise not found for this athlete");
      }
      return db().transaction(async tx => {
        const [updatedWorkout] = await tx.update(workouts).set({ version: workout.version + 1, updatedAt: new Date() }).where(and(eq(workouts.id, op.workoutId), eq(workouts.athleteId, op.athleteId), eq(workouts.version, op.expectedVersion))).returning();
        if (!updatedWorkout) throw new DomainError("CONFLICT", "Workout changed while logging set");
        const [actual] = await tx.insert(setActuals).values({ athleteId: op.athleteId, workoutId: op.workoutId, exerciseId: op.exerciseId, exerciseName: op.exerciseName, setIndex: op.setIndex, reps: op.reps === undefined ? null : String(op.reps), load: op.load === undefined ? null : String(op.load), unit: op.unit }).onConflictDoUpdate({ target: [setActuals.workoutId, setActuals.exerciseName, setActuals.setIndex], set: { reps: op.reps === undefined ? null : String(op.reps), load: op.load === undefined ? null : String(op.load), unit: op.unit, updatedAt: new Date() } }).returning();
        return { workout: updatedWorkout, actual };
      });
    });
    case "completeWorkout": return idempotent(op, async () => {
      const [workout] = await db().select().from(workouts).where(and(eq(workouts.id, op.workoutId), eq(workouts.athleteId, op.athleteId))).limit(1);
      if (!workout) throw new DomainError("NOT_FOUND", "Workout not found for this athlete");
      assertWorkoutMutable(workout.status, workout.version, op.expectedVersion);
      return db().transaction(async tx => {
        const [updated] = await tx.update(workouts).set({ status: op.outcome, actual: op.actual ?? null, feedback: op.feedback ?? null, evidence: op.evidence, completedAt: new Date(), version: workout.version + 1, updatedAt: new Date() }).where(and(eq(workouts.id, op.workoutId), eq(workouts.athleteId, op.athleteId), eq(workouts.version, op.expectedVersion))).returning();
        if (!updated) throw new DomainError("CONFLICT", "Workout changed while completing");
        if (op.coachInterpretation) await tx.insert(observations).values({ athleteId: op.athleteId, text: op.coachInterpretation, evidenceRefs: [`workout:${op.workoutId}`] });
        return updated;
      });
    });
    case "getProgress": {
      await ensureAthlete(op.athleteId);
      const historyStart = op.historyStart ?? op.periodStart;
      const [historyPlanRows, workoutRows, definitionRows, readingRows, contextRows, reviewRows, observationRows, setRows] = await Promise.all([
        db().select().from(plans).where(and(eq(plans.athleteId, op.athleteId), eq(plans.status, "locked"), gte(plans.weekStart, historyStart), lte(plans.weekStart, op.periodEnd))).orderBy(asc(plans.weekStart)),
        db().select().from(workouts).where(eq(workouts.athleteId, op.athleteId)).orderBy(desc(workouts.updatedAt)).limit(250),
        db().select().from(metricDefinitions).where(and(eq(metricDefinitions.athleteId, op.athleteId), eq(metricDefinitions.active, true))).orderBy(asc(metricDefinitions.displayName)),
        db().select().from(metricReadings).where(and(eq(metricReadings.athleteId, op.athleteId), gte(metricReadings.measuredAt, new Date(`${historyStart}T00:00:00Z`)), lte(metricReadings.measuredAt, new Date(`${op.periodEnd}T23:59:59Z`)))).orderBy(asc(metricReadings.measuredAt)),
        db().select().from(athleteContext).where(and(eq(athleteContext.athleteId, op.athleteId), eq(athleteContext.active, true), inArray(athleteContext.kind, ["goal", "event"]))),
        db().select().from(reviews).where(and(eq(reviews.athleteId, op.athleteId), lte(reviews.periodStart, op.periodEnd), gte(reviews.periodEnd, op.periodStart))).orderBy(desc(reviews.periodEnd),desc(reviews.createdAt)),
        db().select().from(observations).where(and(eq(observations.athleteId, op.athleteId), eq(observations.active, true))).orderBy(desc(observations.updatedAt)),
        db().select().from(setActuals).where(eq(setActuals.athleteId, op.athleteId)).orderBy(asc(setActuals.updatedAt)),
      ]);
      const historyPlans = await Promise.all(historyPlanRows.map(async plan => {
        const state = await getPlanState(op.athleteId, plan.id);
        return { id: plan.id, weekStart: plan.weekStart, status: plan.status, currentPayload: state.current.payload };
      }));
      const historyPlanIds = new Set(historyPlanRows.map(plan => plan.id));
      const historyWorkouts = workoutRows.filter(workout => historyPlanIds.has(workout.planId));
      const planReality = buildPlanReality(historyPlans, historyWorkouts, op.periodStart, op.periodEnd);
      const periodPlanIds = new Set(planReality.map(session => session.planId));
      const periodWorkouts = historyWorkouts.filter(workout => periodPlanIds.has(workout.planId));
      const factualSummary = summarisePlanReality(planReality);
      const metricSeries = buildMetricSeries(definitionRows, readingRows);
      const strengthAnchors = buildStrengthAnchors(historyWorkouts, setRows);
      const periodStartAt = new Date(`${op.periodStart}T00:00:00Z`);
      const periodEndAt = new Date(`${op.periodEnd}T23:59:59Z`);
      const periodReadings = readingRows.filter(reading => reading.measuredAt >= periodStartAt && reading.measuredAt <= periodEndAt);
      const modalityKinds = Array.from(new Set(periodWorkouts.map(workout => workout.modality))).sort();
      const modality = modalityKinds.map(kind => ({
        kind,
        workouts: periodWorkouts.filter(workout => workout.modality === kind).map(workout => ({
          id: workout.id,
          status: workout.status,
          actual: workout.actual,
          feedback: workout.feedback,
          completedAt: workout.completedAt,
        })),
      }));
      return {
        everyday:brief(await everyday(op.athleteId,op.periodStart)),
        rideResults: await resultsFor(op.athleteId,op.periodStart,op.periodEnd),
        stravaFeed: calendarAllowed ? await stravaEvidence(op.athleteId,op.periodStart,op.periodEnd) : undefined,
        schemaVersion: "1.1",
        athleteId: op.athleteId,
        period: { start: op.periodStart, end: op.periodEnd },
        history: { start: historyStart, end: op.periodEnd },
        factualSummary,
        planReality,
        modality,
        metrics: periodReadings,
        metricSeries,
        strengthAnchors,
        goalsAndEvents: contextRows,
        coachReviews: reviewRows,
        activeObservations: observationRows,
        evidenceSufficient: planReality.length > 0 || metricSeries.some(series => series.readings.length > 0) || strengthAnchors.length > 0,
      };
    }
    case "createReview": return idempotent(op, async () => {
      await ensureAthlete(op.athleteId);
      const goalIds=op.goalAssessments.map(a=>a.goalId);
      if(goalIds.length){
        const owned=await db().select({id:athleteContext.id}).from(athleteContext).where(and(eq(athleteContext.athleteId,op.athleteId),eq(athleteContext.kind,"goal"),eq(athleteContext.active,true),inArray(athleteContext.id,goalIds)));
        const everydayIds=goalIds.filter(id=>!owned.some(g=>g.id===id));
        if(everydayIds.length){
          const ctx=await everyday(op.athleteId,op.periodStart);
          if(everydayIds.some(id=>!ctx.rows.some(r=>r.payload.kind==="goal"&&r.payload.id===id&&!r.payload.paused&&r.payload.mode!=="log")))throw new DomainError("VALIDATION","Review active goals for this athlete");
        }
        if(new Set(goalIds).size!==goalIds.length)throw new DomainError("VALIDATION","Review each goal once");
      }
      const [created] = await db().insert(reviews).values({ athleteId: op.athleteId, periodStart: op.periodStart, periodEnd: op.periodEnd, summary: op.summary, goalAssessments: op.goalAssessments, recommendedDirection: op.recommendedDirection, evidenceRefs: op.evidenceRefs }).returning();
      return created;
    });
    case "addObservation": return idempotent(op, async () => {
      await ensureAthlete(op.athleteId);
      const [created] = await db().insert(observations).values({ athleteId: op.athleteId, text: op.text, evidenceRefs: op.evidenceRefs }).returning();
      return created;
    });
    case "retireObservation": return idempotent(op, async () => {
      const [updated] = await db().update(observations).set({ active: false, retiredAt: new Date(), updatedAt: new Date() }).where(and(eq(observations.id, op.observationId), eq(observations.athleteId, op.athleteId))).returning();
      if (!updated) throw new DomainError("NOT_FOUND", "Observation not found for this athlete");
      return updated;
    });
    case "recordDecisionTrace": return idempotent(op, async () => {
      await ensureAthlete(op.athleteId);
      const [created] = await db().insert(decisionTraces).values({
        athleteId: op.athleteId,
        ...(op.interactionId ? { interactionId: op.interactionId } : {}),
        decisionType: op.trace.decisionType,
        ...(op.trace.occurredAt ? { occurredAt: new Date(op.trace.occurredAt) } : {}),
        userIntentSummary: op.trace.userIntentSummary,
        decisionSummary: op.trace.decisionSummary,
        rationaleSummary: op.trace.rationaleSummary,
        evidenceRefs: op.trace.evidenceRefs,
        assumptions: op.trace.assumptions,
        uncertainty: op.trace.uncertainty,
        outputRefs: op.trace.outputRefs,
        runtimeMetadata: op.trace.runtimeMetadata,
        traceSchemaVersion: 1,
      }).returning();
      return created;
    });
  }
}
