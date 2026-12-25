# ADR-002: Google Drive without a server, and replaying changes

**Status:** accepted (Google Drive is the owner's choice, December 2026)

**Context.** A few people with their own Google accounts share one `.ogp` file. The desktop app edits it
through Google Drive for desktop; it knows nothing of this app and does not notice foreign changes. The
app has no server. Facts that limit the design:

- A browser app cannot keep a secret, so Google's code flow with refresh tokens is not available to it.
- Drive v3 documents no "write only if unchanged" for file content: the last upload wins.
- The desktop drops keys it does not know, so the file cannot carry sync data of our own.

**Decision.**

1. *Sign-in:* redirect with `response_type=token`. The token lasts about an hour and stays in memory and
   `sessionStorage`. `state` is checked, and the token is removed from the address at once. Google and the
   OAuth BCP advise against this flow where a server exists; here the alternative would be to run one. A
   redirect instead of a pop-up, because pop-ups are unreliable in apps on the iOS home screen.
2. *Rights:* only `drive.file`. The app sees the files that were picked in Google's dialog, nothing else.
3. *Changes, not copies:* an entry is stored as an operation (`HarvestOp`) and replayed on the newest
   content of the file. An entry has a stable id, so replaying twice does nothing.
4. *Trust no upload:* right before an upload the file is read again. After it, the revision list shows
   whether somebody wrote in between; what was overwritten is merged back in. An operation leaves the
   queue only when the content in the cloud shows it.
5. *Ask, do not decide:* if two people changed the same entry, the user chooses.
6. *Ledger:* each device remembers what it has entered. If the desktop saved over it, the app offers to
   enter it again; it does not do so by itself, because the entry may have been deleted on purpose.

**Consequences.**

- About once an hour a tap on "sign in" is needed. Entries wait on the device until then.
- The safeguard needs Drive's revision list. Without it the app says "saved, but not double-checked".
- New harvest entries do not get lost silently: they are in the file, in the queue, or reported as missing.
- What stays open, because the last upload always wins:
  - Between an upload and its check others see a file without the overwritten change. If the app is closed
    in that moment and never opened again, the change is only left in Drive's revisions.
  - When several devices save within seconds, a *corrected* entry can fall back to its earlier value, and a
    deletion can be undone. The same happens to a correction that an open desktop saves over. Nobody is
    told, because the ledger compares ids.
  - An upload whose connection broke may be applied by Google later and replace newer work.
- All of this is tested against a stand-in for Drive (`tests/support/fakeDrive.ts`), not against Google.
  Whether the real revision list is complete and prompt decides how good the repair is.
- The desktop side of the problem can only be solved in the desktop app (watch the file, or compare
  before saving).

**Considered.** Dropbox offers a conditional upload and OneDrive an ETag, which would make step 4 shorter;
the people involved use Google Drive. The `drive` scope would save the file dialog, but needs Google's
review and would open everybody's whole Drive to the app.
