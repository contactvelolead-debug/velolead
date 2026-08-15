/**
 * DECISION-ACCURACY HARNESS
 *
 *   npm run test:accuracy
 *
 * Runs the REAL decision functions against the human-labeled fixtures in
 * fixtures.ts and prints accuracy. No mocking of the AI — classifyLead makes a
 * live Claude call with your ANTHROPIC_API_KEY. routeLead runs against your real
 * DB (the harness seeds a temporary org and DELETES it afterwards).
 * checkReachability is pure. None of the three send WhatsApp/SMS/email, so there
 * is nothing to mock for delivery — we are measuring decisions only.
 *
 * Requires (from .env.local, loaded via --env-file):
 *   DATABASE_URL       — needed to import the AI/routing modules + seed routing
 *   ANTHROPIC_API_KEY  — needed for REAL classification accuracy
 */
import { checkReachability } from "../../src/core/leads/checkReachability";
import { resolveBusinessKnowledge } from "../../src/core/org/businessProfile";
import {
  classificationFixtures,
  routingFixtures,
  reachabilityFixtures,
  REPS,
  AREA_RULES,
  TYPE_RULES,
  distributionTest,
  leastLoadedTest,
  type Score,
  type Reach,
  type RepLabel,
} from "./fixtures";

// ── tiny console helpers ──────────────────────────────────────────────────────
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const dim  = (s: string) => `\x1b[2m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red   = (s: string) => `\x1b[31m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;
const hr = (c = "─") => c.repeat(74);
function pct(n: number, d: number): string {
  if (d === 0) return "n/a";
  return `${((n / d) * 100).toFixed(1)}%`;
}
function pad(s: string, w: number): string {
  s = String(s);
  return s.length >= w ? s.slice(0, w) : s + " ".repeat(w - s.length);
}

interface WrongEntry {
  decision: string;
  id:       string;
  input:    string;
  expected: string;
  actual:   string;
  extra?:   string;
}
const wrong: WrongEntry[] = [];

function printConfusion(title: string, labels: string[], matrix: Record<string, Record<string, number>>) {
  console.log(`\n${bold(title)}  ${dim("(rows = expected, cols = predicted)")}`);
  const w = 9;
  console.log("  " + pad("exp\\pred", w) + labels.map((l) => pad(l, w)).join(""));
  for (const r of labels) {
    const row = labels.map((c) => {
      const v = matrix[r]?.[c] ?? 0;
      const cell = pad(String(v), w);
      return r === c && v > 0 ? green(cell) : v > 0 && r !== c ? red(cell) : cell;
    });
    console.log("  " + pad(r, w) + row.join(""));
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. CLASSIFICATION  (real Claude, 3× per fixture for consistency)
// ═════════════════════════════════════════════════════════════════════════════
async function runClassification(): Promise<{ accuracy: string; ran: boolean }> {
  console.log("\n" + hr("═"));
  console.log(bold("1. AI LEAD CLASSIFICATION") + dim("  — real Claude call, 3 runs each"));
  console.log(hr("═"));

  if (!process.env.ANTHROPIC_API_KEY) {
    console.log(red("\n  ANTHROPIC_API_KEY is not set — cannot measure real classification accuracy."));
    console.log(dim("  Run with:  npm run test:accuracy   (loads .env.local)\n"));
    return { accuracy: "skipped", ran: false };
  }

  // classifyLead transitively imports the env loader; import lazily so the
  // reachability section can run even if the AI module fails to load.
  let classifyLead: typeof import("../../src/ai/classifier").classifyLead;
  try {
    ({ classifyLead } = await import("../../src/ai/classifier"));
  } catch (err) {
    console.log(red(`\n  Failed to load classifier module: ${String(err)}\n`));
    return { accuracy: "error", ran: false };
  }

  const LABELS: Score[] = ["HOT", "WARM", "COLD"];
  const matrix: Record<string, Record<string, number>> = {};
  for (const r of LABELS) { matrix[r] = {}; for (const c of LABELS) matrix[r][c] = 0; }

  let correct = 0;
  let consistent = 0;
  let llmDead = 0;
  const inconsistencies: { id: string; runs: string[] }[] = [];

  console.log(dim(`\n  Running ${classificationFixtures.length} fixtures × 3 = ${classificationFixtures.length * 3} live calls…\n`));

  for (const fx of classificationFixtures) {
    // Per-fixture business context (cross-vertical fixtures); undefined → generic default.
    // No Offering rows for fixtures — knowledge is profile + empty catalog.
    const knowledge = fx.business
      ? resolveBusinessKnowledge({ business: fx.business }, [], "Test Business")
      : undefined;
    const results = await Promise.all(
      [0, 1, 2].map(() => classifyLead(fx.id, fx.transcript, fx.language as never, knowledge)),
    );
    const runs = results.map((r) => r.class.toUpperCase() as Score);
    if (results.every((r) => /LLM unavailable/i.test(r.reason))) llmDead++;

    // majority vote
    const counts: Record<string, number> = {};
    for (const c of runs) counts[c] = (counts[c] ?? 0) + 1;
    const predicted = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? runs[0]) as Score;
    const allEqual = runs.every((r) => r === runs[0]);

    if (allEqual) consistent++;
    else inconsistencies.push({ id: fx.id, runs });

    matrix[fx.expected][predicted] = (matrix[fx.expected][predicted] ?? 0) + 1;

    const ok = predicted === fx.expected;
    if (ok) correct++;
    else {
      wrong.push({
        decision: "classification",
        id: fx.id,
        input: fx.transcript.map((m) => `[${m.direction}] ${m.body}`).join("  "),
        expected: fx.expected,
        actual: predicted,
        extra: `runs=${runs.join("/")}  reason="${results[0].reason}"`,
      });
    }

    const mark = ok ? green("✓") : red("✗");
    const cons = allEqual ? "" : yellow(`  ⚠ inconsistent: ${runs.join("/")}`);
    console.log(`  ${mark} ${pad(fx.id, 26)} exp ${pad(fx.expected, 5)} got ${pad(predicted, 5)}${cons}`);
  }

  if (llmDead > 0) {
    console.log(red(`\n  ⚠ ${llmDead}/${classificationFixtures.length} fixtures returned "LLM unavailable" — the API call is failing; accuracy below is meaningless. Check ANTHROPIC_API_KEY / network.`));
  }

  printConfusion("Confusion matrix", LABELS, matrix);

  console.log(`\n  ${bold("Accuracy:")}     ${correct}/${classificationFixtures.length}  = ${bold(pct(correct, classificationFixtures.length))}`);
  console.log(`  ${bold("Consistency:")}  ${consistent}/${classificationFixtures.length} fixtures gave the SAME score across all 3 runs = ${pct(consistent, classificationFixtures.length)}`);
  if (inconsistencies.length) {
    console.log(yellow(`  Non-deterministic fixtures (${inconsistencies.length}):`));
    for (const i of inconsistencies) console.log(yellow(`    • ${pad(i.id, 26)} → ${i.runs.join(" / ")}`));
  }

  return { accuracy: pct(correct, classificationFixtures.length), ran: true };
}

// ═════════════════════════════════════════════════════════════════════════════
// 2. ROUTING  (real routeLead against a temporary seeded org)
// ═════════════════════════════════════════════════════════════════════════════
async function runRouting(): Promise<{ accuracy: string; ran: boolean; distribution?: string }> {
  console.log("\n" + hr("═"));
  console.log(bold("2. LEAD ROUTING") + dim("  — real routeLead, temp org seeded in your DB"));
  console.log(hr("═"));

  if (!process.env.DATABASE_URL) {
    console.log(red("\n  DATABASE_URL is not set — cannot run routing (needs the real DB).\n"));
    return { accuracy: "skipped", ran: false };
  }

  // Lazy imports: routeLead pulls the env loader + prisma singleton.
  let routeLead: typeof import("../../src/core/routing/routeLead").routeLead;
  let PrismaClient: typeof import("@prisma/client").PrismaClient;
  try {
    ({ routeLead } = await import("../../src/core/routing/routeLead"));
    ({ PrismaClient } = await import("@prisma/client"));
  } catch (err) {
    console.log(red(`\n  Failed to load routing module: ${String(err)}\n`));
    return { accuracy: "error", ran: false };
  }

  const prisma = new PrismaClient();
  const orgId = `acc-test-${Date.now()}`;
  const repIds: Record<RepLabel, string> = {} as Record<RepLabel, string>;
  let correct = 0;

  try {
    // ── Seed: org + 3 reps with strictly increasing createdAt (round-robin order)
    await prisma.organization.create({
      data: { id: orgId, name: "⚠ ACCURACY HARNESS — safe to delete", language: "HINGLISH" },
    });
    const base = Date.now() - 30 * 60_000;
    for (let i = 0; i < REPS.length; i++) {
      const u = await prisma.user.create({
        data: {
          orgId,
          clerkUserId: `acc_${orgId}_${i}`,
          email:       `${REPS[i].toLowerCase()}@accuracy.test`,
          name:        REPS[i],
          role:        "SALESPERSON",
          createdAt:   new Date(base + i * 60_000),
        },
        select: { id: true },
      });
      repIds[REPS[i]] = u.id;
    }
    const idToRep = new Map(Object.entries(repIds).map(([rep, id]) => [id, rep]));

    // Process strategy-by-strategy (org.config holds one strategy at a time)
    const strategies = Array.from(new Set(routingFixtures.map((f) => f.strategy)));
    console.log(dim(`\n  Seeded temp org ${orgId} with reps: ${REPS.join(", ")} (creation order)\n`));

    for (const strategy of strategies) {
      const routing =
        strategy === "BY_AREA"
          ? { strategy, areaRules: AREA_RULES.map((r) => ({ match: r.match, userId: repIds[r.rep] })) }
          : strategy === "BY_LEAD_TYPE"
          ? { strategy, typeRules: TYPE_RULES.map((r) => ({ keyword: r.keyword, userId: repIds[r.rep] })) }
          : { strategy };
      await prisma.organization.update({ where: { id: orgId }, data: { config: { routing } } });

      for (const fx of routingFixtures.filter((f) => f.strategy === strategy)) {
        const res = await routeLead({ id: `acc-lead-${fx.id}`, orgId, rawPayload: fx.rawPayload });
        const gotRep = res ? (idToRep.get(res.userId) ?? "(unknown id)") : "(null)";
        const ok = gotRep === fx.expectedRep;
        if (ok) correct++;
        else {
          wrong.push({
            decision: "routing",
            id: fx.id,
            input: `${fx.strategy}  payload=${JSON.stringify(fx.rawPayload)}`,
            expected: fx.expectedRep,
            actual: gotRep,
            extra: res ? `strategy used=${res.strategy}` : "routeLead returned null",
          });
        }
        const mark = ok ? green("✓") : red("✗");
        console.log(`  ${mark} ${pad(fx.id, 22)} ${pad(fx.strategy, 13)} exp ${pad(fx.expectedRep, 6)} got ${pad(gotRep, 8)}${res ? dim(" via " + res.strategy) : ""}`);
      }
    }

    console.log(`\n  ${bold("Accuracy:")} ${correct}/${routingFixtures.length} routed to the expected rep = ${bold(pct(correct, routingFixtures.length))}`);

    // ── Distribution: round-robin load balancing under REAL persisted leads ──
    console.log("\n" + dim("  Round-robin distribution (routes + persists real Lead rows, then checks spread):"));
    await prisma.organization.update({ where: { id: orgId }, data: { config: { routing: { strategy: "ROUND_ROBIN" } } } });
    await prisma.lead.deleteMany({ where: { orgId } }); // clean slate

    let evenOk = true;
    const tally: Record<string, number> = {};
    const base2 = Date.now();
    for (let i = 0; i < distributionTest.totalLeads; i++) {
      const dec = await routeLead({ id: `dist-${i}`, orgId, rawPayload: {} });
      if (!dec) { evenOk = false; break; }
      const rep = idToRep.get(dec.userId) ?? "(unknown)";
      tally[rep] = (tally[rep] ?? 0) + 1;
      // Persist the assignment so the NEXT routeLead call sees updated counts.
      await prisma.lead.create({ data: { orgId, assignedToId: dec.userId, assignedAt: new Date(base2 + i * 1000), rawPayload: {} } });
    }
    const counts = REPS.map((r) => tally[r] ?? 0);
    const spread = Math.max(...counts) - Math.min(...counts);
    evenOk = evenOk && spread <= 1;
    const spreadStr = REPS.map((r, i) => `${r}=${counts[i]}`).join("  ");
    console.log(`  ${evenOk ? green("✓") : red("✗")} ${distributionTest.totalLeads} leads → ${spreadStr}  ${dim(`(spread ${spread}, want ≤1)`)}`);
    if (!evenOk) wrong.push({ decision: "routing-distribution", id: "even-spread", input: `${distributionTest.totalLeads} round-robin leads`, expected: `each rep ≈ ${distributionTest.expectedPerRep} (spread ≤1)`, actual: spreadStr });

    // ── Least-loaded preference: a pre-loaded rep is skipped next ─────────────
    await prisma.lead.deleteMany({ where: { orgId } });
    const t0 = Date.now();
    for (let i = 0; i < leastLoadedTest.preAssignCount; i++) {
      await prisma.lead.create({ data: { orgId, assignedToId: repIds[leastLoadedTest.preAssignTo], assignedAt: new Date(t0 + i * 1000), rawPayload: {} } });
    }
    const llDec = await routeLead({ id: "least-loaded", orgId, rawPayload: {} });
    const llRep = llDec ? (idToRep.get(llDec.userId) ?? "(unknown)") : "(null)";
    const leastOk = llRep === leastLoadedTest.expectedNext;
    console.log(`  ${leastOk ? green("✓") : red("✗")} ${leastLoadedTest.preAssignCount} leads pre-assigned to ${leastLoadedTest.preAssignTo} → next went to ${llRep}  ${dim(`(want ${leastLoadedTest.expectedNext}, not ${leastLoadedTest.preAssignTo})`)}`);
    if (!leastOk) wrong.push({ decision: "routing-distribution", id: "least-loaded", input: `${leastLoadedTest.preAssignCount} leads pre-assigned to ${leastLoadedTest.preAssignTo}`, expected: leastLoadedTest.expectedNext, actual: llRep });

    const distribution = `even-spread ${evenOk ? "✓" : "✗"} / least-loaded ${leastOk ? "✓" : "✗"}`;
    return { accuracy: pct(correct, routingFixtures.length), ran: true, distribution };
  } finally {
    // ── Always clean up, even on error (leads reference users + org via FK) ──
    try {
      await prisma.lead.deleteMany({ where: { orgId } });
      await prisma.user.deleteMany({ where: { orgId } });
      await prisma.organization.delete({ where: { id: orgId } });
      console.log(dim(`\n  Cleaned up temp org ${orgId} (org + reps + leads)`));
    } catch (err) {
      console.log(red(`\n  ⚠ CLEANUP FAILED for ${orgId} — delete it manually: ${String(err)}`));
    }
    await prisma.$disconnect();
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// 3. REACHABILITY  (pure function — precision/recall on SUSPECT detection)
// ═════════════════════════════════════════════════════════════════════════════
function runReachability(): { accuracy: string; ran: boolean } {
  console.log("\n" + hr("═"));
  console.log(bold("3. REACHABILITY FLAGGING") + dim("  — pure checkReachability, no external calls"));
  console.log(hr("═") + "\n");

  const LABELS: Reach[] = ["VALID", "SUSPECT", "UNKNOWN"];
  const matrix: Record<string, Record<string, number>> = {};
  for (const r of LABELS) { matrix[r] = {}; for (const c of LABELS) matrix[r][c] = 0; }

  let correct = 0;
  let tp = 0, fp = 0, fn = 0; // positive class = SUSPECT

  for (const fx of reachabilityFixtures) {
    const r = checkReachability({ phone: fx.phone ?? null, email: fx.email ?? null });
    const predicted = r.status as Reach;
    matrix[fx.expected][predicted] = (matrix[fx.expected][predicted] ?? 0) + 1;

    const ok = predicted === fx.expected;
    if (ok) correct++;

    if (fx.expected === "SUSPECT" && predicted === "SUSPECT") tp++;
    if (fx.expected !== "SUSPECT" && predicted === "SUSPECT") fp++;
    if (fx.expected === "SUSPECT" && predicted !== "SUSPECT") fn++;

    if (!ok) {
      wrong.push({
        decision: "reachability",
        id: fx.id,
        input: `phone=${fx.phone ?? "—"} email=${fx.email ?? "—"}`,
        expected: fx.expected,
        actual: predicted,
        extra: r.reason,
      });
    }
    const mark = ok ? green("✓") : red("✗");
    console.log(`  ${mark} ${pad(fx.id, 28)} exp ${pad(fx.expected, 8)} got ${pad(predicted, 8)} ${dim(r.reason)}`);
  }

  printConfusion("Confusion matrix", LABELS, matrix);

  const precision = tp + fp === 0 ? "n/a" : pct(tp, tp + fp);
  const recall    = tp + fn === 0 ? "n/a" : pct(tp, tp + fn);
  console.log(`\n  ${bold("Accuracy:")}  ${correct}/${reachabilityFixtures.length} = ${bold(pct(correct, reachabilityFixtures.length))}`);
  console.log(`  ${bold("SUSPECT detection")} (fake/disposable):  precision ${bold(precision)} (TP=${tp} FP=${fp}),  recall ${bold(recall)} (TP=${tp} FN=${fn})`);

  return { accuracy: pct(correct, reachabilityFixtures.length), ran: true };
}

// ═════════════════════════════════════════════════════════════════════════════
// MAIN
// ═════════════════════════════════════════════════════════════════════════════
async function main() {
  console.log(bold("\nVELOLEAD — DECISION ACCURACY HARNESS"));
  console.log(dim("Measures classification / routing / reachability against human-labeled fixtures.\n"));

  const reach = runReachability();                 // pure, always runs
  const cls   = await runClassification();         // real Claude
  const route = await runRouting();                // real DB

  // ── Summary ────────────────────────────────────────────────────────────────
  console.log("\n" + hr("═"));
  console.log(bold("SUMMARY"));
  console.log(hr("═"));
  console.log(`  Classification : ${cls.ran   ? bold(cls.accuracy)   : yellow(cls.accuracy)}   (${classificationFixtures.length} fixtures × 3 runs)`);
  console.log(`  Routing        : ${route.ran ? bold(route.accuracy) : yellow(route.accuracy)}   (${routingFixtures.length} fixtures)`);
  const dist = (route as { distribution?: string }).distribution;
  if (dist) console.log(`  Routing (dist) : ${bold(dist)}   (round-robin spread + least-loaded)`);
  console.log(`  Reachability   : ${reach.ran ? bold(reach.accuracy) : yellow(reach.accuracy)}   (${reachabilityFixtures.length} fixtures)`);

  console.log("\n" + hr("─"));
  if (wrong.length === 0) {
    console.log(green(bold("  No failures — every fixture matched its expected outcome.")));
  } else {
    console.log(bold(`  FAILURES (${wrong.length}) — input / expected / actual:`));
    console.log(hr("─"));
    for (const w of wrong) {
      console.log(`\n  ${red("✗")} ${bold(`[${w.decision}] ${w.id}`)}`);
      console.log(`     input:    ${w.input}`);
      console.log(`     expected: ${green(w.expected)}    actual: ${red(w.actual)}`);
      if (w.extra) console.log(dim(`     detail:   ${w.extra}`));
    }
  }
  console.log("\n" + dim("  Note: classification 'failures' may reflect a debatable human label rather than a model error — inspect each.\n"));
}

main().catch((err) => {
  console.error(red("\nHarness crashed:"), err);
  process.exit(1);
});
