/**
 * The export is the answer to "what happens to my data if you disappear?", so
 * it has to be correct on the boring details — and safe on one that is not
 * boring at all: lead names arrive from public website forms, and a CSV opened
 * in Excel will execute a cell that starts with "=".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  csvCell, istStamp, responseTime, buildLeadsCsv, csvFilename, CSV_HEADERS,
  type ExportableLead,
} from "../src/core/leads/leadsCsv";

// ── Formula injection ────────────────────────────────────────────────────────

test("a name that is a spreadsheet formula is neutralised, not executed", () => {
  // A real attack: submit this through a customer's public website form, wait
  // for the agency to open their export in Excel.
  assert.equal(csvCell('=HYPERLINK("http://evil.example","Click")'),
    `"'=HYPERLINK(""http://evil.example"",""Click"")"`);
});

test("every formula-trigger character is covered, not just equals", () => {
  for (const ch of ["=", "+", "-", "@"]) {
    assert.equal(csvCell(`${ch}cmd`), `'${ch}cmd`, `${ch} must be neutralised`);
  }
});

test("a leading tab or carriage return cannot smuggle a formula past the check", () => {
  assert.ok(csvCell("\t=1+1").startsWith(`"'`));
  assert.ok(csvCell("\r=1+1").startsWith(`"'`));
});

test("an ordinary name is left completely alone", () => {
  assert.equal(csvCell("Priya Sharma"), "Priya Sharma");
  assert.equal(csvCell("प्रिया शर्मा"), "प्रिया शर्मा");
});

test("a minus sign inside a value is not a formula and is not touched", () => {
  assert.equal(csvCell("Flat A-204"), "Flat A-204");
});

// ── Quoting ──────────────────────────────────────────────────────────────────

test("a comma in a name does not shift every later column", () => {
  assert.equal(csvCell("Sharma, Priya"), '"Sharma, Priya"');
});

test("a quote inside a value is doubled, per RFC 4180", () => {
  assert.equal(csvCell('Ravi "Bunty" Kumar'), '"Ravi ""Bunty"" Kumar"');
});

test("a newline inside a value stays inside its cell", () => {
  assert.equal(csvCell("line one\nline two"), '"line one\nline two"');
});

test("null and undefined become empty cells, never the text 'null'", () => {
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(undefined), "");
});

// ── Dates and durations ──────────────────────────────────────────────────────

test("timestamps are IST, matching every other date the customer is shown", () => {
  // 2026-09-05T12:00:00Z is 17:30 IST the same day.
  assert.equal(istStamp(new Date("2026-09-05T12:00:00Z")), "2026-09-05 17:30");
});

test("a UTC instant late in the day rolls to the NEXT date in IST", () => {
  // 20:00 UTC on the 5th is 01:30 IST on the 6th — the case a UTC export gets wrong.
  assert.equal(istStamp(new Date("2026-09-05T20:00:00Z")), "2026-09-06 01:30");
});

test("a missing date is blank, not 1970", () => {
  assert.equal(istStamp(null), "");
});

test("response time reads as a duration at every scale", () => {
  const t0 = new Date("2026-09-05T10:00:00Z");
  const at = (s: number) => new Date(t0.getTime() + s * 1000);
  assert.equal(responseTime(t0, at(42)),   "42s");
  assert.equal(responseTime(t0, at(90)),   "1m 30s");
  assert.equal(responseTime(t0, at(3700)), "1h 1m");
  assert.equal(responseTime(t0, null),     "");
});

test("a first reply recorded before capture reads as 0s, never negative", () => {
  const t0 = new Date("2026-09-05T10:00:00Z");
  assert.equal(responseTime(t0, new Date(t0.getTime() - 5000)), "0s");
});

// ── Whole file ───────────────────────────────────────────────────────────────

const lead = (over: Partial<ExportableLead> = {}): ExportableLead => ({
  createdAt:          new Date("2026-09-05T10:00:00Z"),
  name:               "Priya Sharma",
  phone:              "+919876543210",
  email:              null,
  status:             "QUALIFIED",
  score:              "HOT",
  reachabilityStatus: "VALID",
  firstResponseAt:    new Date("2026-09-05T10:00:41Z"),
  qualifiedAt:        new Date("2026-09-05T10:04:00Z"),
  source:             { name: "Website Form", type: "WEBSITE_FORM" },
  assignedTo:         { name: "Ravi", email: "ravi@example.com" },
  ...over,
});

test("the file opens with a UTF-8 BOM so Excel renders Hindi names correctly", () => {
  // Without this every Devanagari name opens as mojibake on Windows Excel —
  // the customer's first look at their own data.
  assert.ok(buildLeadsCsv([]).startsWith("﻿"));
});

test("a header row is written even when there are no leads", () => {
  const out = buildLeadsCsv([]);
  assert.ok(out.includes(CSV_HEADERS.join(",")));
});

test("every row has exactly as many columns as there are headers", () => {
  const out  = buildLeadsCsv([lead(), lead({ name: "Sharma, Priya", source: null, assignedTo: null })]);
  const rows = out.replace(/^﻿/, "").trimEnd().split("\r\n");
  assert.equal(rows.length, 3); // header + 2

  // Count only the commas OUTSIDE quotes — the quoted comma must not count.
  const columns = (line: string) => {
    let n = 1, inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') inQuotes = !inQuotes;
      else if (c === "," && !inQuotes) n++;
    }
    return n;
  };
  for (const r of rows) assert.equal(columns(r), CSV_HEADERS.length);
});

test("a source with no name falls back to its type rather than a blank column", () => {
  const out = buildLeadsCsv([lead({ source: { name: null, type: "INDIAMART" } })]);
  assert.ok(out.includes("INDIAMART"));
});

test("an unassigned lead exports blank, not 'null'", () => {
  const out = buildLeadsCsv([lead({ assignedTo: null })]);
  assert.ok(!/null/.test(out));
});

test("rows are CRLF-terminated, which is what spreadsheet software expects", () => {
  assert.ok(buildLeadsCsv([lead()]).endsWith("\r\n"));
});

// ── Filename ─────────────────────────────────────────────────────────────────

test("the filename carries the business name and the IST date", () => {
  const name = csvFilename("Sharma Modular Kitchens", new Date("2026-09-05T12:00:00Z"));
  assert.equal(name, "velolead-leads-sharma-modular-kitchens-2026-09-05.csv");
});

test("a business name cannot escape the filename or the directory", () => {
  const name = csvFilename('../../etc/passwd "; rm -rf /', new Date("2026-09-05T12:00:00Z"));
  assert.ok(!name.includes("/") && !name.includes('"') && !name.includes(".."));
  assert.ok(name.endsWith(".csv"));
});

test("a business name with no usable characters still yields a valid filename", () => {
  const name = csvFilename("🙂🙂🙂", new Date("2026-09-05T12:00:00Z"));
  assert.equal(name, "velolead-leads-leads-2026-09-05.csv");
});
