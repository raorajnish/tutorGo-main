import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { analysisRange, precedingRange, analysisPercent, combineMetrics, emptyMetrics, buildAnalysisReport, analysisCsv } from "../src/services/analysis.js";

test("calendar windows are inclusive, validated, and have equal-length comparison periods", () => {
  const range=analysisRange("2026-07-01","2026-07-31");
  const previous=precedingRange(range);
  assert.equal(previous.from.toISOString().slice(0,10),"2026-05-31");
  assert.equal(previous.to.toISOString().slice(0,10),"2026-06-30");
  assert.throws(()=>analysisRange("2026-02-30","2026-03-01"));
  assert.throws(()=>analysisRange("2026-08-01","2026-07-31"));
  assert.throws(()=>analysisRange("2020-01-01","2026-07-31"));
  assert.throws(()=>analysisRange("bad","2026-07-31"));
});

test("organization rates are weighted and cash arithmetic preserves cents",()=>{
  const a={...emptyMetrics(),attendancePresent:8,attendanceTotal:10,collections:"0.10",expenses:"0.05",testAttempts:1,testPercentSum:80,assessedAttempts:1,passedAttempts:1};
  const b={...emptyMetrics(),attendancePresent:27,attendanceTotal:90,collections:"0.20",payrollPaid:"0.10",testAttempts:9,testPercentSum:270,assessedAttempts:0,passedAttempts:0};
  const totals=combineMetrics([a,b]);
  assert.equal(totals.attendanceRate,35);
  assert.equal(totals.testAverage,35);
  assert.equal(totals.passRate,100);
  assert.equal(totals.collections,"0.30");
  assert.equal(totals.netCash,"0.15");
  assert.equal(combineMetrics([a,b],true).netCash,null);
  assert.equal(combineMetrics([]).attendanceRate,null);
  assert.equal(analysisPercent(0,0),null);
});

test("empty organizations produce complete zero-filled reports and CSV definitions",async()=>{
  const report=await buildAnalysisReport([],analysisRange("2026-07-01","2026-08-31"));
  assert.equal(report.branches.length,0);
  assert.equal(report.trend.length,2);
  assert.equal(report.totals.collections,"0.00");
  assert.equal(report.funnel.totals.conversionRate,null);
  const csv=analysisCsv(report);
  assert.match(csv,/Current snapshot date/);
  assert.match(csv,/2026-07/);
  assert.match(csv,/Definition/);
  assert.match(csv,/Funnel source,WALK_IN,lost,0/);
  assert.doesNotMatch(csv,/Previous equal-length period,activeStudents/);
  assert.doesNotMatch(csv,/Previous equal-length period,overdueFees/);
});
