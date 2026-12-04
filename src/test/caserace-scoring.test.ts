import { describe, expect, it } from "vitest";
import * as engineModule from "@/lib/caserace/engine.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const engine = engineModule as any;
const base = { correctList: ["a"], elapsedMs: 180000, txRight: false, units: 0, seniorPenalty: 0 };

describe("CaseRace round scoring", () => {
  it("gives 100 accuracy for exactly the right diagnosis", () => {
    const r = engine.scoreSubmission({ ...base, selected: ["a"] });
    expect(r.accuracy).toBe(100);
    expect(r.isPerfect).toBe(true);
    expect(r.heartLost).toBe(false);
  });

  it("takes 15 points off for each wrong diagnosis on top of the dilution", () => {
    const r = engine.scoreSubmission({ ...base, selected: ["a", "x"] });
    expect(r.accuracy).toBe(35); // 1 of 2 = 50, minus 15
    expect(r.isPerfect).toBe(false);
  });

  it("costs a heart when accuracy is under 50", () => {
    expect(engine.scoreSubmission({ ...base, selected: [] }).heartLost).toBe(true);
    expect(engine.scoreSubmission({ ...base, selected: ["x"] }).heartLost).toBe(true);
  });

  it("adds 15 for the right first treatment", () => {
    const r = engine.scoreSubmission({ ...base, selected: ["a"], txRight: true });
    expect(r.txBonus).toBe(15);
    expect(r.delta).toBe(115);
  });

  it("gives up to 25 speed bonus by time left, only from 50 accuracy up", () => {
    expect(engine.scoreSubmission({ ...base, selected: ["a"], elapsedMs: 90000 }).speedBonus).toBe(13);
    expect(engine.scoreSubmission({ ...base, selected: ["a"], elapsedMs: 1000 }).speedBonus).toBe(25);
    expect(engine.scoreSubmission({ ...base, selected: ["x"], elapsedMs: 1000 }).speedBonus).toBe(0);
  });

  it("allows 8 free requests, then 4 points each, plus 7 for asking the senior", () => {
    expect(engine.scoreSubmission({ ...base, selected: ["a"], units: 8 }).penalty).toBe(0);
    expect(engine.scoreSubmission({ ...base, selected: ["a"], units: 11 }).penalty).toBe(12);
    expect(engine.scoreSubmission({ ...base, selected: ["a"], units: 8, seniorPenalty: 7 }).penalty).toBe(7);
  });
});

describe("CaseRace bot match flow", () => {
  it("plays 3 rounds without repeating a case and ends with a result", async () => {
    const ctx = { lb: [], getUser: async () => null };
    let now = 1_000_000;
    const { match } = engine.createMatch({ uid: "u1", name: "Test", tier: 0, recentCaseKeys: [] }, null, false, "uzman", now);
    const me = match.players[0];
    expect(match.cases).toHaveLength(3);
    expect(new Set(match.cases.map((c: { id: string }) => c.id)).size).toBe(3);

    for (let round = 0; round < 3; round++) {
      now += 2000;
      me.lastSeen = now;
      await engine.tick(match, now, ctx);
      expect(match.phase).toBe("round");
      const answer = String(match.cases[round].answer).split(",").map((x: string) => x.trim());
      await engine.handleMatchMessage(match, me, { t: "submit", ids: answer, txIdx: match.firstTx.correctIdx }, now, ctx);
      now += 170000; // the bot has answered by now
      me.lastSeen = now;
      await engine.tick(match, now, ctx);
      expect(match.phase).toBe("result");
      await engine.handleMatchMessage(match, me, { t: "ready" }, now, ctx);
    }
    expect(match.finished).toBe(true);
    const types = me.outbox.map((e: { m: { t: string } }) => e.m.t);
    expect(types.filter((t: string) => t === "round")).toHaveLength(3);
    expect(types.filter((t: string) => t === "result")).toHaveLength(3);
    expect(types.at(-1)).toBe("end");
    expect(me.score).toBeGreaterThanOrEqual(345); // 3 × (100 accuracy + 15 treatment)
  });

  it("ends the match for the opponent when a player stops responding", async () => {
    const ctx = { lb: [], getUser: async () => null };
    const now = 5_000_000;
    const { match } = engine.createMatch({ uid: "a", name: "A", tier: 0 }, { uid: "b", name: "B", tier: 0 }, true, null, now);
    match.players[0].lastSeen = now + 60000;
    await engine.tick(match, now + 60000, ctx);
    expect(match.finished).toBe(true);
    expect(match.players[0].outbox.at(-1).m.t).toBe("opp_left");
  });
});

describe("CaseRace reconnect", () => {
  it("ends the running match when a player's page is reloaded", () => {
    const { match } = engine.createMatch({ uid: "a", name: "A", tier: 0 }, { uid: "b", name: "B", tier: 0 }, true, null, 1);
    expect(engine.abandonMatch(match, "a")).toBe(true);
    expect(match.finished).toBe(true);
    expect(match.players[1].outbox.at(-1).m.t).toBe("opp_left");
    expect(engine.abandonMatch(match, "a")).toBe(false);
  });
});

describe("CaseRace specialty shift", () => {
  it("gives three cases from the chosen specialty only, for every specialty", () => {
    for (const b of engine.BRANCHES) {
      const picked = engine.pickCases(engine.ROUNDS, new Set(), b.id);
      expect(picked).toHaveLength(3);
      expect(new Set(picked.map((c: { id: string }) => c.id)).size).toBe(3);
      for (const c of picked) expect(engine.caseBranchId(c)).toBe(b.id);
    }
  });

  it("keeps mixed cases when no specialty is chosen and ignores a specialty outside bot matches", () => {
    const now = Date.now();
    const a = { uid: "a", name: "A", tier: 0, recentCaseKeys: [] };
    const b = { uid: "b", name: "B", tier: 0, recentCaseKeys: [] };
    expect(engine.createMatch(a, null, false, "asistan", now, "kardiyo").match.branch).toBe("kardiyo");
    expect(engine.createMatch(a, null, false, "asistan", now, "yok").match.branch).toBeNull();
    expect(engine.createMatch(a, b, true, null, now, "kardiyo").match.branch).toBeNull();
  });
});

describe("CaseRace match summary", () => {
  it("counts which requests gave case findings and lists finding tests that were not ordered", () => {
    const c = { history: { h1: "x", h2: "y" }, exam: { e1: "z" }, labs: { ph: ["7.1"], laktat: ["4"] } };
    const p = { asked: ["h1", "h9"], examined: ["e1", "vt_ates", "e7"], ordered: ["ph", "q"] };
    const r = engine.caseReview(c, p, 41600);
    expect(r.secs).toBe(42);
    expect(r.asked).toEqual({ n: 2, hit: 1 });
    expect(r.examined).toEqual({ n: 3, hit: 2 });
    expect(r.tests).toEqual({ n: 2, hit: 1 });
    expect(r.missedTests).toHaveLength(1);
    expect(r.missedMore).toBe(0);
  });
});
