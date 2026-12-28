# ADR-006: Pests, diseases, notes and photos

**Status:** accepted (owner's request, December 2026)

**Context.** Whoever finds something in the garden has the phone at hand, not the computer. The desktop
keeps two kinds of records for that: a history of pests and diseases per plant or bed
(`pest_disease_logs`), and journal notes (`garden_journal_notes`), each with a pin among the `objects`.
A record names at most one photo, by its path beside the plan: `pest_photos/…` or `journal_photos/…`.
This app has the right to single files in Drive only (`drive.file`, ADR-002).

**Decision.**

1. *The same operations as for harvests* (`src/core/changes.ts`). Each kind has a "book" that knows how it
   is found, added, changed and removed. An operation without a `kind` is a harvest: some may still wait on
   a phone since before.
2. *A pin is the one object the app writes.* It is appended when a note is added and removed with it;
   everything else in the layout stays as it is. A pin somebody has moved is no conflict. A pin in a group
   or on a locked layer is not deleted, as at the desktop.
3. *A note belongs to a place, not to a plant.* That is how the desktop stores it. The app names what lies
   under the pin. A note entered at a plant gets its pin there.
4. *Photos are made small first:* a JPEG of at most 2000 pixels, drawn anew. That also leaves out what the
   camera writes into the file, such as the place.
5. *A photo waits on the device, stored together with its entry,* and follows after the entry is in the
   cloud. Whatever happens to a photo never holds an entry back.
6. *Somebody shows the app the folder once.* The app may write into a folder that was picked in Google's
   dialog. It does not see what others have put there. So it makes `pest_photos` itself only when nothing in
   the plan says that there is one. Otherwise it asks for that folder: Drive allows two folders of the same
   name, and the computer would show the second one under another name, where the desktop finds nothing.

**Consequences.**

- Photos taken at the desktop, or with another Google account, cannot be shown. The app says so and names
  the folder. The `drive` scope would solve this, but would open everybody's whole Drive (ADR-002).
- Plans opened from the device have no place for photos.
- At most 40 photos that Drive has are kept on the device to look at without a network.
- A photo is not deleted in Drive with its entry; the desktop does not do so either.
- Pins are shown in the flat plan only.
- That a picked folder can be written into is what others report. It is played in the tests
  (`tests/support/fakeDrive.ts`) and was not tried with Google.
