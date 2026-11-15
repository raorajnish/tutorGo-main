import fs from "node:fs";
import sharp from "sharp";
import { app } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { analyzeFace } from "../src/face/engine.js";
import { runLectureSweep } from "../src/services/faceScheduler.js";
import { todayDateOnly } from "../src/lib/dateOnly.js";
import { toTimeDate } from "../src/lib/lectureShared.js";

const S = "/tmp/claude-1118601114/-home-rajnish-Downloads-tutorGO-main/6f9f3a3f-8b89-40f2-b395-1a3825042fbc/scratchpad";
const server = app.listen(0);
const base = "http://127.0.0.1:" + (server.address() as any).port + "/api";
let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => { cond ? pass++ : fail++; console.log((cond ? "  PASS " : "  FAIL ") + name + (cond ? "" : "  -> " + JSON.stringify(extra))); };

async function call(method: string, path: string, token?: string, body?: any, headers: Record<string,string> = {}) {
  const h: Record<string,string> = { ...headers };
  if (token) h.Authorization = "Bearer " + token;
  let b: any = body;
  if (body && !(body instanceof FormData)) { h["Content-Type"] = "application/json"; b = JSON.stringify(body); }
  const r = await fetch(base + path, { method, headers: h, body: b });
  const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
}
async function login(email: string, password = "DemoPass@123") {
  const r = await call("POST", "/auth/login", undefined, { email, password });
  if (!r.json?.token) throw new Error("login failed " + email + " " + r.text);
  return r.json.token as string;
}

// --- frames: open-eye variants + painted-closed variants -------------------
async function burst(file: string, withBlink: boolean) {
  const src = fs.readFileSync(file);
  const f = await analyzeFace(src);
  const [re, le] = f.detection.landmarks;
  const sk = await sharp(src).extract({ left: Math.max(0, Math.round(le.x - 6)), top: Math.round(le.y + 22), width: 12, height: 6 }).stats();
  const [r, g, b] = sk.channels.map((c) => Math.round(c.mean));
  const w = Math.max(30, Math.round(f.detection.box.w * 0.28)), h = Math.round(w * 0.42);
  const patch = (p: { x: number; y: number }) => ({ input: { create: { width: w, height: h, channels: 3 as const, background: { r, g, b } } }, left: Math.round(p.x - w / 2), top: Math.round(p.y - h / 2) });
  const frames: Buffer[] = [];
  for (let i = 0; i < 14; i++) {
    const closed = withBlink && (i === 6 || i === 7);
    let img = sharp(src).modulate({ brightness: 0.97 + (i % 3) * 0.02 });
    if (closed) img = sharp(await sharp(src).composite([patch(re), patch(le)]).toBuffer());
    frames.push(await img.jpeg({ quality: 70 }).toBuffer());
  }
  return frames;
}
function form(fields: Record<string,string>, frames: Buffer[] = []) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  frames.forEach((b, i) => f.append("frames", new Blob([b], { type: "image/jpeg" }), "f" + i + ".jpg"));
  return f;
}

(async () => {
  const LENA = S + "/lena.jpg", MESSI = S + "/ab.jpg";
  const inst = await prisma.institute.findFirstOrThrow({ where: { code: "DEMO01" } });
  const faculty = await prisma.user.findFirstOrThrow({ where: { email: "faculty@demo.com" } });
  const sa = await prisma.user.findFirstOrThrow({ where: { role: "SUPERADMIN" } });
  await prisma.instituteModule.updateMany({ where: { instituteId: inst.id, module: { code: "FACE_ATTENDANCE" } }, data: { isActive: false } });
  console.log("institute", inst.id, "faculty", faculty.id, "superadmin", sa.email);

  console.log("\n[1] Module gating + SuperAdmin tuning");
  const adminTok = await login("admin@demo.com");
  let r = await call("GET", "/face/config", adminTok);
  ok("module OFF -> admin gets 403 MODULE_DISABLED", r.status === 403 && r.json?.error?.code === "MODULE_DISABLED", r);
  const saTok = await login(sa.email, "ChangeMe@2026");
  r = await call("POST", "/platform/institutes/" + inst.id + "/toggle-module", saTok, { moduleCode: "FACE_ATTENDANCE", isActive: true });
  ok("SuperAdmin enables module", r.status === 200, r);
  r = await call("PUT", "/platform/institutes/" + inst.id + "/face-settings", saTok, { threshold: 0.363, detectScore: 0.9 });
  ok("SuperAdmin sets thresholds", r.status === 200 && r.json?.threshold === 0.363, r);
  r = await call("GET", "/face/config", adminTok);
  ok("admin sees config WITHOUT thresholds", r.status === 200 && r.json.threshold === undefined && r.json.detectScore === undefined, r.json);
  r = await call("PUT", "/face/config", adminTok, { facultyVerifyEnabled: true, studentFaceEnabled: true, kioskEnabled: true, threshold: 0.1 });
  ok("admin cannot change threshold (ignored)", r.status === 200 && (await prisma.faceAttendanceConfig.findUniqueOrThrow({ where: { instituteId: inst.id } })).threshold === 0.363);
  const studTok = await login("student@demo.com");
  r = await call("GET", "/face/config", studTok);
  ok("STUDENT role blocked from /face", r.status === 403, r.status);

  console.log("\n[2] Enrollment: blink, consent, duplicate");
  const student = await prisma.student.findFirstOrThrow({ where: { instituteId: inst.id, isActive: true } });
  const noBlink = await burst(LENA, false);
  r = await call("POST", "/face/enroll", adminTok, form({ subject: "FACULTY", personId: faculty.id, consent: "true", consentGivenBy: "SELF" }, noBlink));
  ok("no blink -> 422 FACE_LIVENESS_FAILED", r.status === 422 && r.json?.error?.code === "FACE_LIVENESS_FAILED", r);
  const lenaBlink = await burst(LENA, true);
  r = await call("POST", "/face/enroll", adminTok, form({ subject: "FACULTY", personId: faculty.id, consent: "true", consentGivenBy: "SELF" }, lenaBlink));
  ok("faculty enrolled with blink", r.status === 201 && r.json.templates >= 3, r);
  ok("consent row stored", (await prisma.faceConsent.count({ where: { userId: faculty.id, withdrawnAt: null } })) === 1);
  ok("templates stored encrypted (not raw floats)", (await prisma.faceTemplate.findFirstOrThrow({ where: { userId: faculty.id } })).embedding.length > 100);
  r = await call("POST", "/face/enroll", adminTok, form({ subject: "STUDENT", personId: student.id, consent: "true", consentGivenBy: "SELF" }, lenaBlink));
  ok("minor/unknown-age student: SELF consent rejected", r.status === 400, r);
  r = await call("POST", "/face/enroll", adminTok, form({ subject: "STUDENT", personId: student.id, consent: "true", consentGivenBy: "PARENT" }, lenaBlink));
  ok("parent consent requires guardian name", r.status === 400, r);
  r = await call("POST", "/face/enroll", adminTok, form({ subject: "STUDENT", personId: student.id, consent: "true", consentGivenBy: "PARENT", guardianName: "Mr Parent" }, lenaBlink));
  ok("same face under another person -> 409 FACE_DUPLICATE", r.status === 409 && r.json?.error?.code === "FACE_DUPLICATE", r);
  const messiBlink = await burst(MESSI, true);
  r = await call("POST", "/face/enroll", adminTok, form({ subject: "STUDENT", personId: student.id, consent: "true", consentGivenBy: "PARENT", guardianName: "Mr Parent" }, messiBlink));
  ok("student enrolled (parent consent)", r.status === 201, r);
  const cons = await prisma.faceConsent.findFirst({ where: { studentId: student.id } });
  ok("guardian recorded", cons?.guardianName === "Mr Parent" && cons.givenBy === "PARENT", cons);
  r = await call("GET", "/face/people?subject=STUDENT", adminTok);
  ok("people list shows student registered", r.json?.some((p: any) => p.id === student.id && p.templates > 0), r.json);

  console.log("\n[3] Faculty verification gate");
  const facTok = await login("faculty@demo.com");
  const batch = await prisma.studentBatch.findFirstOrThrow({ where: { studentId: student.id, leftAt: null } });
  const subject = (await prisma.subject.findFirst({ where: { instituteId: inst.id } }))!;
  const today = todayDateOnly();
  const ist = new Date(Date.now() + 5.5 * 3600e3); const nowMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const hhmm = (m: number) => { m = Math.max(0, Math.min(1439, m)); return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
  const mkLecture = (startOff: number, endOff: number) => prisma.lecture.create({ data: { instituteId: inst.id, batchId: batch.batchId, subjectId: subject.id, facultyId: faculty.id, date: today, startTime: toTimeDate(hhmm(nowMin + startOff)), endTime: toTimeDate(hhmm(nowMin + endOff)) } });
  const lec = await mkLecture(-5, 40);
  r = await call("POST", "/attendance/lectures/" + lec.id + "/mark", facTok, { records: [{ studentId: student.id, status: "PRESENT" }] });
  ok("mark WITHOUT face token -> 403 FACE_VERIFICATION_REQUIRED", r.status === 403 && r.json?.error?.code === "FACE_VERIFICATION_REQUIRED", r);
  r = await call("GET", "/face/me", facTok);
  ok("/face/me: required + enrolled", r.json?.required === true && r.json?.enrolled === true, r.json);
  const ch = await call("POST", "/face/challenge", facTok);
  ok("challenge issued", !!ch.json?.token, ch);
  const lenaBlink2 = await burst(LENA, true);
  r = await call("POST", "/face/verify", facTok, form({ lectureId: lec.id, challenge: ch.json.token }, await burst(LENA, false)));
  ok("verify without blink -> FACE_LIVENESS_FAILED", r.status === 422 && r.json?.error?.code === "FACE_LIVENESS_FAILED", r);
  r = await call("POST", "/face/verify", facTok, form({ lectureId: lec.id, challenge: ch.json.token }, await burst(MESSI, true)));
  ok("verify with WRONG person's face -> rejected", r.status === 422, r);
  r = await call("POST", "/face/verify", facTok, form({ lectureId: lec.id, challenge: ch.json.token }, lenaBlink2));
  ok("verify with own face + blink -> token", r.status === 200 && !!r.json?.faceToken, r);
  const faceToken = r.json?.faceToken;
  r = await call("POST", "/attendance/lectures/" + lec.id + "/mark", facTok, { records: [{ studentId: student.id, status: "PRESENT" }] }, { "x-face-token": faceToken });
  ok("mark WITH face token -> 204", r.status === 204, r);
  const rec = await prisma.attendanceRecord.findFirstOrThrow({ where: { lectureId: lec.id, studentId: student.id } });
  ok("record stamped FACULTY_FACE with score", rec.method === "FACULTY_FACE" && (rec.faceScore ?? 0) > 0.36, rec);
  r = await call("GET", "/attendance/lectures?date=" + today.toISOString().slice(0, 10), facTok);
  ok("lecture list carries faceVerification", r.json?.find((l: any) => l.id === lec.id)?.faceVerification?.result === "PASSED", r.json?.find?.((l: any) => l.id === lec.id));
  const adminMark = await call("POST", "/attendance/lectures/" + lec.id + "/mark", adminTok, { records: [{ studentId: student.id, status: "PRESENT" }] });
  ok("admin marking is NOT gated", adminMark.status === 204, adminMark);

  console.log("\n[4] Kiosk");
  r = await call("POST", "/face/devices", adminTok, { name: "Front", mode: "BOTH", pin: "123" });
  ok("device needs 4-8 digit PIN", r.status === 400, r.status);
  r = await call("POST", "/face/devices", adminTok, { name: "Front", mode: "BOTH", pin: "4821" });
  ok("device created with pairing code", r.status === 201 && !!r.json.pairingCode, r);
  const code = r.json.pairingCode;
  r = await call("POST", "/face/kiosk/pair", undefined, { code });
  ok("device pairs", r.status === 200 && !!r.json.deviceToken, r);
  const dev = r.json.deviceToken; const D = { Authorization: "Device " + dev };
  const kscan = async (file: string) => { const f = new FormData(); f.append("frame", new Blob([fs.readFileSync(file)], { type: "image/jpeg" }), "f.jpg"); const x = await fetch(base + "/face/kiosk/scan", { method: "POST", headers: D, body: f }); return x.json() as any; };
  // fresh lecture with NO existing record so the scan marks it
  const lec2 = await mkLecture(-3, 50);
  let s = await kscan(MESSI);
  ok("student scan -> MARKED", s.status === "MARKED", s);
  s = await kscan(MESSI);
  ok("second scan -> ALREADY", s.status === "ALREADY", s);
  const krec = await prisma.attendanceRecord.findFirst({ where: { lectureId: lec2.id, studentId: student.id } });
  ok("record is KIOSK_FACE with device id", krec?.method === "KIOSK_FACE" && !!krec.faceDeviceId, krec);
  s = await kscan(LENA);
  ok("faculty scan -> FACULTY", s.status === "FACULTY", s);
  ok("no PIN yet unpair guard: wrong PIN rejected", (await fetch(base + "/face/kiosk/unpair", { method: "POST", headers: { ...D, "Content-Type": "application/json" }, body: JSON.stringify({ pin: "0000" }) })).status === 403);
  ok("correct PIN verifies", (await fetch(base + "/face/kiosk/verify-pin", { method: "POST", headers: { ...D, "Content-Type": "application/json" }, body: JSON.stringify({ pin: "4821" }) })).status === 200);

  console.log("\n[5] Faculty save must keep kiosk provenance");
  const f2 = await call("POST", "/face/verify", facTok, form({ lectureId: lec2.id, challenge: (await call("POST", "/face/challenge", facTok)).json.token }, await burst(LENA, true)));
  const mk = await call("POST", "/attendance/lectures/" + lec2.id + "/mark", facTok, { records: [{ studentId: student.id, status: krec!.status }] }, { "x-face-token": f2.json.faceToken });
  const after = await prisma.attendanceRecord.findFirstOrThrow({ where: { lectureId: lec2.id, studentId: student.id } });
  ok("unchanged kiosk record keeps method + score, gains confirmer", mk.status === 204 && after.method === "KIOSK_FACE" && after.faceScore === krec!.faceScore && after.markedById === faculty.id, after);

  console.log("\n[6] Auto-absent sweep");
  const lec3 = await mkLecture(-60, -30);
  await prisma.attendanceRecord.create({ data: { lectureId: lec3.id, studentId: student.id, status: "PRESENT", method: "KIOSK_FACE", faceScore: 0.8 } });
  const roster3 = (await prisma.studentBatch.count({ where: { batchId: batch.batchId, leftAt: null } }));
  const sw = await runLectureSweep();
  const abs = await prisma.attendanceRecord.count({ where: { lectureId: lec3.id, method: "AUTO_ABSENT" } });
  ok("sweep closed lecture and marked unscanned ABSENT", sw.closed >= 1 && (roster3 <= 1 || abs >= 1), { sw, abs, roster3 });
  const sw2 = await runLectureSweep();
  ok("sweep is idempotent", (await prisma.attendanceRecord.count({ where: { lectureId: lec3.id, method: "AUTO_ABSENT" } })) === abs && sw2.absentMarked === 0);
  const lec4 = await mkLecture(-60, -30);
  await runLectureSweep();
  ok("lecture with NO kiosk scans is not auto-absented", (await prisma.attendanceRecord.count({ where: { lectureId: lec4.id } })) === 0);

  console.log("\n[7] Reports, export, erase, alerts");
  r = await call("GET", "/face/report?days=30", adminTok);
  ok("report works", r.status === 200 && r.json.coverage.enrolledStudents >= 1 && r.json.kiosk.marks >= 1, r);
  r = await call("GET", "/platform/face-usage", saTok);
  ok("platform usage works", r.status === 200 && r.json.institutes.length >= 1 && r.json.totals.kioskMarks >= 1, r);
  r = await call("GET", "/face/person/STUDENT/" + student.id + "/export", adminTok);
  ok("export returns metadata, no embeddings", r.status === 200 && !r.text.includes("embedding") && r.json.storedFaceSignatures.length >= 3, r.text.slice(0, 200));
  r = await call("DELETE", "/face/person/STUDENT/" + student.id + "/data", adminTok);
  ok("erase -> 204", r.status === 204, r);
  ok("templates gone + consent withdrawn + scores cleared", (await prisma.faceTemplate.count({ where: { studentId: student.id } })) === 0 && (await prisma.faceConsent.count({ where: { studentId: student.id, withdrawnAt: null } })) === 0 && (await prisma.attendanceRecord.count({ where: { studentId: student.id, faceScore: { not: null } } })) === 0);
  s = await kscan(MESSI);
  ok("erased student no longer recognised", s.status === "UNKNOWN" || s.status === "NO_LECTURE", s);
  s = await kscan(MESSI);
  ok("unknown scan logged for audit", (await prisma.faceCheck.count({ where: { instituteId: inst.id, reason: "unrecognised face at kiosk" } })) >= 1);

  console.log("\n[8] Unenrolled faculty alert + block");
  await call("DELETE", "/face/person/FACULTY/" + faculty.id + "/data", adminTok);
  const lec5 = await mkLecture(-5, 40);
  r = await call("POST", "/face/verify", facTok, form({ lectureId: lec5.id }));
  ok("unenrolled faculty: logged pass (policy allows)", r.status === 200 && !!r.json.faceToken && r.json.enrolled === false, r);
  await new Promise((x) => setTimeout(x, 300));
  ok("admins notified", (await prisma.notification.count({ where: { type: "FACE_FACULTY_UNENROLLED" } })) >= 1);
  await call("PUT", "/face/config", adminTok, { blockUnenrolled: true });
  r = await call("POST", "/face/verify", facTok, form({ lectureId: lec5.id }));
  ok("blockUnenrolled -> 403 FACE_NOT_ENROLLED", r.status === 403 && r.json?.error?.code === "FACE_NOT_ENROLLED", r);

  console.log("\n[9] Faculty self-registration");
  r = await call("POST", "/face/enroll", facTok, form({ subject: "FACULTY", personId: faculty.id, consent: "true", consentGivenBy: "SELF" }, await burst(LENA, true)));
  ok("self-enrol blocked while setting is off", r.status === 403, r);
  await call("PUT", "/face/config", adminTok, { facultySelfEnroll: true });
  r = await call("POST", "/face/enroll", facTok, form({ subject: "FACULTY", personId: faculty.id, consent: "true", consentGivenBy: "SELF" }, await burst(LENA, true)));
  ok("self-enrol allowed when on", r.status === 201, r);
  r = await call("POST", "/face/enroll", facTok, form({ subject: "FACULTY", personId: faculty.id, consent: "true", consentGivenBy: "SELF" }, await burst(LENA, true)));
  ok("self RE-enrol blocked (admin only)", r.status === 403, r);

  console.log("\nRESULT: " + pass + " passed, " + fail + " failed");
  server.close(); await prisma.$disconnect(); process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error("CRASH", e); server.close(); process.exit(2); });
