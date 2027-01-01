import { origin } from "@/integrations/trainerday-oauth";
import { executeOperation } from "@/domain/service";
import { DomainError } from "@/domain/invariants";
import { hasHouseholdSession, isValidActionKey } from "@/lib/auth";
import { apiFailure, apiSuccess } from "@/lib/api";

export const maxDuration=100;
export async function POST(request: Request) {
  try {
    const household = await hasHouseholdSession();
    const action = isValidActionKey(request.headers.get("authorization"));
    if (!household && !action) return Response.json({ ok: false, error: { code: "AUTH", message: "Authentication required" } }, { status: 401 });
    const input = await request.json().catch(() => { throw new DomainError("VALIDATION", "Request body must be valid JSON"); });
    if (input?.operation === "trainerDay" && (!household || request.headers.get("origin") !== origin()))
      throw new DomainError("AUTH", "Use the signed-in Coach profile to manage TrainerDay");
    const data = await executeOperation(input, household && request.headers.get("origin") === origin());
    return apiSuccess(data);
  } catch (error) { return apiFailure(error); }
}
