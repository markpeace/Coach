import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const skillUrl = new URL("../skills/coach/SKILL.md", import.meta.url);
const acceptanceUrl = new URL("../skills/coach/references/behavioral-acceptance.md", import.meta.url);

async function readSkill() {
  return readFile(skillUrl, "utf8");
}

function frontmatter(markdown: string) {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) throw new Error("SKILL.md must start with YAML frontmatter");
  return match[1];
}

describe("Coach distribution/reference Skill", () => {
  it("remains versioned but is not the private runtime dependency", async () => {
    const skill = await readSkill();
    const fm = frontmatter(skill);
    expect(fm).toMatch(/^name: coach$/m);
    expect(fm).toMatch(/^description: .+$/m);
    expect(fm).toContain('version: "0.8.0-preview.1"');
    expect(skill).toContain("distribution/reference form");
    expect(skill).toContain("a separately activated Skill is not a runtime dependency");
  });

  it("preserves the behavioural guidance needed for later packaged distribution", async () => {
    const skill = await readSkill();
    for (const phrase of [
      "Onboard for coaching sufficiency, not completeness",
      "Read the smallest trusted context needed",
      "Treat availability as opportunity, not quota",
      "Ask only questions that can change the decision",
      "Make persistence visibly useful",
      "Never claim a write succeeded unless the Coach tool reports success",
      "Do not store or request chain-of-thought",
    ]) {
      expect(skill).toContain(phrase);
    }
  });

  it("ships representative behavioural acceptance scenarios", async () => {
    const acceptance = await readFile(acceptanceUrl, "utf8");
    for (const scenario of [
      "Natural onboarding sufficiency",
      "Athlete switching and isolation",
      "Context-led weekly planning",
      "Revision and explicit lock",
      "Post-lock adaptation",
      "Evidence uncertainty",
      "Progress credibility",
      "Next-week learning",
      "Failure truthfulness",
      "Interaction economy",
      "Decision trace readiness",
    ]) {
      expect(acceptance).toContain(scenario);
    }
  });
});
