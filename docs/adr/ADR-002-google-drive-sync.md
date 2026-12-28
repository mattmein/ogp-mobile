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
3. *Changes, not copies:* an entry is stored as an operation (`Op`) and replayed on the newest
   content of the file. An entry has a stable id, so replaying twice does nothing.
4. *Trust no upload:* right before an upload the file is read again, and the upload is written down on the
   device together with the version it was made from. Afterwards the revision list shows whether somebody
   saved in between, also when the app was closed at that moment and is opened a day later. An operation
   leaves the queue only when the content in the cloud shows it. An upload counts as checked only when the
   list reaches up to the current content; until then it stays noted down and the app says "saved, but not
   double-checked". After a week it gives up.
5. *The newest desktop save stands as a whole.* The app never changes the layout (a note's pin aside, ADR-006), and it leaves
   `metadata.modified` alone. So every version of the file names the desktop save it goes back to. (Only the
   link to a new season is written without a new time, so it is part of the name.) If an upload of ours has
   replaced a newer save, that save goes back in full, with the new entries added.
   Layouts are never merged: a merge brought deleted beds back and doubled grouped objects.
6. *Ask, do not decide:* if two people changed the same entry, the user chooses. The answer is stored as an
   operation on top of the other change, so it survives a closed app or an expired sign-in.
7. *Ledger:* each device remembers what it has entered, changed and deleted, with the values before. If the
   file shows one of those again, the app offers to repeat the change; it does not do so by itself, because
   somebody may have taken it back on purpose.

**Consequences.**

- About once an hour, and after closing the app, a tap on "sign in" is needed. Entries wait until then.
- The safeguard needs Drive's revision list. Without it everything still works, but nothing is safe from
  a save made while an upload is running. With a large plan on a slow connection that is many seconds.
- After a real collision the versions since then are downloaded once more, to find the newest save.
- What stays open, because the last upload always wins:
  - Between an upload and its check others see a file without the replaced save. If the desktop opens and
    saves that file before the phone is back, both saves cannot stand. The later one does, and the app
    tells the user to look at the older one in Drive's versions. It also says so when the desktop had the
    older one open all along and nothing is missing, because it cannot tell the two apart.
  - An entry that is deleted or changed while others save, or before a replaced save is back, can
    fall back. The device that did it notices. Nobody notices a change made at the desktop: an entry deleted
    there while a phone still has an upload to check can come back.
  - If somebody puts an old version back by hand while an upload is still to be checked, and that upload
    has replaced a save, the newest save comes back. Doing it once more then stands.
  - An upload whose connection broke may be applied by Google later and replace newer work.
- "Last modified" in the file is the time of the last desktop save. The desktop does not show or use it.
- All of this is tested against a stand-in for Drive (`tests/support/fakeDrive.ts`), with random orders of
  events, and not against Google. Whether the real revision list is complete and prompt decides how good
  the safeguard is.
- The desktop side of the problem can only be solved in the desktop app (watch the file, or compare
  before saving).

**Considered.** Dropbox offers a conditional upload and OneDrive an ETag, which would make step 4 shorter;
the people involved use Google Drive. The `drive` scope would save the file dialog, but needs Google's
review and would open everybody's whole Drive to the app.
