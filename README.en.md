# Garden Plan (ogp-mobile)

*[Deutsche Fassung](README.md)*

A small web app for phones and tablets that opens plans made with
[Open Garden Planner](https://github.com/cofade/open-garden-planner) (`.ogp`):

- **Calendar:** what to start indoors, sow, plant out and harvest in which month, for the whole garden or
  one bed. *Month* is a list, *Year* shows a row of bars for each kind of plant.
  Swipe through the months, beyond New Year too; *Today* brings you back.
- **Bloom and harvest:** if a plant has been given its own periods on the computer, they appear in the
  calendar, including several harvests a year and one set per variety. Harvests can be ticked off, bloom is
  only shown. Plants without dates are left out of the calendar.
- **Fruit & nuts:** trees and shrubs with fruit or nuts that stand in no bed can be selected together at the
  top left, just like a bed.
- **Tasks:** tick off what is done in the calendar, and add your own tasks with *+*, with or without a date
  and a bed. The current month starts with what is overdue. Ticks and tasks also show up on the computer,
  and the other way round.
- **Plan:** the garden in 2D, to pan and zoom. Whatever is due in the chosen month is coloured.
  The *2D | 3D* switch shows it as a simple model: turn it with one finger, zoom and move it with two.
  Blossom, fruit and autumn leaves follow the month.
  You can look and tap into a greenhouse. Colours you set on the computer are used here, too.
  The *Cinema* button shows a finer garden: branching trees with single leaves, grass and warm light. It
  leaves out the coloured marks and needs more computing power.
- **Sun:** the sun button beside *2D | 3D* colours the 2D plan by how many hours of sun every spot gets in the
  chosen month: from blue for shade over green and yellow to orange from twelve hours on, with lines like those
  on a hiking map.
- **Details:** tap a plant, then *Details*: dates, harvest, variety, planting date, notes, site, care, sowing
  and growth on a page of its own, as entered on the computer.
- **Harvest:** enter yields for plants, trees and beds. They are stored in the plan and also appear in the
  harvest report on the computer. Trees of the same kind are numbered from left to right.
- **Journal:** record pests and diseases on plants and beds, and notes with a pin on the 2D plan, each with
  a photo, taken on the spot or chosen from your photos and files. The quickest way is through the buttons
  that appear when you tap a plant or a bed.
  On the computer, the entries are in the same place as those made there.
- **Together:** several people work on the same file in Google Drive.

The app does not change the layout; it only adds the pins of the notes. It runs in the browser, can be put
on the home screen and works without a network; entries are then synced later.

The app speaks German and English. It follows the language of the device, and you can switch on the start page.

## Using it

1. Open the address of the app in **Safari** (iPhone, iPad, iOS 16.4 or later) or **Chrome** (Android).
2. Put it on the home screen: in Safari *Share → Add to Home Screen*, in Chrome *Menu → Install app*.
3. *Open from Google Drive*, sign in, choose a plan. The app only sees files that were chosen here, not the
   rest of your Drive.

The sign-in lasts about an hour and also ends when the app is closed completely. After that, one tap on the
status line is enough. Until then, entries wait on the device. Safari, however, deletes the data of sites that
have not been used for seven days: so put the app on the home screen, and make sure it says *Saved* at the
top. If it says *not double-checked*, the app has not yet been able to find out whether somebody else saved
at the same time. It catches up on that with the next sync.

### Tasks

- A tick counts for the whole kind of plant in that year, not for a single bed. That is how Open Garden
  Planner counts, too. If more plants of the kind stand elsewhere, the app says so.
- Work from the calendar counts as overdue for 14 days, your own tasks until they are done.
- Snoozing and dismissing is only possible on the computer. Snoozed tasks are paler here and carry their
  date, dismissed ones are left out.
- Tasks about the soil and frost warnings are only shown on the computer.
- Periods for bloom and harvest are set on the computer, at the plant. This needs a version of Open Garden
  Planner that knows these periods; the app only reads them.

### Sun map

- It is for the 15th of the month, with a clear sky and on level ground.
- Only what is in the plan and has a height casts a shadow. So the house next door only counts once you have
  drawn it on the computer. The location is set there, too; without it there is no map.
- For raised beds and pots it shows the sun on their soil, not that on the ground beside them.
- It is worked out as in Open Garden Planner, with one difference: here, bare trees let about half of the sun
  through. On the computer they are dense all year, so it shows more shade in winter.

### Photos

Photos only work with plans from Google Drive. With the first photo, *Choose a folder for photos* appears at
the top: tap it and, in Google Drive, choose the folder your plan is in. There the app creates `pest_photos`
and `journal_photos`, which is where Open Garden Planner looks for photos, too. If there are photos from the
computer already, it asks for their folder instead.

- The app scales every photo down to at most 2000 pixels and removes details such as where it was taken.
- Until a photo is in Google Drive, it stays on the device and counts as *not saved yet* at the top.
- The app cannot show photos that were added on the computer or with another Google account. It may only see
  files that were made or chosen in it with this account.
- If you delete an entry, its photo stays in Google Drive, as it does when you delete it on the computer.

### Together with the computer

The plan is in a folder that *Google Drive for desktop* syncs and that is shared with the others as
*Editor*. Open Garden Planner does not notice when the file is changed from outside. Therefore:

- Close the plan on the computer when you are done, and open it again before you go on.
- If it was open while somebody added, changed or deleted something on a phone, the next save on the computer
  overwrites that change. The app on that phone notices the next time it is opened, and offers to repeat it.

### Without Google Drive

*Open file* works on a copy on the device. After adding entries, get it back out with *Export file*. This
copy is not synced with anybody.

## Not tried yet

The app is checked by automatic tests that play the part of Google. The following needs real devices and
accounts and is still to be done:

- signing in, choosing a file and saving with the real Google Drive, especially from the app on the home
  screen of an iPhone or iPad,
- whether Google Drive shows every version in its version list at once (how well saving at the same time is
  noticed depends on it),
- photos with the real Google Drive: whether the app may really write into the folder once it is chosen,
- the camera and the choice of photos on real devices,
- handling and keyboard on a real iPhone, iPad and Android device,
- how smoothly the 3D view runs on real devices, above all with *Cinema*.

Please try it with a **copy** of your plan first.

## Development

You need Node.js 22 or later.

```bash
npm ci
npm run dev                       # http://localhost:5173
npm test                          # logic, file, calendar, geometry, syncing
npm run build                     # type check, and the finished app in dist/
npx playwright install chromium webkit   # once, for the next command
npm run e2e                       # the built app in a browser
```

Structure and rules are in [CLAUDE.md](CLAUDE.md), decisions in [docs/adr](docs/adr).

## Publishing

This is set up once. Only the owner of the Google account can do the Google steps. Menu names in the Google
console change now and then.

### 1. GitHub Pages

With a free GitHub account, the repository has to be public for this.

1. *Settings → General → Danger Zone → Change visibility → Public*.
2. *Settings → Pages → Source: GitHub Actions*.

The app is then at `https://<your-name>.github.io/ogp-mobile/`.

### 2. Setting up Google Drive

In the [Google Cloud Console](https://console.cloud.google.com):

1. Create a new project. Note the **project number** (not the ID) on its home page.
2. *APIs & Services → Library*: enable the **Google Drive API** and the **Google Picker API**.
3. *Google Auth Platform* (formerly *OAuth consent screen*): audience **External**, enter an app name and an
   e-mail address, and add only `.../auth/drive.file` as a scope.
4. *Audience → Publish app*. In the state *Testing*, every person would have to be entered by hand and would
   have to renew their consent every 7 days.
5. *Clients → Create client → Web application*:
   - Authorised redirect URI: `https://<your-name>.github.io/ogp-mobile/`
     (exactly like this, with the slash at the end)
   - for development also `http://localhost:5173/`

   Note the **client ID**. The *client secret* is not needed; please do not enter it anywhere.
6. *APIs & Services → Credentials → Create API key*, then restrict it:
   - Websites: `https://<your-name>.github.io/*`
   - APIs: only the **Google Picker API**

### 3. Storing the values and publishing

On GitHub under *Settings → Secrets and variables → Actions → **Variables***:

| Name | Value |
| --- | --- |
| `VITE_GOOGLE_CLIENT_ID` | client ID from step 5 |
| `VITE_GOOGLE_API_KEY` | API key from step 6 |
| `VITE_GOOGLE_APP_ID` | project number from step 1 |

These values are no secrets, every browser sees them. The restrictions above protect them. After that,
*Actions → Publish to GitHub Pages → Run workflow*.

Without these values the app works, too, but only with files from the device.

## Licence

GPL-3.0-or-later, like Open Garden Planner. The example garden and the plans in `tests/fixtures` come from
Open Garden Planner, and the plant table of the 3D view is generated from it. Preact and three.js (both MIT)
are included, see [public/third-party-licenses.txt](public/third-party-licenses.txt).
