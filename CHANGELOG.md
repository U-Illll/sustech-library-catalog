# Changelog

All notable changes to `sustech-cli` are documented in this file.

## [Unreleased]

### Added

- 新增 `library inside`（lib 主页馆内人数）、`library account|loans|renew preview|apply`（Primo my-account 借阅/计数/续借；自带 legacy TLS agent 解决 Primo 服务器不支持安全重协商的问题；续借必须 `--confirm`）。
- 新增 `cle reservations|quota`（语言辅导 CLE）：通过 EhallSession 的 dxggyw 服务登录并重放页面只读预热序列后读取 EMAP 模型；`EhallSessionConfig` 新增 `serviceUrl`/`cacheScope` 供不同 ehall 应用隔离会话缓存。
- 新增 `tis eval form|save|submit`：读问卷（多页 nextid）、草稿保存与最终提交，移植自 sustech-mobile `EvaluationApi.kt`（含必填/取值范围校验、逐页 receipts 与读回比对；提交需 `--confirm`）。
- 校园卡（一卡通）只读命令，端口自 sustech-mobile 的 Kotlin 源码（EcardApi.kt）：
  `ecard balance [--credentials-file PATH]`（姓名/学工号/账户余额/学校/专业/班级）、
  `ecard bills [--credentials-file PATH]`（消费流水，跳过页面内联 script 模板）、
  `ecard recharge-url [--amount N]`（只生成微信内打开的充值链接，不发请求）。
  CAS 服务为 `https://campuscard.sustech.edu.cn/epay/j_spring_cas_security_check`；
  `CasServiceConfig.sessionCache` 新增 `validateText` 支持 HTML 会话缓存（无须每发登录）。
- Default browser-fingerprint transport for every CLI HTTP(S) service call: a process-wide
  fetch layer adds Chrome/Windows UA, Client Hints, Accept-Encoding, Fetch metadata, Origin/Referer,
  canonical request-header order, and a dispatch-level header rewriter; the shared undici
  dispatcher applies Chrome-like TLS ciphers/sigalgs/curves/TLS1.2-1.3/ALPN h2+http1.1 and
  supports `SUSTECH_PROXY` via `ProxyAgent.requestTls`. Primo public node:https requests and
  Primo headers now use the same profile. CAS login forms mirror hidden `geolocation` and the
  page submit control (`submitBtn` / slider `submit=Login3`).
- CAS slider CAPTCHA solver (fork): when CAS returns the aj-captcha
  `blockPuzzle` challenge, the CLI fetches `/captcha/api/get`, solves the
  jigsaw offset locally (pure TypeScript PNG decoder + 1D NCC, no external
  dependency), submits `/captcha/api/check`, and includes the encrypted
  `captchaVerification` in the login form. It also completes CAS's follow-up
  `proceed` notice page. Three challenge attempts per login, same cookie jar;
  set `SUSTECH_CAS_SLIDER=0` to keep the upstream fail-closed behaviour.
- Ehall 社团管理 (xgstgl) read-only commands: `club list [QUERY] [--type TYPE] [--limit N]`,
  `club info CLUB`, `club members CLUB [--limit N]`, `club advisors CLUB [--reveal]`, and
  `club mine`. They activate the student role once per session, paginate
  `T_XG_NKD_STGL_STXX_QUERY`, resolve a club by WID / exact name / unique substring (ambiguous
  matches fail closed), and report member count, advisor records, annual-review rows, and a
  completeness checklist (missing advisor, charter, members, etc.). Advisor contact details are
  masked unless `--reveal` is passed.
- Ehall 社团管理 (xgstgl) write commands (preview/apply + `--confirm`, read-back verified):
  `club join`, `club exit`, `club invite member`, `club invite advisor`, `club member role`,
  `club member remove`, `club advisor remove`, and `club founding submit`. They mirror the
  front-end payload sequences (`ClubInfo/saveApplyJoin.do`, `ClubInfo/saveExitClub.do`,
  `T_XG_NKD_STGL_APPLY_JOIN_SAVE` + `APPRO_RECORD_SAVE` + `sqst_yqstcy` / `sqst_yqstyjscy` /
  `sq_tjzdls`, `up_zw.do`, `scyqjl.do` + `T_XG_NKD_STGL_STCY_DELETE` /
  `T_XG_NKD_STGL_STZDLS_DELETE`, `T_XG_NKD_STGL_STXX_SAVE` + `STSQCL/submit_stxx`), with the
  optional `clubSendEmail.do` notice. Write paths are fixture-tested only.
- Ehall sessions now cache their service cookies in the existing password-derived AES-256-GCM
  `SessionCache` (validated by the ehall probe before reuse; CAS ticket-granting cookies are
  never persisted) and send a browser-consistent fingerprint by default: Chrome/Windows
  `User-Agent`, `Accept-Language`, `sec-ch-ua*` Client Hints, same-origin `Sec-Fetch-*`/`Origin`
  hints, and an undici dispatcher that applies Chrome-like TLS cipher order, signature
  algorithms, curves, TLS 1.2/1.3 range and ALPN h2+http/1.1. Set `SUSTECH_FINGERPRINT=cli` to
  restore the plain `sustech-cli` UA and default Node TLS; `SUSTECH_USER_AGENT` overrides only
  the UA string.
- Student-facing sustech.edu.cn session caches (all reuse the upstream password-derived
  AES-256-GCM `SessionCache`, scoped to profile/sid/service, 7-day max, removed by
  `auth logout`, revalidated before reuse; CAS TGC/auth-center cookies are never persisted):
  - `tis.sustech.edu.cn` (`TisSession`, validated via `/user/me` identity match)
  - `ws.sustech.edu.cn` (SUSTech Global via `casServiceConfig("ws")`, validated via the menu
    JSON at `/Main/GetSmartLeftMenuTData.do`, accepted even though it is labelled `text/html`)
  - `booking.sustech.edu.cn` (`BookingSession`: booking bearer token plus any host cookies, validated with a
    minimal `GetMyMeetings` call; also now completes the CAS "Authentication Succeeded with
    Warnings" `proceed` page)
  - `booking.lib.sustech.edu.cn` (`LibraryBookingSession`: `ic-cookie`, validated via
    `/ic-web/auth/userInfo`; also handles the CAS `proceed` page)
  - `pms.sustech.edu.cn` (`PmsSession`: `OSESSIONID`, validated via `/api/client/Auth/Check`)
  The enumeration table (including services intentionally without caches: CAS TGC, authcenter
  redirect, public sites, upload/CDN host, legacy eval) lives in `docs/AUTHENTICATION.md`.

### Fixed

- Ehall sign-in (`src/leave/auth.ts`) now also solves the CAS slider CAPTCHA through the shared
  solver, upgrades the same-host `http://ehall.sustech.edu.cn` SSO hop to HTTPS, and falls back
  to the `serviceCenterData.json` `hasLogin` probe when the legacy `getConfigUserInfo` probe no
  longer echoes the student id.
- macOS Keychain credentials no longer prompt for the login password on every
  command after a Node/Homebrew upgrade. The stored item now trusts the stable
  `/usr/bin/security` helper instead of the Node interpreter that created it,
  and `auth login` can replace an item whose ACL no longer permits reads.

## [0.13.0] - 2026-10-19

### Added

- Blackboard commands reuse an encrypted local cookie cache across processes,
  validate the selected account before reuse, and sign in again when it expires.
  A manual `auth check --service bb --browser --interactive` can seed the cache
  for an existing credential profile. `auth logout` clears that profile's cached
  sessions; write requests are never replayed after session expiry.
- Select Chrome, Edge, or Chromium for browser login, or reuse an existing
  loopback CDP browser session with `auth check --service bb --browser
  --browser-cdp-url URL`. Existing tabs and the browser remain open.
- Check the official npm release once per day in interactive terminals and ask
  before updating. Add `sustech update [--yes]` for an explicit check or
  confirmed install, while keeping CI, pipes, JSON, and JSONL prompt-free.
- Linux credential storage now falls back to an encrypted local file store
  (AES-256-GCM with PBKDF2 key derivation) when freedesktop Secret Service is
  unavailable. This enables `sustech auth login` to persist credentials on
  headless servers, containers, and CI environments without requiring a desktop
  D-Bus session or `secret-tool`. The encrypted store requires a master password
  on first use and never stores credentials in plaintext.
- `tis schedule` now supports `--date YYYY-MM-DD` to query a specific date's
  schedule, resolving the teaching week from the academic calendar automatically.
  The `today` behavior uses `--date` with the current Shanghai date internally.
- Personal schedule entries from week-specific queries (`tis schedule --week N`,
  `--date YYYY-MM-DD`, or current-week default) now include full ISO-8601
  timestamps: `startAt` / `endAt` in Asia/Shanghai time (e.g.
  `2026-09-15T14:00:00+08:00`) combining class date with period-based clock
  times. The existing `periodStart` / `periodEnd` fields remain for
  compatibility. Catalog `schedule[]` slots lack concrete dates and retain
  period fields only. The official SUSTech period→clock mapping is documented in
  `docs/ARCHITECTURE.md` so agents and humans share one source of truth.
- Schedule entries with multiple rooms (e.g. "505, 506") now populate a
  structured `rooms` array when parseable, while keeping the primary `room`
  field for compatibility.

### Changed

- Linux `auth login` no longer fails with `CREDENTIAL_STORE_UNAVAILABLE` when
  Secret Service is unavailable. Instead, it automatically uses the encrypted
  file backend at `~/.config/sustech-cli/encrypted-credentials/` with file
  mode `0600`.
- Credential unlock failures now use stable, machine-readable error codes:
  `MASTER_PASSWORD_REQUIRED` (missing master password for encrypted-file backend)
  and `MASTER_PASSWORD_INVALID` (decryption failed). Remediation messages
  consistently mention `SUSTECH_MASTER_PASSWORD` or interactive unlock across
  `auth status`, `doctor`, and actual credential reads.

## [0.12.1] - 2026-09-12

### Fixed

- Maintenance fixes.

## [0.12.0] - 2026-09-12

### Added

- Add `tis courses detail CODE` with teaching-task selection, course content,
  hours, readings, prerequisite descriptions, syllabus links and aggregate
  enrollment statistics. Optional `--round` enriches selection-period metadata,
  course notes and conflict hints; partial read failures retain the core detail.
- Keep course-library and semester-specific task attributes separate, preserve
  zero/unknown counts, and omit raw student records and internal configuration.

### Validation

- Type checks and all 460 tests passed. Read-only checks for BMEB316 and a
  BIO102B teaching task verified course content, population counts and selection
  period metadata; course notes are displayed when returned by TIS.

## [0.11.1] - 2026-09-12

### Fixed

- Submit Classic/Original Blackboard assignments with a fresh, target-validated
  HTTP form and one multipart POST using the CAS session. Retain reviewed hashes,
  confirmation and new-attempt read-back; no Playwright or public REST upload
  authorization is required. Text/comments use the form's exposed editor fields.
- Handle an initial attempts-list 404 as empty only after verifying the exact
  accessible assignment and its blank first-submission view form. Other errors
  and later-page failures remain errors.
- Preserve submission failure stage and sanitized upstream status/path. Never
  automatically replay a submission POST, including across HTTP redirects.
- Use a portable file URL for the offline submission fixture on Windows.

### Validation

- An authorized Original file resubmission passed live CLI submission and REST
  read-back on 2026-09-11. Text submission and first-submission 404 recovery remain
  covered by isolated HTTP fixtures.

## [0.11.0] - 2026-09-07

### Added

- Added Blackboard content trees, rosters, message and discussion reads,
  submitted-file downloads, cross-course assignment/grade summaries, and
  guarded preview/apply commands for messages, discussion posts/replies and
  file or text assignment submissions. Remote writes remain fixture-tested
  and require an exact reviewed payload plus explicit confirmation.
- Added per-service authentication checks and ephemeral, manual Blackboard
  browser authentication for read-only fallback workflows.

- Expanded the public NCES integration with exact course-code resolution,
  teacher profiles, course rating statistics, filtered review pagination, and
  typed MCP tools. NCES-generated summaries are explicitly labelled as
  community AI summaries rather than official course information.
- Added `bb announcements` to aggregate visible system and course
  announcements while preserving successful results and reporting inaccessible
  courses as partial failures.
- Extended `online search` with a fixed-allowlist `manual` section covering
  selected SUSTech Online service, study, transport, life, facility, and
  calendar guidance with source, freshness, and CC BY-SA metadata.

- Added public `talks list` and `talks search` commands for official SUSTech
  homepage lectures, showing upcoming events by default and all currently
  displayed events with `--all`, with source metadata and text/JSON/JSONL output.

- Added normalized lecture/lab selection bundles with explicit component,
  credit-bearing, mutation-ID, task-RWH, and read-back contracts.
- Added bounded `tis selection reconcile` reads for uncertain enrollment,
  cart, drop, and bid outcomes.

### Changed

- Daily context includes the latest visible Blackboard announcement while
  retaining Shanghai timezone, empty/partial source states and public-source
  failure handling.

- NCES browse sorting now uses the upstream server-side sort, and NCES search
  supports typed course, teacher, and review result pages.
- The local MCP surface now exposes `42` typed public/local read-only tools.

- Made planning-oriented availability, enrollment, degree-progress, and
  degree-missing JSON use documented minimum-data projections; grade-free
  output is the default.

- Refined `context` into a Shanghai-time daily snapshot with structured current,
  next and today's classes, teaching-week parity and makeup details, explicit
  empty/unavailable sources, and weather/AQI at normal detail level. Environmental
  observations retain source timestamps and freshness; public source failures
  no longer prevent a partial snapshot. Non-today live snapshots are rejected.

### Fixed

- Made the context outage regression deterministic with isolated offline
  fixtures so ordinary CI no longer depends on the public calendar network.
- Invalid numeric HTML entities no longer crash text normalization.

- Corrected terminal-table alignment for Unicode Roman numerals, ellipses,
  and combining characters, and kept grapheme clusters intact during truncation.
- Made `auth status` use a metadata-only macOS Keychain lookup instead of
  reading the stored password, and bounded credential-helper subprocesses to
  five seconds with a structured `CREDENTIAL_STORE_TIMEOUT` status.
- Linux Secret Service writes now require an immediate verified read-back and
  report actionable locked-collection, D-Bus-session, and access-denied states.

### Security

- Browser-backed Blackboard reads validate every redirect before sending
  cookies and enforce cookie expiration and path boundaries.

- Selection transport ambiguity now returns an explicit non-retriable outcome
  with a local correlation ID, while raw upstream mutation and personal
  selection envelopes are excluded from default CLI output.

## [0.10.0] - 2026-08-29

### Added

- Added public `online talks` and institutional `online contact` reads from
  selected SUSTech Online pages, retaining community authority, source URL,
  source update/fetch time, and freshness advisories in structured output.
- Added a local `sustech-mcp` `stdio` server with `33` typed public/local
  read-only tools, `5` static JSON resources, `5` JSON resource templates, and
  `4` prompts; it requires no hosted service, supports `--help` and
  `--version`, and reuses CLI JSON output.

### Security

- MCP uses a typed command allowlist and rejects remote mutations, persistent
  local TIS-plan edits, authenticated personal data, local private state,
  browser/interactive flows, confirmation/output overrides, stdin secrets,
  explicit credential files, secret reveal, command changes, timeouts, and
  oversized inputs or outputs. Client cancellation now terminates the
  underlying CLI subprocess.
- MCP resource templates now validate command names and identifier/path
  variables before the CLI subprocess starts, instead of leaving malformed
  template values to fail later inside downstream handlers.

## [0.9.0] - 2026-08-28

### Added

- Added `academic changes BEFORE AFTER` and the one-shot `academic watch
  --state PATH` workflow for conservative snapshot comparison and guarded local
  baseline refresh.
- Added `sustech describe COMMAND...` for structured usage, option, capability,
  and consequence metadata without parsing human help text.
- Added Context v2 live aggregation for TIS schedule, exams, evaluations,
  Blackboard deadlines, weather, air quality, and library opening status, with
  explicit per-source states.
- Added read-only `tis plan explain` and `tis plan recommend` helpers with
  conservative degree relevance, seat and timetable evidence, and NCES
  advisory signals.
- Added real public Primo catalog search and detail reads plus an explicit
  `--browser [--interactive]` fallback using an ephemeral local browser session.

### Changed

- Made eHall and library-booking create previews check exact room availability
  and fail closed when calendar, open-time, or reservation evidence is malformed
  or ambiguous.
- Stabilized time-dependent booking tests and expanded command, snapshot,
  Context, course-decision, catalog, and mutation regression coverage.
- Updated repository documentation and the bundled `skills/sustech-cli/SKILL.md`
  for the new read-only workflows and existing preview/confirm/read-back
  boundaries.

### Security

- Kept Primo browser authentication human-only: the CLI accepts no browser
  credentials, never solves CAPTCHAs, persists no cookies, and redacts secrets
  from browser diagnostics.
- Rejected academic watch state paths whose file or parent components are
  symbolic links.

## [0.8.4] - 2026-08-27

### Added

- Added a branded terminal dashboard for a bare `sustech` invocation, with
  masked account and credential-store status plus context-aware quick-start
  commands.
- Added the SUSTech torch and wordmark to human-readable `sustech version`
  output, with color limited to compatible interactive terminals. Explicit
  help and machine-readable output remain unchanged.

## [0.8.3] - 2026-08-27

### Changed

- `tis degree missing` now prints a prominent warning that TIS data may be
  incomplete or inconsistent and that the student's applicable official
  cultivation plan is the primary reference.
- The JSON report now includes a structured `advisory` object directing
  discrepancies or uncertainty to the department secretary or Teaching
  Affairs Office (教学工作部).
- Updated the repository skill and documentation to describe degree progress
  as TIS-reported guidance rather than a final or authoritative determination.

## [0.8.2] - 2026-08-27

### Fixed

- The derived `tis degree missing` classifier now leaves same-name required
  courses unresolved when the matching grade or enrolled-course row lacks a
  reliable course code, instead of guessing by name and risking a false
  pass/in-progress classification.

## [0.8.1] - 2026-08-27

### Added

- Added `tis degree missing`, a one-command advisory report derived from the
  authenticated student's structured TIS degree progress, grade history, and
  current enrollment.
- Added explicit result groups for definite missing required courses,
  in-progress required courses, category/module choice gaps, and manual-review
  cases.

### Changed

- Current enrollment defaults to TIS current-term metadata, with an explicit
  date-based fallback status and optional `--semester` override.
- Unknown grades, conditional notes, overlapping requirements, and unavailable
  secondary sources now remain unresolved instead of being forced into an
  exact missing-course list.
- Updated the repository skill and degree-progress documentation to route
  exact-course questions to the new command while preserving the authority
  boundary between TIS progress, derived guidance, and local JSON audits.

### Notes

- The classifier is covered by fixtures for retakes, current enrollment,
  name fallback, unknown results, and partial sources. Fresh live TIS QA remains
  subject to the interactive CAS challenge described in the 0.8.0 notes.

## [0.8.0] - 2026-08-27

### Added

- Added `tis degree progress` for the authenticated student's structured,
  TIS-calculated cultivation-plan summary, credit-category constraints, module
  gaps, and optional course-level details.
- Added `bb calendar` for typed Blackboard calendar-item reads with date,
  course, and item-type filters, including bounded long-window pagination and
  partial-failure reporting.
- Added `bb calendar-link set/show/fetch/delete` for Blackboard's native shared
  iCalendar feed. Links are accepted only through stdin, validated before
  storage, kept in a separate operating-system keyring namespace, and masked by
  default.

### Changed

- Distinguished the official personalized TIS progress snapshot from the
  existing user-supplied local JSON `tis degree audit` workflow.
- Added explicit detection of the current interactive CAS slide CAPTCHA. The
  CLI now returns `CAS_INTERACTIVE_CHALLENGE_REQUIRED` before password
  submission instead of attempting to bypass the challenge.
- Hardened Blackboard calendar-feed redirects, size and content validation,
  token redaction, and machine output; unnecessary internal creator IDs are no
  longer exposed in normalized calendar items.
- Updated the repository-shipped `sustech-cli` agent skill and documentation for
  the new calendar and degree-progress workflows.

### Notes

- TIS degree progress and Blackboard native-feed handling are covered by
  protocol, normalization, keyring, and CLI fixtures. Fresh live TIS/Blackboard
  QA was limited on 2026-08-27 by the interactive CAS challenge.
- The public curriculum PDF mirror remains a historical/offline fallback; PDF
  rules are not silently substituted for the student's live assigned TIS plan.

## [0.7.0] - 2026-08-27

### Added

- Added `doctor` for structured diagnostics with per-service status reporting and optional live checks.
- Added guarded open-access PDF downloads through `papers fetch-oa`.
- Added persistent local TIS planning through `tis plan`, including saved course choices, blocked periods, preferences, and solver handoff.
- Added `tis degree audit`, which evaluates completed coursework against a user-supplied local JSON requirements file and keeps ambiguous or unsupported cases unresolved instead of guessing.
- Added TIS live classroom views and guarded apply paths for cart, drop, and bid operations with preview/apply separation, explicit `--confirm`, and post-write readback.
- Expanded `tis ical` from schedule export to a multi-source export that can also include exams, Blackboard deadlines, and academic-calendar holidays.
- Added Blackboard `bb deadlines`, `bb search`, and `bb sync`; hardened the existing attachment, attempts, and guarded Classic/Original assignment submission flows.
- Added `profile show`, `profile export`, `academic snapshot save`, and `academic snapshot diff` for conservative local academic reporting and offline comparison.
- Added guarded booking, library booking, and PMS mutation workflows with explicit apply commands.
- Added the repository-shipped agent skill at `skills/sustech-cli/SKILL.md`.

### Changed

- Expanded the self-describing CLI surface so `capabilities` and `consequences` cover the new commands and confirmation boundaries.
- Hardened local file writes for exports and downloads with no-overwrite defaults, symbolic-link rejection, digest verification where applicable, and private-permission handling for saved reports.
- Improved portability and safety across macOS, Linux, and Windows, including credential-store handling, confirmation helpers, and Windows local-write fixes.
- Updated documentation for the broader guarded workflow model and the larger authenticated command surface.

### Notes

- Blackboard native calendar subscription URLs are not exposed by the CLI in this release. Calendar export is provided through `tis ical`.
- `tis degree audit` is a conservative local audit, not an official server-side degree audit. It requires a local JSON requirements document and intentionally fails closed on unclear matches.
- This release includes broader fixture coverage and selected opt-in live smoke checks for read flows, but it should not be read as full live end-to-end verification for every command or mutation path.
