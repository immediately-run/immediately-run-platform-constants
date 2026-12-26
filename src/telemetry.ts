// The shared telemetry event registry — ONE vocabulary, imported by both the host
// (`site-main`, the producer) and the backend (the fail-closed ingest validator).
// (PLATFORM_TELEMETRY_SPEC §5, roadmap R3-344.)
//
// WHY THIS IS HERE AND NOT IN EITHER REPO
// ---------------------------------------
// The operator security-events stream shipped with the producer vocabulary in
// `site-main` and the registry hand-mirrored in `immediately-run-backend`. They
// drifted; validation is fail-closed on a whole batch; and the stream therefore
// rejected ~100% of its batches for months while looking merely quiet (R3-343: 298
// of 300 sampled POSTs `400`, one event delivered in 30 days). A prefix list that
// only the consumer holds cannot be kept true by review.
//
// So the vocabulary lives in the one package both repos depend on, and a CI drift
// check runs in BOTH DIRECTIONS in BOTH repos:
//   - no emitted name that is unregistered   (the R3-343 failure), and
//   - no registered name without a producer  (the mirror-image failure: R3-343 found
//     `net-fetch:ssrf-refused` registered with nothing emitting it, so T40 alerting
//     could never fire while reading as working coverage on inspection).
//
// THIS REGISTRY IS CLOSED. PLATFORM_TELEMETRY_SPEC §6 is a closed table of product
// questions — "Nothing outside this table is collected." Every entry below therefore
// names the question it answers; an entry that cannot name one does not belong here.

/**
 * The identity tier a row is written at (§4). Decided AT EMIT and recorded — never
 * inferred later, because auth restore is asynchronous and resolves after boot, so an
 * event emitted before it lands is honestly T1 even for a signed-in user.
 *
 * - `T0` — unkeyed. Not "anonymous": the controller terminates TLS on the beacon and
 *   writes T0 and T2 into the same sink, so a T0 row is singled-out-able within a
 *   session under Recital 26. §6's bucketing reduces identifiability; nothing here
 *   depends on it conferring anonymity.
 * - `T1` — an ephemeral in-memory session id, lost on reload.
 * - `T2` — `HMAC(uid, subkey)`, derived SERVER-SIDE (§4.1). Never client-side.
 */
export type TelemetryTier = "T0" | "T1" | "T2";

/** Tier ordering, for the "an event may never exceed its declared ceiling" check. */
const TIER_RANK: Record<TelemetryTier, number> = { T0: 0, T1: 1, T2: 2 };

/**
 * Which sink table a row lands in, and therefore its retention (§8).
 *
 * - `product` — the §6 table. 13-month raw retention (the §10 exemption ceiling).
 * - `error`   — §9 operator error/crash rows. Same ceiling.
 * - `boundary`— §6.2 dispatch observation. **30 days, no pseudonym, operator-only,
 *   and excluded from the §13 analysis surface.** Held to the security-events
 *   discipline deliberately: a per-pseudonym record of which repositories ran and
 *   which apps were invoked is the server-side equivalent of the `mounts:registry`
 *   cross-app activity oracle that `UI_AS_APPS_SPEC` §8.9 rules permanently
 *   ungrantable.
 * - `app`     — APP_ANALYTICS_SPEC events. Separate table, separate transport,
 *   validated host-side per event; never share a batch with host events.
 */
export type TelemetryEventClass = "product" | "error" | "boundary" | "app";

export interface TelemetryEventDef {
  /**
   * The per-name declared key set (§5). An UNKNOWN KEY REJECTS THE EVENT — it is
   * never stripped, so a leak fails a test rather than passing quietly.
   */
  readonly props: readonly string[];
  /**
   * The highest tier this event may ever carry. The emitter computes
   * `min(maxTier, tier available at emit)`; ingest rejects anything above the
   * ceiling. `boot.*` is T0 forever — boot health must never become keyed.
   */
  readonly maxTier: TelemetryTier;
  readonly class: TelemetryEventClass;
  /**
   * Whether a symbolicated HOST-ORIGIN frame list may ride this event (§9). Only
   * error rows set it. A frame is not a `prop` — the §5 scalar discipline does not
   * reach it — so carrying frames is an explicit, registry-gated exception rather
   * than an accident of the payload shape.
   */
  readonly frames?: true;
  /** The §6 product question this answers. An entry that cannot name one is not collected. */
  readonly question: string;
}

/**
 * The closed event vocabulary. Adding a name here is a spec amendment to §6's table.
 *
 * Dimension props are BUCKETED, normatively (§6): viewport to breakpoint buckets,
 * browser and OS to families, **region not city** (a resolved city is far more
 * identifying than the JS timezone the earlier draft dropped as "the high-entropy
 * bit"), and **no JS timezone at all**. The bucketing is applied host-side before
 * emit; the key names below are what the wire may carry.
 */
export const TELEMETRY_EVENTS = {
  // ── §6: reach, devices, sessions ──────────────────────────────────────────
  "session.start": {
    props: [
      "country",
      "region",
      "browser",
      "browserMajor",
      "os",
      "formFactor",
      "viewport",
      "referrerClass",
    ],
    maxTier: "T2",
    class: "product",
    question:
      "Daily users, visit frequency, retention; where users are and on what devices. `referrerClass` answers the sessions-with-no-auth-and-an-external-referrer row — which is NOT a first-time-visitor rate (§6).",
  },
  // ── §0: the load-bearing gap. A 200 on index.html is fully compatible with a
  // completely broken boot, so only a beacon from the running page can report it.
  "boot.ok": {
    // R3-1059: `routeKind`/`provider`/`signedIn` attribute a boot to its route table
    // kind (`present`, `edit`, a mode id, `landing`, … — never the path), the loaded
    // repo's provider (`github`, `local`, `gist`, `space` — never its name), and the
    // signed-in state at emit. All three are closed vocabularies with no user content,
    // so T0 stands: a boolean and two enum tokens do not key a row.
    props: ["ms", "cold", "routeKind", "provider", "signedIn"],
    maxTier: "T0",
    class: "product",
    question: "Does the site boot — and on which route kind, provider and auth state?",
  },
  "boot.fail": {
    props: ["failureClass", "ms", "routeKind", "provider", "signedIn"],
    maxTier: "T0",
    class: "product",
    question:
      "Does the site boot — and when it does not, in which class does it fail, on which route kind, provider and auth state?",
  },
  // ── §6: repository popularity. Running a repository requires no account, so a T2
  // measurement counts the signed-in minority; `coordinateClass` records whether the
  // coordinate is a verbatim public one or a salted hash (private / local-dev).
  "app.run": {
    props: ["coordinate", "coordinateClass", "cold", "contract"],
    maxTier: "T2",
    class: "product",
    question: "Which repositories are run?",
  },
  "app.contribute": {
    props: ["coordinate", "coordinateClass"],
    maxTier: "T2",
    class: "product",
    question:
      "Which repositories are contributed to, and the share of users who contribute (over a stated denominator).",
  },
  "project.create": {
    props: ["template"],
    maxTier: "T1",
    class: "product",
    question: "New-project creation. Rides an authenticated request; identity is discarded at the sink.",
  },
  // ── §6.2: boundary observation, held to the security-events discipline ─────
  //
  // The host can observe what an app does at the dispatch boundary without app
  // cooperation. This is **deliberately the narrowest collection in the design**,
  // for a reason recorded rather than assumed.
  //
  // `UI_AS_APPS_SPEC` §8.9 rules `mounts:registry` permanently first-party-only,
  // with no consent path ever, because it is "a cross-app existence-and-activity
  // oracle over the user's whole working set… No consent copy can make that
  // legible." A per-pseudonym record of which repositories were run and which apps
  // were invoked, retained for a year, is the SERVER-SIDE EQUIVALENT with a longer
  // memory. If no consent copy can legitimise that when an app asks, the absence of
  // any ask is not an improvement.
  //
  // So this row is held to the discipline of the stream it resembles: **no
  // pseudonym (T0, and the tier ceiling enforces it), 30-day retention (the
  // `boundary` class decides the sink table), operator-only, and excluded from the
  // §13 analysis surface.** It is never joined to T2 rows and is never a source for
  // any publisher-visible or user-visible number.
  //
  // **Allowlisted is not safe.** That a `net:fetch` occurred is a host fact; WHICH
  // HOST was fetched is a string the app chose. So `targetIndex` is an INDEX into
  // the app's manifest-declared set — never the host string. Otherwise a declared
  // key becomes the leak channel while the undeclared-key check reports success,
  // which is precisely the G-TEL-4 shape.
  "dispatch.observed": {
    props: ["kind", "method", "outcome", "targetIndex", "streaming"],
    // T0, and the ceiling is the enforcement: even in a fully signed-in session this
    // row cannot acquire a pseudonym, whatever a future producer passes.
    maxTier: "T0",
    class: "boundary",
    question:
      "What do apps do at the dispatch boundary — operator-only, 30 days, no pseudonym, and excluded from the analysis surface.",
  },
  // ── §6.1: the load-profiling marker subset ────────────────────────────────
  // LOAD_PROFILING_SPEC §3's vocabulary **cannot be field-collected wholesale.**
  // `ir.open` carries `url`/`ns`/`repo`/`ref`; `ir.transpile` emits per-module
  // sub-marks whose **marker NAME is a file path** out of the user's own
  // repository, including private repos and local working trees; `ir.deps` emits
  // per-package sub-marks of unbounded cardinality.
  //
  // **A marker name is not a `prop`**, so the §5 scalar/8-key/256-char discipline
  // never reaches it. Field-collecting the vocabulary wholesale would put private
  // file paths into the analytics sink under a row labelled T0. Hence a strict
  // ALLOWLISTED SUBSET, enforced at the host before anything is emitted — the
  // props below are the whole of what may ever cross.
  "perf.load": {
    props: [
      "coordinate",
      "coordinateClass",
      "cold",
      "cacheHit",
      "loadSource",
      "interactiveMs",
      "transpileMs",
      "depsMs",
    ],
    maxTier: "T0",
    class: "product",
    question: "Per-app load time in the field — how long a real app takes to become interactive on a real network.",
  },
  // ── TENANCY_SPEC §10 Phase 1: the dual-read drain signal (R3-678) ─────────
  //
  // Every bare-path read the host performs during the tenant-prefix migration
  // window — a doc fallback (tenant absent) or a merged listing's bare half —
  // counts here. The `collection` prop names the Firestore collection (never a
  // uid or spaceId; the G-TEL-4 discipline), and Phase 3's drain (R3-680) reads
  // this counter falling to zero as the backfill completes. T0 because a
  // migration counter needs no identity at all — the ceiling is the enforcement.
  "migration.bareRead": {
    props: ["collection"],
    maxTier: "T0",
    class: "product",
    question:
      "How many reads still resolve the bare (pre-tenant) layout during the tenancy migration window — the Phase 3 drain signal (R3-678/R3-680).",
  },
  // ── §9: error and crash reporting ─────────────────────────────────────────
  // Error reporting CANNOT use the §5 allowlist model: a stack trace is arbitrary
  // text nobody designed and nobody can sanitise at the source. `Cannot read
  // property 'ssn' of undefined` is an exception message and a data leak.
  //
  // **The cut is FRAME ORIGIN** — mechanical, not a judgement call. Host-origin
  // frames are collected (and symbolicated offline from build-time source maps)
  // with a SCRUBBED message; sandbox frames are replaced with a placeholder and a
  // count. `frames` is registry-gated precisely because a frame is not a `prop`
  // and the scalar discipline does not reach it.
  "error.host": {
    props: ["name", "fingerprint", "scope", "message", "sandboxFrames", "externalFrames", "repeated"],
    // T0 forever. An error row is not a measurement of a person, and keying it
    // would make the operator sink a per-user trail of failures.
    maxTier: "T0",
    class: "error",
    frames: true,
    question:
      "Is the host failing, where, and how often — the content-free half of `does the site boot` that would have caught the post-deploy chunk-404 incident.",
  },
  // The operator's view of an APP error: app identity, error constructor name,
  // boot vs steady-state, count. **Content-free by construction** — no frames key
  // at all, so G-TEL-5 cannot regress by someone adding one to a props bag. The
  // user still sees the full trace in the region error surface, at zero retention.
  "error.app": {
    props: ["app", "name", "scope", "sandboxFrames", "repeated"],
    maxTier: "T0",
    class: "error",
    question:
      "Are apps failing, and which — the content-free operator row. The full trace goes to the user's screen, never to us.",
  },
  // R3-1083/R3-1087's report-only halves, made observable. Both name the method
  // and the ajv path/key — NEVER the value (the value is the caller's, arbitrary
  // text nobody sanitised). T0, class `boundary` (R3-1094's prescription): the
  // key/path strings are caller-influenced, so the events hold the boundary
  // discipline — operator-only, 30 days, excluded from the §13 surface.
  "gate.invalidParamsExtra": {
    props: ["method", "key"],
    maxTier: "T0",
    class: "boundary",
    question:
      "Do callers send param keys the method's paramsSchema does not declare — the pre-enforcement signal for R3-1083's additionalProperties flip (a hit names a real caller, so the flip would break it).",
  },
  "gate.invalidResult": {
    props: ["method", "path"],
    maxTier: "T0",
    class: "boundary",
    question:
      "Do handlers' success values fail their resultSchema — the R3-1087 report-only check made visible before any enforcement.",
  },
  // §9: CSP violations ride the same pipe, per HOST_ORIGIN_HARDENING_SPEC §2.1's
  // rule that the report endpoint MUST be same-origin or backend-owned. Only the
  // blocked ORIGIN is recorded — a `blockedURI` can be a `data:` URL whose body
  // is the injected content itself.
  "csp.violation": {
    props: ["directive", "disposition", "blockedOrigin", "sourceFile", "line", "severity"],
    maxTier: "T0",
    class: "error",
    question: "Is anything being injected into the host origin, and which directive caught it?",
  },
  // ── §6: LLM intensity. Extracted at the `llm.chat` service seam and NEVER touching
  // `messages`. Its own toggle: opt-out for platform-billed usage, OPT-IN for BYO-key,
  // because BYO-key spend is the user's own.
  "llm.call": {
    props: [
      "provider",
      "model",
      "promptTokens",
      "completionTokens",
      "latencyMs",
      "errorClass",
      "byoKey",
    ],
    maxTier: "T2",
    class: "product",
    question: "LLM intensity — which models, at what volume and latency, and with what error classes.",
  },
  // ── STORE_PORTABILITY_SPEC §12 signals 2/3 (C-10, R3-666) ─────────────────
  // The migration trigger reads per-user store usage and the distribution of
  // space sizes; neither was observable. Two aggregate events, emitted per
  // emission window (10 min and on unload). NEITHER carries a space id or a uid
  // — the numbers are counts over the session's mounts, and the k=20 floor
  // governs every served cell downstream (§8.1/§8.2). The props are counts and
  // stay OFF the dimension allowlist — a raw count as a dimension is a near-key
  // wearing a dimension's clothes (the `latencyMs` precedent, §8.2); the
  // catalogue reads them only through the sums measure and the derived bands.
  "store.usage": {
    props: ["docReads", "docWrites", "listenerMinutes", "mountedSpaces"],
    maxTier: "T2",
    class: "product",
    question:
      "Per-user store usage — document reads/writes, live-listener minutes, mounted spaces per window (STORE_PORTABILITY §12 signals 2/3: the migration trigger's evidence).",
  },
  // IR-298 — one event for each write to Firestore or to Storage, so that a collection
  // can be shown to have gone quiet before it is frozen and deleted (Cloudflare
  // migration, Phase 1 §5). Firestore's own metrics are for a whole database.
  // All three props come from closed lists that the emitter holds (G-TEL-4):
  // - `collection`: the collection root, named as `migration.bareRead` names it. Under
  //   `tenants/` it is the root below the tenant, so both layouts count as one; a blob
  //   has a root of its own. Never a uid, a space id, a tenant id or a path.
  // - `result`: "ok" | "error". A refused write still means that something writes.
  // - `writer`: "host" | "backend" | "cli".
  // T0: counting writes needs no person, so the ceiling is the enforcement.
  "store.write": {
    props: ["collection", "result", "writer"],
    maxTier: "T0",
    class: "product",
    question:
      "Is anything still written to this Firestore collection — by the host, the backend or a CLI — before it is frozen and deleted (Cloudflare migration, Phase 1 §5)?",
  },
  "space.stats": {
    props: ["fileCount", "totalSizeBytes"],
    // T1, NOT T2 (review round 1): the only defined consumer (`spaces.daily`) is a
    // rows-basis distribution — no keyed question reads per-space sizes, so the
    // ceiling must not permit a pseudonym ("the ceiling is the enforcement").
    // store.usage above keeps T2: cost-per-active-user IS a keyed
    // question (§12 signal 3), floored at k=20 downstream.
    maxTier: "T1",
    class: "product",
    question:
      "The distribution of mounted-space sizes (file count, total bytes per space per window — never a space id) — what sizes the migration must move (STORE_PORTABILITY §12 signal 3).",
  },
  // R3-947 — the picker/backing bound-expiry signal. Every leg the host bounds
  // against a wedged backing store — the picker's enumeration and drill-down
  // reads, the reference-naming read, the new-project WRITE refusal (R3-938's
  // containment), and the mount handshake (R3-947's cure) — reports HERE when
  // its bound fires, so a silent-fallback empty list is distinguishable from a
  // genuinely empty space in the field — the 2026-10-05 venue hang was
  // invisible host-side until driven by hand.
  // `leg` is one of a closed host-side vocabulary ("enumerate" | "entries" |
  // "naming" | "write" | "mount") — never a space id, uid, or path (G-TEL-4).
  // T0: a bound expiry is content-free, so the ceiling is the enforcement.
  "space.backingBound": {
    props: ["leg"],
    maxTier: "T0",
    class: "product",
    question:
      "Does the backing-store containment fire in the field — a stuck space read answering the picker's fallback or refusing a picker write at the bound (R3-938), or the mount handshake expiring (R3-947) — and on which leg?",
  },
} as const satisfies Record<string, TelemetryEventDef>;

export type TelemetryEventName = keyof typeof TELEMETRY_EVENTS;

/** All registered names, sorted — the drift check's "registry side". */
export const telemetryEventNames = (): string[] => Object.keys(TELEMETRY_EVENTS).sort();

/** The definition for `name`, or `null` if unregistered (→ reject). */
export const telemetryEventDef = (name: string): TelemetryEventDef | null =>
  Object.prototype.hasOwnProperty.call(TELEMETRY_EVENTS, name)
    ? (TELEMETRY_EVENTS as Record<string, TelemetryEventDef>)[name]
    : null;

// ── The wire event (§5) ──────────────────────────────────────────────────────

export interface TelemetryEvent {
  /** Registry-resolved, `<domain>.<event>`. */
  name: string;
  /** ISO timestamp, stamped on emit. */
  at: string;
  /** Decided at emit (§4), never inferred later. */
  tier: TelemetryTier;
  props?: Record<string, string | number | boolean>;
  /**
   * Host-minted (§7). The app never chooses, reads or influences it — an app-visible
   * correlation id is a covert channel for linking one user across apps. Each side
   * records only its own leg; the join happens in the sink, never on the wire.
   */
  causationId?: string;
  /** Symbolicated HOST-ORIGIN frames (§9). Only for events whose def sets `frames`. */
  frames?: string[];
}

export interface TelemetryBatch {
  events: TelemetryEvent[];
  /** Count of events dropped since the last batch (drop-cap, never grow). */
  dropped?: number;
}

// ── §5 props discipline (SECURITY_EVENTS_STREAM_SPEC §5.5, applied unchanged) ──

/** At most 8 keys per event. */
export const TELEMETRY_MAX_PROP_KEYS = 8;
/** Strings capped at 256 characters. */
export const TELEMETRY_MAX_STR = 256;
/** Batch size cap — mirrors the security-events forwarder's `DEFAULT_MAX_BATCH`. */
export const TELEMETRY_MAX_BATCH = 50;
/** Frame-list cap for §9 error rows: at most this many, each ≤ {@link TELEMETRY_MAX_STR}. */
export const TELEMETRY_MAX_FRAMES = 32;

/**
 * Identity/secret keys that must NEVER be written, whatever a registry entry says.
 * A belt-and-braces backstop under the declared-key check, not a substitute for it:
 * §6.2's real rule is that any APP-INFLUENCED string is recorded as an index into a
 * declared set, never verbatim — a denylist over attacker-authored strings does not
 * hold, and G-TEL-4 deliberately plants its PII in an ALLOWLISTED key for exactly
 * that reason (a test that only plants it in an undeclared key passes trivially).
 */
const FORBIDDEN_PROP_KEYS = new Set([
  "uid",
  "token",
  "email",
  "password",
  "secret",
  "authorization",
  "pseudonym",
]);

const TIERS = new Set<TelemetryTier>(["T0", "T1", "T2"]);

const isScalar = (v: unknown): v is string | number | boolean =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean";

/**
 * Validate ONE event against the registry and the §5 discipline. Returns `null` when
 * valid, or a human-readable reason.
 *
 * FAIL-CLOSED, and it REJECTS rather than strips: silently stripping an offending key
 * turns a leak into a green test. Shared by the host hygiene pass and the backend
 * ingest gate so the two can never drift into disagreeing about the same payload —
 * which is the whole lesson of R3-343.
 */
export const validateTelemetryEvent = (e: unknown): string | null => {
  if (typeof e !== "object" || e === null || Array.isArray(e)) return "event must be an object";
  const ev = e as Record<string, unknown>;

  if (typeof ev.name !== "string") return "missing name";
  const def = telemetryEventDef(ev.name);
  if (def === null) return `unregistered event name: ${ev.name}`;

  if (typeof ev.at !== "string") return `${ev.name}: missing at`;
  if (typeof ev.tier !== "string" || !TIERS.has(ev.tier as TelemetryTier))
    return `${ev.name}: invalid tier`;
  // The ceiling is normative: `boot.*` must never become keyed, however it is emitted.
  if (TIER_RANK[ev.tier as TelemetryTier] > TIER_RANK[def.maxTier])
    return `${ev.name}: tier ${ev.tier} exceeds declared ceiling ${def.maxTier}`;

  if (ev.causationId !== undefined && typeof ev.causationId !== "string")
    return `${ev.name}: causationId must be a string`;

  if (ev.frames !== undefined) {
    if (!def.frames) return `${ev.name}: frames not permitted for this event`;
    if (!Array.isArray(ev.frames)) return `${ev.name}: frames must be an array`;
    if (ev.frames.length > TELEMETRY_MAX_FRAMES) return `${ev.name}: frames exceeds cap`;
    for (const f of ev.frames) {
      if (typeof f !== "string") return `${ev.name}: frame must be a string`;
      if (f.length > TELEMETRY_MAX_STR) return `${ev.name}: frame exceeds string cap`;
    }
  }

  if (ev.props !== undefined) {
    if (typeof ev.props !== "object" || ev.props === null || Array.isArray(ev.props))
      return `${ev.name}: props must be an object`;
    const entries = Object.entries(ev.props as Record<string, unknown>);
    if (entries.length > TELEMETRY_MAX_PROP_KEYS) return `${ev.name}: props exceeds key cap`;
    for (const [k, v] of entries) {
      if (FORBIDDEN_PROP_KEYS.has(k)) return `${ev.name}: forbidden prop key: ${k}`;
      if (!def.props.includes(k)) return `${ev.name}: undeclared prop key: ${k}`;
      if (!isScalar(v)) return `${ev.name}: props.${k} must be scalar (no payloads)`;
      if (typeof v === "string" && v.length > TELEMETRY_MAX_STR)
        return `${ev.name}: props.${k} exceeds string cap`;
    }
  }

  return null;
};

export type TelemetryBatchResult =
  | { ok: true; events: TelemetryEvent[]; dropped?: number }
  | { ok: false; reason: string; name?: string };

/**
 * Validate a POSTed batch.
 *
 * GRANULARITY, decided deliberately (and recorded in the spec rather than left to the
 * reader — R3-343's fourth deliverable): **an unregistered NAME rejects only its own
 * event; a props-discipline violation rejects the whole batch.** The two failures are
 * not the same failure. Whole-batch rejection exists so a LEAK fails a test (SE-2/3);
 * applied to a vocabulary drift it converts a rename into a total outage of the
 * stream, which is precisely what R3-343 measured — a single routinely-emitted
 * unregistered kind destroying up to 49 valid co-batched events per flush.
 *
 * Both outcomes are OBSERVABLE: the caller logs `rejected` with the offending names.
 * A fail-closed validator whose rejections are logged nowhere is indistinguishable
 * from a healthy empty stream.
 */
export const validateTelemetryBatch = (
  body: unknown,
): TelemetryBatchResult & { rejected?: { name: string; reason: string }[] } => {
  if (typeof body !== "object" || body === null) return { ok: false, reason: "body must be an object" };
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.events)) return { ok: false, reason: "events must be an array" };
  if (b.events.length === 0) return { ok: false, reason: "empty batch" };
  if (b.events.length > TELEMETRY_MAX_BATCH) return { ok: false, reason: "batch exceeds size cap" };
  if (b.dropped !== undefined && typeof b.dropped !== "number")
    return { ok: false, reason: "dropped must be a number" };

  const accepted: TelemetryEvent[] = [];
  const rejected: { name: string; reason: string }[] = [];
  for (const e of b.events) {
    const reason = validateTelemetryEvent(e);
    if (reason === null) {
      accepted.push(e as TelemetryEvent);
      continue;
    }
    const name = typeof (e as { name?: unknown })?.name === "string" ? (e as { name: string }).name : "<unnamed>";
    // A props/tier/frames violation is the LEAK case → whole batch rejects.
    if (!reason.startsWith("unregistered event name") && reason !== "event must be an object" && reason !== "missing name") {
      return { ok: false, reason, name };
    }
    rejected.push({ name, reason });
  }
  if (accepted.length === 0) return { ok: false, reason: "no registered events in batch", rejected };
  return {
    ok: true,
    events: accepted,
    ...(typeof b.dropped === "number" ? { dropped: b.dropped } : {}),
    ...(rejected.length > 0 ? { rejected } : {}),
  };
};
