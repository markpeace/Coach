import type { PlanSession } from "./contracts";
export type Change = {
  date: string;
  minutes?: number;
  exerciseIndex?: number;
  replacement?: string;
  sets?: number;
  exerciseCount?: number;
};
export function adaptSession(session: PlanSession, change: Change): PlanSession {
  const durationMinutes = change.minutes ?? session.durationMinutes;
  const shorter = durationMinutes < session.durationMinutes;
  const common = { date: change.date, durationMinutes };
  if (session.modality === "strength") {
    const list = session.prescription.exercises;
    const exercises = list.slice(0, change.exerciseCount ?? list.length).map((x, i) => {
      const sets = x.sets.slice(0, change.sets ?? x.sets.length);
      if (change.replacement && change.exerciseIndex === i)
        return {
          exerciseName: change.replacement,
          cue: "Choose a comfortable starting weight for this exercise.",
          sets: sets.map(({ reps, restSeconds }) => ({ reps, restSeconds })),
        };
      return { ...x, sets };
    });
    return {
      ...session,
      ...common,
      prescription: { exercises },
      ...(change.replacement || shorter
        ? { coachCue: "Warm up for each movement. Keep your rests and finish within the time available." }
        : {}),
    };
  }
  if (!shorter) return { ...session, ...common };
  const prescription = {
    durationMinutes,
    intensity: "Easy conversational effort, including an easy warm-up and cool-down",
  };
  const edits = {
    ...common,
    title: "Short easy " + (session.modality === "run" ? "run" : "ride"),
    intendedStimulus: "Maintain movement in the time available",
    coachCue: prescription.intensity,
    rationale: "Shorter alternative for today",
    prescription,
  };
  return { ...session, ...edits };
}

export function copyable(s: PlanSession) {
  const lines = [s.title + " · " + s.durationMinutes + " min", s.intendedStimulus, s.coachCue];
  if (s.modality === "strength") {
    for (const x of s.prescription.exercises) {
      lines.push("", x.exerciseName, x.cue);
      x.sets.forEach((v, i) =>
        lines.push(
          "Set " +
            (i + 1) +
            " · " +
            (v.load !== undefined ? v.load + " " + (v.unit ?? "") + " × " : "") +
            v.reps +
            " reps" +
            (v.restSeconds !== undefined ? " · rest " + v.restSeconds + "s" : ""),
        ),
      );
    }
  } else {
    const p = s.prescription;
    lines.push(
      p.intensity,
      ...(s.modality === "run"
        ? [
            s.prescription.distanceKm ? s.prescription.distanceKm + " km" : "",
            s.prescription.paceOrZone,
            ...(s.prescription.intervals ?? []),
            s.prescription.strides,
          ]
        : [s.prescription.zwiftWorkout, s.prescription.powerGuidance]),
    );
  }
  return lines.filter((v) => v !== undefined).join("\n");
}
