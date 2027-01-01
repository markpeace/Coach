import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import {
  COACH_BEHAVIOURAL_CONTRACT,
  COACH_BEHAVIOURAL_CONTRACT_REVISION,
  COACH_MCP_SERVER_VERSION,
  COACH_RUNTIME_ENVIRONMENT,
  COACH_SERVER_INSTRUCTIONS,
} from "@/mcp/coach-context";

describe("Coach MCP bootstrap contract", () => {
  it("pins the private runtime to an explicit Preview revision", () => {
    expect(COACH_RUNTIME_ENVIRONMENT).toBe("preview");
    expect(COACH_BEHAVIOURAL_CONTRACT_REVISION).toBe("coach-connected-preview-v1");
    expect(COACH_MCP_SERVER_VERSION).toBe("0.8.0-preview.1");
    expect(COACH_BEHAVIOURAL_CONTRACT.environment).toBe("preview");
    expect(COACH_BEHAVIOURAL_CONTRACT.behaviouralContractRevision).toBe(COACH_BEHAVIOURAL_CONTRACT_REVISION);
  });

  it("keeps bootstrap instructions short and requires context before substantive work", () => {
    expect(COACH_SERVER_INSTRUCTIONS).toContain("call coach_get_context");
    expect(COACH_SERVER_INSTRUCTIONS).toContain("authoritative");
    expect(COACH_SERVER_INSTRUCTIONS).toContain("explicit athlete");
    expect(COACH_SERVER_INSTRUCTIONS).toContain("Preview environment");
    expect(COACH_SERVER_INSTRUCTIONS.length).toBeLessThan(900);
  });

  it("does not silently select an athlete in the behavioural contract", () => {
    const json = JSON.stringify(COACH_BEHAVIOURAL_CONTRACT);
    expect(json).not.toContain("Mark Peace");
    expect(json).not.toContain("athleteId");
    expect(json).toContain("Establish the active athlete explicitly");
  });

  it("preserves the high-value coaching rules discovered during MVP validation", () => {
    const json = JSON.stringify(COACH_BEHAVIOURAL_CONTRACT);
    for (const phrase of [
      "coaching sufficiency",
      "availability as opportunity",
      "narrowest trusted context",
      "accepted locked plan as baseline",
      "failed tool operation",
      "chain-of-thought",
    ]) {
      expect(json).toContain(phrase);
    }
  });

  it("identifies the production runtime and keeps its environment explicit", async () => {
    vi.stubEnv("COACH_RUNTIME_ENV", "production");
    vi.resetModules();
    try {
      const runtime = await import("@/mcp/coach-context");
      expect(runtime.COACH_MCP_SERVER_NAME).toBe("Coach");
      expect(runtime.COACH_BEHAVIOURAL_CONTRACT.environment).toBe("production");
      expect(runtime.COACH_SERVER_INSTRUCTIONS).toContain("Production environment");
      expect(runtime.COACH_SERVER_INSTRUCTIONS).not.toContain("Coach Preview");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("registers the bootstrap tool and server-level initialization instructions", async () => {
    const server = await readFile(new URL("../src/mcp/server.ts", import.meta.url), "utf8");
    expect(server).toContain('server.registerTool("coach_get_context"');
    expect(server).toContain("instructions:COACH_SERVER_INSTRUCTIONS");
    expect(server).toContain("mcpServerVersion:COACH_MCP_SERVER_VERSION");
  });
});
