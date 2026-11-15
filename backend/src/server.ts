import "dotenv/config";
import { app } from "./app.js";
import { prisma } from "./lib/prisma.js";
import { startReminderScheduler } from "./services/reminderScheduler.js";
import { startPtmReminderScheduler } from "./services/ptmReminders.js";
import { startFaceScheduler } from "./services/faceScheduler.js";
import { assertProductionConfig } from "./lib/startupChecks.js";
import { checkEncryptionConfig } from "./lib/crypto.js";

assertProductionConfig();

// Face attendance was added after the original module catalog was seeded, so
// make sure its catalog row exists on every boot (idempotent). If the DB
// migration hasn't been applied yet this just logs — the app still starts.
prisma.module
  .upsert({
    where: { code: "FACE_ATTENDANCE" },
    update: {},
    create: {
      code: "FACE_ATTENDANCE",
      label: "Face Attendance",
      description: "Face verification for faculty and face-scan attendance for students (optional).",
    },
  })
  .catch((err) => console.warn("[startup] could not ensure FACE_ATTENDANCE module row:", err instanceof Error ? err.message : err));

{
  // In production assertProductionConfig() has already refused to boot on these; elsewhere just warn.
  const problems = checkEncryptionConfig();
  if (problems.length) console.warn(`[startup] ${problems.join("; ")} — face enrolment, MFA and WhatsApp secrets will fail or be insecure until fixed.`);
}

const port = Number(process.env.PORT ?? 4000);

const server = app.listen(port, () => {
  console.log(`tutorgo-backend listening on http://127.0.0.1:${port}`);
  // Started here rather than in app.ts so importing the app (tests, scripts)
  // never kicks off background work.
  startReminderScheduler();
  startPtmReminderScheduler();
  startFaceScheduler();
});

// Render (and most PaaS hosts) sends SIGTERM before killing a container on
// every deploy or scale-down — without handling it, in-flight requests get
// severed mid-response instead of finishing. `server.close()` stops accepting
// new connections but lets existing ones complete; only once that's done (or
// the 10s safety net fires) do we close the DB pool and actually exit.
function shutdown(signal: string) {
  console.log(`${signal} received — closing server gracefully...`);
  server.close(async (err) => {
    if (err) console.error("Error while closing server:", err);
    try {
      await prisma.$disconnect();
    } catch (disconnectErr) {
      console.error("Error while disconnecting Prisma:", disconnectErr);
    }
    process.exit(err ? 1 : 0);
  });

  // Safety net: a stuck connection (e.g. an open SSE stream) must not hang
  // the process forever and block the host from ever completing the deploy.
  setTimeout(() => {
    console.error("Graceful shutdown timed out — forcing exit");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
