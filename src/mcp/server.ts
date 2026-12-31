import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z, ZodError } from "zod";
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

export function createCoachMcpHandler(){
 return createMcpHandler(()=>{
  const server=new McpServer({name:COACH_MCP_SERVER_NAME,version:COACH_MCP_SERVER_VERSION,description:"Private persistent personal training coach backed by the Coach athlete ledger."},{instructions:COACH_SERVER_INSTRUCTIONS});

  server.registerTool("coach_get_context",{description:"Load the current versioned Coach behavioural contract before substantive Coach work. This bootstrap contains product authority, workflow guidance, interaction rules, decision-trace guidance, safety boundaries and the current runtime revision. It does not select an athlete or return athlete data.",inputSchema:z.object({}),annotations:{title:"Load Coach context",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async()=>result(COACH_BEHAVIOURAL_CONTRACT));
  server.registerTool("coach_get_everyday",{description:"Read the selected athlete’s goals, strategies, favourites, versions, check-ins and factual diary for a local week plus the prior week. Omit date for today.",inputSchema:z.object({athleteId:uuid,date:isoDate.optional()}),annotations:{title:"Everyday coaching",readOnlyHint:true,openWorldHint:false}},async args=>call({operation:"getEveryday",...args}));
  server.registerTool("coach_list_athletes",{description:"List active Coach household athletes and return versioned coach guidance. Use this before athlete-specific work when the active athlete is not already explicit.",inputSchema:z.object({}),annotations:{title:"List Coach athletes",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async()=>call({operation:"listAthletes"}));
  server.registerTool("coach_get_athlete_context",{description:"Read durable context for one explicit athlete: persona, priorities, preferences, goals, events, locations/equipment and tracked metrics.",inputSchema:z.object({athleteId:uuid}),annotations:{title:"Read athlete context",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async({athleteId})=>call({operation:"getAthleteContext",athleteId}));
  server.registerTool("coach_get_planning_context",{description:"Read the compact context needed to plan an explicit athlete's week, including foundation, weekly constraints, recent actuals, metrics, prior review and active observations.",inputSchema:z.object({athleteId:uuid,weekStart:isoDate}),annotations:{title:"Read planning context",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async(args)=>call({operation:"getPlanningContext",...args}));
  server.registerTool("coach_get_plan",{description:"Read one athlete-scoped plan and its version history/workouts. Supply planId when known or weekStart to locate a week.",inputSchema:z.object({athleteId:uuid,planId:uuid.optional(),weekStart:isoDate.optional()}),annotations:{title:"Read Coach plan",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async(args)=>call({operation:"getPlan",...args}));
  server.registerTool("coach_get_today",{description:"Read all sessions for one explicit athlete and date, with workout state. Locked sessions appear first. Drafts are proposals and require plan acceptance before training.",inputSchema:z.object({athleteId:uuid,date:isoDate}),annotations:{title:"Read today's Coach session",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async(args)=>call({operation:"getToday",...args}));
  server.registerTool("coach_get_exercise_history",{description:"Read actual historical sets for an exercise within one explicit athlete scope. History is based on actuals, not prescriptions.",inputSchema:z.object({athleteId:uuid,exerciseName:z.string().min(1).max(120)}),annotations:{title:"Read exercise history",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async(args)=>call({operation:"getExerciseHistory",...args}));
  server.registerTool("coach_get_progress",{description:"Read factual planned-versus-actual, modality history, metrics, goals/events, reviews and observations for one athlete and period.",inputSchema:z.object({athleteId:uuid,periodStart:isoDate,periodEnd:isoDate}),annotations:{title:"Read Coach progress",readOnlyHint:true,openWorldHint:false,destructiveHint:false}},async(args)=>call({operation:"getProgress",...args}));
  server.registerTool("coach_record_decision_trace",{description:"Append one concise athlete-scoped diagnostic trace after a material coaching decision and after resulting object IDs/versions are known. Record user intent, evidence actually used, decision, concise rationale, uncertainty/assumptions and output refs. Never include hidden chain-of-thought or raw transcripts. Supply model metadata only when the host explicitly exposes it.",inputSchema:decisionTraceToolSchema,annotations:{title:"Record Coach decision trace",readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false}},async(args)=>call({
   operation:"recordDecisionTrace",
   ...args,
   trace:{...args.trace,runtimeMetadata:{...args.trace.runtimeMetadata,mcpServerVersion:COACH_MCP_SERVER_VERSION}},
  }));
  server.registerTool("coach_write",{description:"Use saveEveryday for agreed goals, diary days, strategies, favourites and dismissals. Perform one validated Coach write operation using the existing athlete-scoped domain contract. Always use the explicit active athleteId for athlete-specific writes. Preserve expectedVersion values from the latest read. Every write requires an idempotencyKey; reuse a key only for an exact retry, otherwise generate a new key. Lock/adapt operations must only follow explicit athlete acceptance. Use coach_record_decision_trace for material decision traces.",inputSchema:writeOperationSchema,annotations:{title:"Update Coach state",readOnlyHint:false,destructiveHint:true,idempotentHint:true,openWorldHint:false}},async(op)=>call(op));
  return server;
 });
}