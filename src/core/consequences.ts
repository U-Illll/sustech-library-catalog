export type ConsequenceSeverity = "low" | "medium" | "high" | "critical";

export interface Consequence {
  operation: string;
  severity: ConsequenceSeverity;
  irreversible: boolean;
  whatChanges: string;
  risk: string;
  verification: string;
  availability: "implemented" | "preview-only" | "unavailable";
}

export const CONSEQUENCES: readonly Consequence[] = [
  consequence("credentials.store", "medium", false, "Stores one verified account password in the operating-system credential store and records non-secret profile metadata.", "Selecting the wrong account or profile can make later authenticated commands target an unintended identity.", "Run auth status for the exact profile and confirm the masked SID and persistent backend.", "implemented"),
  consequence("credentials.delete", "medium", false, "Deletes one local credential profile and its cached service sessions.", "Automations using that profile will stop authenticating until credentials are stored again.", "Run auth status for the exact profile and confirm it is no longer configured.", "implemented"),
  consequence("profile.export", "medium", true, "Writes a whitelisted student profile report to an explicit local JSON path.", "The report contains personal academic data, and --overwrite can replace an existing local file.", "Verify the returned absolute path, schema version, masked SID, and per-source statuses; on POSIX also verify mode 0600, while Windows uses destination ACLs.", "implemented"),
  consequence("academic.snapshot.save", "medium", true, "Writes a versioned academic-state snapshot to an explicit local JSON path.", "The snapshot contains personal academic data, and --overwrite can replace an existing local file.", "Verify the returned absolute path, schema version, digest, and per-source statuses; on POSIX also verify mode 0600, while Windows uses destination ACLs.", "implemented"),
  consequence("tis.ical.export", "medium", true, "Writes selected timetable, exam, deadline, or holiday events to an explicit local iCalendar path.", "The file can expose schedule data, and --overwrite can replace an existing local file.", "Verify the returned absolute path, event count, source statuses, omissions, and SHA-256 digest.", "implemented"),
  consequence("tis.enroll", "high", false, "Adds one exact course section to the student's TIS enrollment.", "The target may be wrong or conflict with the intended timetable.", "Read the enrolled schedule back and match the exact RWH.", "implemented"),
  consequence("tis.drop", "critical", true, "Drops one exact enrolled course section.", "A released seat can be taken immediately and may not be recoverable.", "Read the enrolled schedule back and confirm the exact RWH is absent; do not retry automatically if verification is inconclusive.", "implemented"),
  consequence("tis.cart.update", "low", false, "Changes the student's selection cart.", "A later enrollment plan may use stale cart state.", "Read cart/enrolled state back and match the exact RWH plus TIS ID.", "implemented"),
  consequence("tis.bid", "high", false, "Changes the bid assigned to one or more selectable course sections.", "A wrong bid can reduce the chance of obtaining a course or oversubscribe the round budget.", "Read cart/enrolled plus round state back and match the exact RWH and bid values.", "implemented"),
  consequence("tis.evaluation.save", "medium", false, "Saves draft answers for one TIS teaching evaluation page by page.", "A wrong answer, course, or draft state can persist on the server; unsupported forms and closed windows are refused before writing.", "Read the evaluation form back and compare every saved answer with the submitted answer map.", "implemented"),
  consequence("tis.evaluation.submit", "high", true, "Submits a TIS teaching evaluation after validating every required answer.", "Submitted answers may be final and apply to the wrong teacher or course.", "Read the task list back and confirm the exact task reports status 2/5 (已评价).", "implemented"),
  consequence("library.renew", "medium", false, "Renews one borrowed library item, extending its due date and consuming one of the item's limited renewal quota.", "A wrong loan id or an exhausted quota can leave the renewal unapplied or consume the last renewal earlier than intended.", "Read the loan list back and compare the exact loanId's dueDate and renewed count.", "implemented"),
  consequence("blackboard.download", "low", true, "Writes one selected teacher-provided attachment to an explicit local path.", "A wrong destination, combined with --overwrite, can replace an existing local file.", "Use the returned absolute path, byte count, and SHA-256 to verify the saved file.", "implemented"),
  consequence("blackboard.attempt-download", "low", true, "Writes one selected file from a Blackboard assignment attempt to an explicit local path.", "A wrong destination, combined with --overwrite, can replace an existing local file.", "Use the returned absolute path, byte count, and SHA-256 to verify the saved file.", "implemented"),
  consequence("blackboard.sync", "medium", true, "Writes multiple selected Blackboard attachments under an explicit local directory.", "A wrong destination, or reuse with --overwrite, can replace local files while syncing several items.", "Review the returned file list, absolute paths, byte counts, and SHA-256 hashes before using the synced copy.", "implemented"),
  consequence("blackboard.calendar-link.store", "medium", false, "Stores or replaces one private Blackboard calendar subscription link in the operating-system credential store.", "Selecting the wrong profile or link can make later calendar refreshes expose another account's events.", "Run bb calendar-link show without --reveal for the exact profile and confirm the masked link plus persistent backend.", "implemented"),
  consequence("blackboard.calendar-link.fetch", "medium", true, "Optionally writes the personal Blackboard calendar feed to an explicit local iCalendar path.", "The calendar contains personal course events, and --overwrite can replace an existing local file.", "Verify the returned absolute path, byte count, SHA-256 digest, masked source, and profile.", "implemented"),
  consequence("blackboard.calendar-link.delete", "medium", false, "Deletes one private Blackboard calendar subscription link from the operating-system credential store.", "Local refreshes using that profile will stop until the link is stored again.", "Run bb calendar-link show for the exact profile and confirm it reports that no link is configured.", "implemented"),
  consequence("blackboard.submit", "critical", true, "Uploads and submits an assignment attempt.", "The wrong file or assignment can affect grading and may consume an attempt.", "Read attempt status and submitted filename back; retain the receipt when Blackboard exposes one.", "implemented"),
  consequence("blackboard.message-send", "high", false, "Creates one Blackboard course message for the selected recipients in a specific course.", "A wrong course, recipient set, subject, or body can notify unintended classmates or staff.", "Read the created message back and match the exact message ID, recipients, subject, and body.", "implemented"),
  consequence("blackboard.discussion-post", "high", false, "Creates one Blackboard discussion message in a specific course forum.", "A wrong discussion, group, or message body can become visible to classmates or staff.", "Read the created discussion message back and match the exact message ID, body, and status.", "implemented"),
  consequence("blackboard.discussion-reply", "high", false, "Creates one Blackboard reply under a specific discussion message.", "A wrong reply target or body can notify or mislead other course participants.", "Read the created reply back and match the exact reply ID, parent message ID, body, and status.", "implemented"),
  consequence("booking.create", "medium", false, "Creates a campus room reservation.", "It can occupy a limited room slot and affect other users.", "Read the user's meetings back and match the exact room, title, and time.", "implemented"),
  consequence("booking.cancel", "high", true, "Cancels an existing room reservation.", "The released slot may be taken and cannot be guaranteed to return.", "Read the user's meetings back and confirm the exact meeting ID is absent.", "implemented"),
  consequence("library-booking.create", "medium", false, "Creates a library room reservation.", "It uses reservation quota and may block a scarce room.", "Read reservations back and match the exact devId, title, and time window.", "implemented"),
  consequence("library-booking.cancel", "high", true, "Cancels a library reservation.", "The released slot may be taken immediately.", "Read reservations back and confirm the exact reservation ID is absent.", "implemented"),
  consequence("pms.upload", "low", false, "Uploads one local document to the campus print queue without printing it.", "A wrong file or option set can add an unintended document to the remote queue.", "Read print jobs back and match the exact filename plus options.", "implemented"),
  consequence("pms.delete", "high", true, "Deletes one exact queued PMS print document.", "The remote queued copy may be unrecoverable if no local source remains.", "Read the print queue back and confirm the exact job ID is absent.", "implemented"),
  consequence("papers.fetch-oa", "low", true, "Writes one public open-access PDF to an explicit local destination.", "With --overwrite, an existing regular file at that exact destination is replaced.", "Use the returned absolute path, byte count, PDF signature validation, and SHA-256 digest.", "implemented"),
  consequence("ehall.leave.submit", "high", false, "Files one student leave request in ehall and attaches the uploaded evidence file; the system notifies your counsellor and the affected instructors.", "A wrong interval, type, reason, or contact starts a real approval flow; withdrawing may require contacting your counsellor directly, and fabricated reasons are a disciplinary matter.", "Read the pending-approval counter back (the cxxssfywxjsj check must increase) and keep the returned WID; verify the request inside ehall student-leave after submission.", "implemented"),
  consequence("ehall.club.join", "medium", false, "Files one 加入社团 application for the selected club (with optional 个人简介/入社理由).", "A wrong club or wrong statement starts a real approval flow for a club you did not intend to join.", "Read the club's my-applications list (stxx_cxwsqjrdst, LB=1) back and match the generated WID or STID+XH.", "implemented"),
  consequence("ehall.club.exit", "medium", false, "Files one 退出社团 application for the selected club.", "Leaving a club may end your membership and roles once approved, and the club leader is notified.", "Read the club's my-applications list (stxx_cxwsqjrdst, LB=2) back and match the generated WID or STID+XH.", "implemented"),
  consequence("ehall.club.member.invite", "high", false, "Writes an invitation record plus an approval record for one student and calls the member-invite endpoint (optionally emailing the student).", "Inviting the wrong student id, or sending the email variant, notifies unintended people and starts an approval flow.", "Re-read the club member list (T_XG_NKD_STGL_STCY_QUERY) and confirm the invited student id appears.", "implemented"),
  consequence("ehall.club.advisor.invite", "high", false, "Writes an invitation record plus an approval record for one teacher and calls sq_tjzdls (optionally emailing the teacher).", "Inviting the wrong teacher id notifies an unintended teacher and starts an approval flow.", "Re-read the club advisor list (T_XG_NKD_STGL_STZDLS_QUERY) and confirm the teacher GH appears.", "implemented"),
  consequence("ehall.club.member.role", "high", false, "Changes one member's role between 副社长 and 成员 via up_zw.", "Granting or revoking a vice-president role changes club management rights and can exceed the three-vice-president limit.", "Re-read the club member list and confirm the member WID reports the requested ZW/ZW_DISPLAY.", "implemented"),
  consequence("ehall.club.member.remove", "high", true, "Deletes one member record from the club via scyqjl plus T_XG_NKD_STGL_STCY_DELETE.", "A removed membership record may not be restorable through the CLI, and the wrong student can lose their club membership.", "Re-read the club member list and confirm the member WID is gone (or no longer active).", "implemented"),
  consequence("ehall.club.advisor.remove", "high", true, "Deletes one advisor record from the club via scyqjl plus T_XG_NKD_STGL_STZDLS_DELETE.", "A removed advisor record may not be restorable through the CLI, leaving the club without a recorded guidance teacher.", "Re-read the club advisor list and confirm the advisor WID is gone.", "implemented"),
  consequence("ehall.club.founding.submit", "high", false, "Saves the club record and submits the 成立社团 application via STSQCL/submit_stxx, then reads the flow state back.", "Submitting starts the formal founding review flow with the current record and charter; a missing or wrong charter/record can get the application rejected.", "Read STSQCL/getFlowCache.do back and confirm the flow steps exist; inspect the club record relays afterwards.", "implemented"),
  consequence("ehall.syjy.register", "medium", false, "Files one 书院教育 course-project registration (报名立项) for the student and a course project in ehall.", "A wrong course project (KCLXID) files the registration against another class group or advisor; a duplicate record can confuse the counsellor review.", "Read the registration list back (T_XG_NKD_SYJY_KCBM_QUERY with XSID+KCLXID) and confirm the exact WID plus BMZT status.", "implemented"),
  consequence("ehall.syjy.submit", "high", true, "Uploads one local assignment file to the ehall file API and writes its URL plus submit time into the 书院教育 submission record.", "The wrong file, encounter assignment, or filename convention can affect grading, and the school treats the submitted copy as final.", "Read the submission row back (T_XG_NKD_SYJY_ZYTJJL_QUERY with WID) and confirm ZYFJ equals the returned URL and TJSJ is set.", "implemented"),
] as const;

export function consequenceByOperation(operation: string): Consequence | undefined {
  return CONSEQUENCES.find((entry) => entry.operation === operation);
}

export function formatConsequences(entries: readonly Consequence[]): string {
  return [
    `Consequence-rich operations · ${entries.length}`,
    ...entries.map((entry) => [
      `${entry.operation} [${entry.severity}${entry.irreversible ? ", irreversible" : ""}]`,
      `  ${entry.whatChanges}`,
      `  Risk: ${entry.risk}`,
      `  Verification: ${entry.verification}`,
      `  Availability: ${entry.availability}`,
    ].join("\n")),
  ].join("\n\n");
}

function consequence(
  operation: string,
  severity: ConsequenceSeverity,
  irreversible: boolean,
  whatChanges: string,
  risk: string,
  verification: string,
  availability: Consequence["availability"],
): Consequence {
  return { operation, severity, irreversible, whatChanges, risk, verification, availability };
}
