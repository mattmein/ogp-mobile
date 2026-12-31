# ADR-009: Staying signed in without a server

**Status:** accepted (owner's request, December 2026)

**Context.** Google gives a web app without a server a token for about an hour and nothing to renew it with
(ADR-002). The app also kept it in `sessionStorage` only, so it was gone whenever the phone had closed the app.
"Anmelden zum Abgleichen" stood in the corner most of the time.

**Decision.**

1. *The token outlives the closed app.* It is kept in `localStorage` until its hour is over.
2. *The app renews it on its own.* It goes to the same address of Google's with `prompt=none`: Google shows
   nothing and sends the page back at once, with a token if the browser is signed in there, else with
   `interaction_required` (seen in Google's own answers, December 2026).
3. *When:* at the start, when the app comes to the front, and after an entry. Never while a form or the
   page of a plant is open, or a place is being picked, and not in the middle of several ticks. At the start
   the app waits a second at most, then the plan opens as it is.
4. *Nothing is lost on the way.* Entries are stored before anything else happens. Tab, month, area, the plant that
   was tapped and the place in the list travel along in `sessionStorage` and are there again afterwards.
5. *Never away from the plan into nowhere.* Before it leaves, the app asks whether Google can be reached. In a
   garden with a poor network the browser's error page would take the place of the plan.
6. *Once, not in circles.* The permission to go on its own is withdrawn before leaving, and only a token brings it
   back. If Google says no or does not answer, the tap on "sign in" is left. The same goes for tokens
   that last less than ten minutes.
7. *The account is remembered.* The app asks Drive for the address of the account and sends it along as
   `login_hint`, so that Google need not ask which one is meant. It stays on the device and goes to nobody but
   Google. Signing out forgets it, and the next sign-in offers all accounts.

**Consequences.**

- About once an hour the page reloads, which takes a moment.
- A tap is needed only after Google has ended the session in the browser, or its data was deleted. Safari does that
  after seven days for pages that are not on the home screen.
- Whoever holds the unlocked device reaches the plan for up to an hour without going over Google. The right is
  still `drive.file`: only files that were picked or made in this app.
- Tested against a stand-in for Google. Whether an iPhone lets the app on the home screen go there and back
  on its own has to be tried on one. If not, the tap is left as before.

**Considered.** A server of our own would get a refresh token and end the matter. It would have to be run and
paid attention to, and would hold lasting access to everybody's files. A hidden frame or Google's
own sign-in script would avoid the reload, but the first needs cookies that Safari blocks, and the second opens a
pop-up, which needs a tap.
