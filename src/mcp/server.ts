import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z, ZodError } from "zod";
import { everyday, type Context } from "@/domain/everyday-service";
import type {Journal} from "@/domain/journal";
import { print } from "./print";
import type { CoachOperation } from "@/domain/contracts";
import { executeOperation } from "@/domain/service";
import { DomainError } from "@/domain/invariants";
import { decisionTraceSchema, isoDate, operationSchema, uuid } from "@/domain/contracts";
import { COACH_BEHAVIOURAL_CONTRACT, COACH_MCP_SERVER_NAME, COACH_MCP_SERVER_VERSION, COACH_SERVER_INSTRUCTIONS } from "@/mcp/coach-context";
const READ_OPERATIONS=new Set(["getEveryday","listAthletes","getAthleteContext","getPlanningContext","getPlan","getToday","getExerciseHistory","getProgress"]);
const SPECIALIZED_WRITE_OPERATIONS=new Set(["recordDecisionTrace"]);
const writeOperationSchema=operationSchema.refine(op=>!READ_OPERATIONS.has(op.operation)&&!SPECIALIZED_WRITE_OPERATIONS.has(op.operation),{message:"Use a dedicated Coach tool for read-only or specialized operations."});
const decisionTraceToolSchema=z.object({
 athleteId:uuid,
 idempotencyKey:z.string().min(8).max(200),
 interactionId:uuid.optional(),
 trace:decisionTraceSchema,
});

function jsonSafe(value:unknown){return JSON.parse(JSON.stringify(value)) as unknown}
function result(data:unknown,includeGuide=false){
 const safe=jsonSafe(data);
 const envelope={ok:true,data:safe,...includeGuide?{coach:COACH_BEHAVIOURAL_CONTRACT}:{}};
 return {content:[{type:"text" as const,text:JSON.stringify(envelope)}],structuredContent:envelope};
}
function failed(error:unknown){
 if(error instanceof ZodError){
  const body={ok:false,error:{code:"VALIDATION",message:"Request validation failed",details:error.issues}};
  return {content:[{type:"text" as const,text:JSON.stringify(body)}],structuredContent:body,isError:true};
 }
 if(error instanceof DomainError){
  const body={ok:false,error:{code:error.code,message:error.message,details:error.details}};
  return {content:[{type:"text" as const,text:JSON.stringify(body)}],structuredContent:jsonSafe(body) as Record<string,unknown>,isError:true};
 }
 const body={ok:false,error:{code:"DATABASE",message:"The operation could not be completed"}};
 return {content:[{type:"text" as const,text:JSON.stringify(body)}],structuredContent:body,isError:true};
}
async function call(input:unknown){try{return result(await executeOperation(input),["listAthletes","getAthleteContext"].includes((input as {operation:string}).operation))}catch(error){return failed(error)}}

// Hosts with cached tool lists can revisit artwork on the existing date read.
// Keep the complete index and descriptions, but send full editable designs only
// for that day or a held stamp. Never include pictures from a hidden collection.
async function readDay(args: { athleteId: string; date: string }) {
  try {
    const data = (await executeOperation({ operation: "getToday", ...args })) as {
      journal: Journal;
      everyday: Context;
    };
    const { journal, everyday } = data;
    if (!journal.stamps?.length) return result(data);
    const day = journal.stamps.filter((s) => s.date === args.date);
    const full = new Set([...day.map((s) => s.id), ...(everyday.book?.held ?? [])]);
    const rows = everyday.rows.filter(({ payload: p }) => p.kind !== "stamp" || full.has(p.id));
    const stamps = journal.stamps.map(({ art, ...s }) => ({
      ...s,
      art: { alt: art.alt, caption: art.caption },
    }));
    const response = result({ ...data, everyday: { ...everyday, rows }, journal: { ...journal, stamps } });
    const pictures = [];
    for (const s of day.slice(0, 3)) {
      try {
        pictures.push(await print(s.art));
      } catch {
        break;
      } // Description and saved state remain available.
    }
    return { ...response, content: [...response.content, ...pictures] };
  } catch (error) {
    return failed(error);
  }
}

// A write receipt stays authoritative even if the host cannot render pictures.
// Resolve a fresh row so a replay after withdrawal or hiding cannot reprint it.
async function stampResult(athleteId: string, stampId: string, receipt?: unknown) {
  try {
    const ctx = await everyday(athleteId);
    const date = ctx.book?.earned.find((s) => s.id === stampId)?.date;
    const row = ctx.rows.find((r) => r.itemKey === "stamp:" + stampId);
    if (!date || row?.payload.kind !== "stamp")
      throw new DomainError("NOT_FOUND", "No visible stamp for this athlete");
    const stamp = row.payload;
    const response = result({
      ...(receipt as object),
      stamp: {
        id: stamp.id,
        title: stamp.title,
        series: stamp.series,
        inscription: stamp.inscription,
        description: stamp.art.alt,
        date,
        version: row.version,
      },
    });
    try {
      return { ...response, content: [...response.content, await print(stamp.art)] };
    } catch {
      return response;
    }
  } catch (error) {
    return receipt ? result(receipt) : failed(error);
  }
}
async function write(op: CoachOperation) {
  if (op.operation !== "saveEveryday" || op.entry.kind !== "stamp" || op.entry.retired) return call(op);
  try {
    const receipt = await executeOperation(op);
    return stampResult(op.athleteId, op.entry.id, receipt);
  } catch (error) {
    return failed(error);
  }
}

export function createCoachMcpHandler(){
 return createMcpHandler(()=>{
  const server=new McpServer({name:COACH_MCP_SERVER_NAME,version:COACH_MCP_SERVER_VERSION,description:"Private persistent personal training coach backed by the Coach athlete ledger."},{instructions:COACH_SERVER_INSTRUCTIONS});

  server.registerTool("coach_get_context",{description:"Load the current versioned Coach behavioural contract before substantive Coach work. This bootstrap contains product authority, workflow guidance, interaction rules, decision-trace guidance, safety boundaries and the current runtime revision. It does not select an athlete or return athlete data.",inputSchema:z.object({}),annotations:{title:"Load Coach context",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async()=>result(COACH_BEHAVIOURAL_CONTRACT));
  server.registerTool("coach_get_everyday",{description:"Read the selected athlete’s goals, strategies, favourites, versions, check-ins and factual diary for a local week plus the prior week. Omit date for today.",inputSchema:z.object({athleteId:uuid,date:isoDate.optional()}),annotations:{title:"Everyday coaching",readOnlyHint:true,openWorldHint:false}},async args=>call({operation:"getEveryday",...args}));
  server.registerTool("coach_list_athletes",{description:"List active Coach household athletes and return versioned coach guidance. Use this before athlete-specific work when the active athlete is not already explicit.",inputSchema:z.object({}),annotations:{title:"List Coach athletes",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async()=>call({operation:"listAthletes"}));
  server.registerTool("coach_get_athlete_context",{description:"Read durable context for one explicit athlete: persona, priorities, preferences, goals, events, locations/equipment and tracked metrics.",inputSchema:z.object({athleteId:uuid}),annotations:{title:"Read athlete context",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async({athleteId})=>call({operation:"getAthleteContext",athleteId}));
  server.registerTool("coach_get_planning_context",{description:"Read the compact context needed to plan an explicit athlete's week, including foundation, weekly constraints, recent actuals, metrics, prior review and active observations.",inputSchema:z.object({athleteId:uuid,weekStart:isoDate}),annotations:{title:"Read planning context",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async(args)=>call({operation:"getPlanningContext",...args}));
  server.registerTool("coach_get_plan",{description:"Read one athlete-scoped plan and its version history/workouts. Supply planId when known or weekStart to locate a week.",inputSchema:z.object({athleteId:uuid,planId:uuid.optional(),weekStart:isoDate.optional()}),annotations:{title:"Read Coach plan",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async(args)=>call({operation:"getPlan",...args}));
  server.registerTool("coach_get_stamp",{description:"Show one earned stamp and its illustration from the selected athlete’s current book. Use an id returned by coach_get_today.",inputSchema:z.object({athleteId:uuid,stampId:uuid}),annotations:{title:"Show a Coach stamp",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async({athleteId,stampId})=>stampResult(athleteId,stampId));
  server.registerTool("coach_get_today",{description:"Read the stamp book, trails and all sessions for one explicit athlete and date, with workout state. Locked sessions appear first. Drafts are proposals and require plan acceptance before training.",inputSchema:z.object({athleteId:uuid,date:isoDate}),annotations:{title:"Read today's Coach session",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async(args)=>readDay(args));
  server.registerTool("coach_get_exercise_history",{description:"Read actual historical sets for an exercise within one explicit athlete scope. History is based on actuals, not prescriptions.",inputSchema:z.object({athleteId:uuid,exerciseName:z.string().min(1).max(120)}),annotations:{title:"Read exercise history",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async(args)=>call({operation:"getExerciseHistory",...args}));
  server.registerTool("coach_get_progress",{description:"Read factual planned-versus-actual, modality history, metrics, goals/events, reviews and observations for one athlete and period.",inputSchema:z.object({athleteId:uuid,periodStart:isoDate,periodEnd:isoDate}),annotations:{title:"Read Coach progress",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async(args)=>call({operation:"getProgress",...args}));
  server.registerTool("coach_record_decision_trace",{description:"Append one concise athlete-scoped diagnostic trace after a material coaching decision and after resulting object IDs/versions are known. Record user intent, evidence actually used, decision, concise rationale, uncertainty/assumptions and output refs. Never include hidden chain-of-thought or raw transcripts. Supply model metadata only when the host explicitly exposes it.",inputSchema:decisionTraceToolSchema,annotations:{title:"Record Coach decision trace",readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false}},async(args)=>call({
   operation:"recordDecisionTrace",
   ...args,
   trace:{...args.trace,runtimeMetadata:{...args.trace.runtimeMetadata,mcpServerVersion:COACH_MCP_SERVER_VERSION}},
  }));
  server.registerTool("coach_write",{description:"For exercise and session metrics use operation strava with action status, sync, history (from, to, sport, cursor), inspect (recordId, binMinutes), pause, resume, importHistory, forgetHistory or disconnect. Read the Strava guidance in coach_get_context. For cycling analysis use trainerDay actions rideDetail (summary, intervals, quality, range, chart or samples via query.view), rideTrends, enrichRide, rideContext, setRideDetail or forgetDetail per coach_get_context. For TrainerDay use operation trainerDay with action status, connect, preview, send, check, disconnect, connectRides, syncRides, rideReview, pauseRides, resumeRides, resolveRide, weekStatus, syncWeek, stopWeek, setAutoWeeks or resolveCalendar. Agree the programme once. Use lockPlan and adaptPlan for automatic weeks or include trainerDay syncWeek for explicit weekly delivery. Read per-ride receipts. For a ride debrief call syncRides first. For an individual send, preview one locked ride first and send only with approval and the same confirm and target. Use saveEveryday to create and revise personal trails, illustrated stamps, motivation preferences, agreed goals, diary days, strategies, favourites and dismissals. Perform one validated Coach write operation using the existing athlete-scoped domain contract. Always use the explicit active athleteId for athlete-specific writes. Preserve expectedVersion values from the latest read. Every write requires an idempotencyKey; reuse a key only for an exact retry, otherwise generate a new key. Lock/adapt operations must only follow explicit athlete acceptance. Use coach_record_decision_trace for material decision traces.",inputSchema:writeOperationSchema,annotations:{title:"Update Coach state",readOnlyHint:false,destructiveHint:true,idempotentHint:true,openWorldHint:true}},async(op)=>write(op));
  return server;
 });
}
