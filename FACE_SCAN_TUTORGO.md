# Face Scan System: tutorGO (current architecture)

Audience: engineers working on tutorGO's face attendance, and anyone comparing it with `facescan.md` (the Bagbee design it was reviewed against).
Status: reflects the code after the liveness / review / encryption hardening pass.

---

## 1. What it does

Two uses, both optional per institute (SuperAdmin enables the `FACE_ATTENDANCE` module; the institute then switches features on in `FaceAttendanceConfig`):

1. **Faculty verification.** Before a faculty member can save a lecture's attendance, they scan their face in the browser. The server issues a short-lived `faceToken` that `faceGate` checks.
2. **Student kiosk attendance.** A paired wall/desk device recognises students and marks them present or late for the lecture running now. Faculty can also check in at a kiosk.

**No video is recorded or stored.** The browser takes still JPEG snapshots from the camera stream (480px wide) and uploads them as separate images. The server analyses them and discards them. What is kept: encrypted face signatures (embeddings), and one small review photo while an enrolment is awaiting approval (deleted when an admin decides).

The browser is never trusted to say who someone is: detection, recognition and liveness checks all run on the server.

## 2. Components

| Layer | File | Responsibility |
|---|---|---|
| Camera | `frontend/src/components/face/FaceCamera.tsx` | `getUserMedia`, `snapshot()` and timed `burst()` of stills |
| Faculty verify UI | `FaceVerifyModal.tsx` | Gets a challenge, shows the instruction, uploads a 36-frame burst |
| Enrol UI | `FaceEnrollModal.tsx` | Consent, challenge, burst, shows PENDING or APPROVED result |
| Review UI | `PendingApprovals.tsx` (in Settings → Face attendance) | Compare capture with photo on file, approve or reject |
| Kiosk UI | `frontend/src/app/kiosk/page.tsx` | Two-stage scan loop (section 5) |
| Routes | `backend/src/routes/face.ts` | Kiosk, enrol, review, verify, devices, report, export/erase |
| Engine | `backend/src/face/engine.ts` | YuNet detect + SFace embed via `onnxruntime-node` and `sharp` |
| Liveness and scoring | `backend/src/face/liveness.ts` | Pure rules: actions, blink, head turn, median decision |
| Service | `backend/src/face/service.ts` | Challenges, template cache, 1:N identify, face token, admin alerts |
| Crypto | `backend/src/lib/crypto.ts` | AES-256-GCM with purpose binding and key rotation |
| Background | `backend/src/services/faceScheduler.ts` | Auto-absent sweep, retention, stale-pending purge |
| Models | `backend/models/yunet.onnx`, `sface.onnx` | Fetched by `npm run models:download` |

## 3. Recognition pipeline (per frame)

```
JPEG -> sharp: rotate (EXIF), cap longest side at 640, RGB
     -> YuNet: faces (score >= detectScore, default 0.9), NMS, sorted LARGEST first
     -> reject NO_FACE / MULTIPLE_FACES (2nd face > 35% of the largest's area)
     -> align to 112x112 with the 5 landmarks (similarity transform)
     -> quality: size >= 90px, brightness 55..215, sharpness, yaw, pitch, eyeOpen
     -> SFace: 128-d embedding, L2-normalised
```

Matching uses cosine similarity. Threshold `0.363` (the published SFace default; per-institute, SuperAdmin-only). Model version is stored on every template; templates from another model version are ignored and the person shows as "needs re-registration".

**Largest face wins.** The subject is the face closest to the camera, not the one the detector is most confident about.

## 4. Liveness: random, single-use challenge

`liveness.ts` defines three actions: `BLINK`, `TURN_LEFT`, `TURN_RIGHT` (the subject's own left/right).

1. Client asks `POST /face/challenge` (or the kiosk gets one from `/kiosk/scan`).
2. Server picks the action at random and stores a `FaceChallenge` row: unguessable 48-hex id, `purpose` (ENROLL / VERIFY / KIOSK), `holderId` (user or device), optional `scope`, 2-minute expiry.
3. Client shows the instruction and uploads a burst with the challenge id.
4. Server **consumes the challenge atomically** (`UPDATE ... WHERE usedAt IS NULL AND expiresAt > now`). It is spent whether or not the frames pass, so a failed attempt needs a new random action. A recording cannot be replayed until it passes.
5. The frames must actually perform the action: blink = a closed frame between open ones; turn = at least 2 frames clearly turned the requested way, at least 2 frontal frames, requested side beats the other.

| Where | Enforced |
|---|---|
| Enrolment | Always, regardless of `requireLiveness` |
| Faculty verify | When `requireLiveness` is on (default on) |
| Kiosk | Always |

Challenges are bound to who asked: enrolment to `SUBJECT:personId` and the requesting user; kiosk to the device and the person recognised in stage 1.

**Limits (honest).** These are geometry and contrast heuristics over stills (YuNet has no eyelid landmarks). The random action defeats pre-recorded replays that cannot know what will be asked. It does not stop a live attacker who controls the video feed, or a skilled photo-swap. It is defence in depth, not a certified anti-spoofing product.

## 5. Flows

### 5.1 Enrolment (with review)

```
Admin / reception / faculty -> POST /face/challenge {ENROLL, subject, personId}
                            -> capture 36-frame burst following the instruction
                            -> POST /face/enroll (frames, consent, challenge)
Server: storage ready? consent rules (guardian if under 18) -> analyse frames (>=5 usable)
        -> consume challenge + verify action -> keep sharp, front-facing, eyes-open frames (3..5)
        -> consistency: each frame's median similarity to the others >= threshold
        -> duplicate check against every APPROVED and PENDING face in the institute
        -> transaction: replace old templates/enrolment, create FaceEnrollment + FaceTemplates
```

- **OWNER / ADMIN** registrations are approved immediately (they are the reviewers).
- **Reception** and **faculty self-registration** become `PENDING`. Templates are stored but never matched. A 360px review photo is stored encrypted on the enrolment row. Admins are notified.
- **Review** (`GET /face/enrollments`, `.../:id/snapshot`, `POST .../approve|reject`): shows the capture next to the profile photo. The submitter, and the person it is for, cannot approve it (four eyes). Approval repeats the duplicate check. Approve or reject deletes the review photo. Reject deletes the templates and withdraws the consent record.
- Pending registrations nobody reviews within 14 days are deleted by the scheduler.
- States: none -> `PENDING` -> `APPROVED` or `REJECTED`. Re-registering a person replaces their previous templates (they are unrecognised until the new one is approved, unless an admin did it).

Consent is recorded in `FaceConsent` (who gave it, guardian name/relation for minors, notice version, withdrawal timestamp).

### 5.2 Faculty verify

1. `POST /face/challenge {VERIFY}`, then `POST /face/verify` with `lectureId`, `challenge`, and 6+ frames.
2. Guards: faculty only, own lecture, rate limit (30 per 10 min) and a lock after 6 failed checks in 10 minutes (counted in the database).
3. Unenrolled faculty: blocked if `blockUnenrolled`, otherwise logged as `OVERRIDE`, admins alerted (max once a day), and a score-0 token is issued.
4. Liveness is checked first (challenge consumed), then identity: the **median** of each front-facing frame's best similarity must reach the threshold, with at least 3 such frames. One lucky frame cannot pass; a blink that dips a few frames cannot fail.
5. The median is the score stored in the `faceToken` (15-minute JWT bound to user and lecture) and later on `AttendanceRecord.faceScore`. Every attempt writes a `FaceCheck` row.

### 5.3 Kiosk (two stages)

```
Stage 1  POST /face/kiosk/scan   (1 frame, about once a second)
         identify 1:N (students limited to those on rosters of lectures running now; faculty separately)
         best >= threshold AND margin over runner-up >= 0.05
         strangers -> UNKNOWN (throttled audit row; repeats alert admins)
         no lecture / already marked -> answered immediately
         recognised -> { CHALLENGE, challenge, prompt }   (no name shown yet)

Stage 2  POST /face/kiosk/confirm (8+ frames + challenge)
         consume challenge (device + candidate bound) -> action must appear in frames
         median score of front-facing frames vs THAT candidate >= threshold
         -> mark attendance (PRESENT / LATE) or faculty check-in
         failed liveness -> LIVENESS_FAILED + audit row; 4 in 10 minutes alert admins as possible spoofing
```

Device pairing: admin creates a device, gets an 8-character code (15-minute expiry), the kiosk exchanges it for a `deviceId.secret` token (only the SHA-256 is stored). Unpair needs an exit PIN (bcrypt). Scans never overwrite attendance a person recorded by hand. A lecture-end sweep marks unscanned students absent, but only if at least one student scanned at a kiosk and nobody saved the roster by hand.

## 6. Data model

| Table | Purpose |
|---|---|
| `face_attendance_configs` | Per-institute switches, threshold, detect score, retention |
| `face_templates` | One encrypted embedding per row (up to 5 per person), `status`, `enrollmentId`, `modelVersion` |
| `face_enrollments` | One registration attempt: status, encrypted review `snapshot` (PENDING only), submitter, reviewer, reason |
| `face_challenges` | Single-use liveness challenges (purged after expiry) |
| `face_checks` | Audit of verify/kiosk results (retention-limited) |
| `face_consents` | Consent evidence, kept after erasure with `withdrawnAt` |
| `kiosk_devices` | Paired devices |
| `attendance_records` | `method` (MANUAL / FACULTY_FACE / KIOSK_FACE / AUTO_ABSENT), `faceScore`, `faceDeviceId` |

Templates are **fixed at enrolment** and never updated from later scans, so a wrong accept cannot corrupt a person's template.

## 7. Security and privacy

- **Encryption at rest:** AES-256-GCM, fresh nonce per value. Format `v2:<keyId>:<base64(iv|tag|ciphertext)>`. The purpose is bound as authenticated data: templates use `face-template:<subjectId>`, review photos `face-snapshot`, so a value copied to another person's row fails to decrypt.
- **Keys:** `ENCRYPTION_KEY` (64 hex chars). **Production refuses to boot** if it is missing, malformed or a placeholder (all-same bytes, e.g. all zeros). In development it warns.
- **Rotation:** set the new key in `ENCRYPTION_KEY` and the old one(s) in `ENCRYPTION_KEY_PREVIOUS` (comma-separated), deploy, then `npm run secrets:rotate` (`-- --dry-run` to preview). It re-encrypts face templates, review photos, MFA secrets and WhatsApp tokens, and also upgrades legacy values to the purpose-bound format. It reports anything it cannot decrypt and never overwrites it. Remove the previous key when it reports nothing left.
- **Fail closed:** if a template cannot be decrypted the API returns `503 BIOMETRIC_UNAVAILABLE` (it never skips the row or falls back to plaintext). Enrolment also returns 503 if storage is not configured.
- **No raw images kept** except the temporary review photo (encrypted, deleted on decision or after 14 days).
- **Consent and erasure:** consent required before enrolling; under-18 students need a named guardian. Admins can export a person's face metadata and erase their face data (templates, pending enrolment, consent withdrawn, scores nulled).
- **Retention:** `FaceCheck` rows deleted after the institute's window (default 180 days).
- **Rate limits:** per-endpoint limits plus the database-counted failure lock for faculty verify.

## 8. API surface (face)

| Method and path | Who | Purpose |
|---|---|---|
| `POST /face/challenge` | Staff | Random single-use liveness challenge (`ENROLL` or `VERIFY`) |
| `POST /face/enroll` | Admin / reception / faculty (self) | Register a face (status PENDING or APPROVED) |
| `DELETE /face/enroll/:subject/:personId` | Admin | Remove a registration |
| `GET /face/enrollments` | Admin | List by status |
| `GET /face/enrollments/:id/snapshot` | Admin | Decrypted review photo (audited) |
| `POST /face/enrollments/:id/approve` / `reject` | Admin (not the submitter) | Review |
| `GET /face/me`, `POST /face/verify` | Faculty | Own state, verify before attendance |
| `POST /face/kiosk/pair`, `/scan`, `/confirm`, `/verify-pin`, `/unpair` | Device | Kiosk flow |
| `GET/PUT /face/config`, devices, `/report`, `/checks`, export/erase | Admin | Management |

Error codes the client handles: `FACE_ENGINE_UNAVAILABLE` (503), `BIOMETRIC_UNAVAILABLE` (503), `FACE_LIVENESS_FAILED` (422), `FACE_CHALLENGE_INVALID` (400), `FACE_ENROLL_QUALITY`, `FACE_ENROLL_INCONSISTENT`, `FACE_DUPLICATE` (409), `FACE_SELF_REVIEW` (403), `FACE_ENROLLMENT_REVIEWED` (409), `FACE_LOCKED` (429), `FACE_NOT_ENROLLED`, `FACE_VERIFICATION_REQUIRED`. Kiosk `/scan` and `/confirm` return a `status` in a 200 body: `NO_FACE`, `LOW_QUALITY`, `UNKNOWN`, `CHALLENGE`, `LIVENESS_FAILED`, `CHALLENGE_EXPIRED`, `NO_LECTURE`, `ALREADY`, `MARKED`, `FACULTY`.

## 9. Configuration

| Variable | Default | Meaning |
|---|---|---|
| `ENCRYPTION_KEY` | required in prod | Master key (64 hex) |
| `ENCRYPTION_KEY_PREVIOUS` | none | Retired keys that can still decrypt |
| `FACE_MODEL_DIR` | `./models` | Model location |
| `FACE_DETECT_SCORE` | 0.9 | Default detector floor (per-institute override) |
| `FACE_MAX_CONCURRENT` | 2 | Concurrent inferences per process |
| `FACE_SCHEDULER` | on | `off` disables sweep and retention |

## 10. Differences from `facescan.md` (Bagbee)

| Topic | Bagbee | tutorGO |
|---|---|---|
| Client | Android app, ML Kit | Web browser |
| Liveness | Blink on the phone | Server-verified random blink / turn, single-use |
| Match rule | Median of 3 frames | Median of front-facing frames (faculty and kiosk) |
| Approval | All enrolments pending | Admin enrolments live; reception and self-registration pending |
| Stored images | Encrypted audit snapshots of every attempt | None, except a temporary review photo |
| Engine | OpenCV WASM in worker threads | `onnxruntime-node` in-process, semaphore-limited |
| Server anti-spoof model | Optional `human` engine | None |

## 11. Known limitations

- Liveness is heuristic; no depth or texture anti-spoof model. A live attacker controlling the camera feed can pass.
- Inference runs in the main process (concurrency-capped), not a worker pool. Rate-limit counters other than the faculty failure lock are in memory, per process.
- The template cache is per process with a 60-second TTL; with several instances an erased or newly approved face can take up to a minute to take effect elsewhere.
- Unenrolled faculty can pass verification when `blockUnenrolled` is off (logged and alerted).
- Images are downscaled to 640px before detection, so a far-away face can fail the 90px minimum size.
- The 0.363 threshold is the published default, not tuned to your cameras. Measure false-accept and false-reject on real users before relying on it.
- Reception-submitted re-registrations make the person unrecognised until approved.
