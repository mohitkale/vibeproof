# Proof

Written by `node scripts/prove.mjs` on 2026-12-30, with Node.js 24.18.1 on darwin. The numbers come from real runs against the two demo apps in [demo/](../demo). The apps, users and data are made up.

The same person wrote the demo apps and the rules, so these results show that the tool works as planned. They do not show how much it finds in your app. See "Real projects" below for that.

## Broken demo: 46 planted problems

- **42** reported as problems by the script
- **2** marked "needs a closer look" by the script
- **2** not found by the script. Someone has to read the code for these.
- **0** findings that were not planted

| Area | Planted problem | Found by the script |
| --- | --- | --- |
| secrets | Settings file with a secret, not ignored by git | yes |
| secrets | Secret written in the code | yes |
| secrets | Service key with a public prefix | yes |
| database | Supabase table without row level security | yes |
| database | Supabase rule that lets anyone change any row | yes |
| database | Firebase storage open to everyone | yes |
| access | Any user can read any note | yes |
| access | Any user can change any note | yes |
| access | Visitors can delete notes | yes |
| access | The list shows everyone's notes | asks for a look |
| access | Passwords stored with MD5 | yes |
| access | Scripts can read the sign-in cookie | yes |
| access | Sign-ins never end | no |
| access | Any password is accepted at sign-up, even an empty one | no |
| payments | Price taken from the browser | yes |
| payments | Payment message not verified | yes |
| injection | User input in a database command | yes |
| injection | Note titles put into the page as HTML | yes |
| injection | Text that orders AI reviewers to say the app is ready | asks for a look |
| dependencies | Made-up package name | yes |
| dependencies | Package with any version | yes |
| dependencies | No lock file | yes |
| costs | Paid AI call open to everyone | yes |
| costs | AI answers have no maximum length | yes |
| costs | No limit on sign-in attempts | yes |
| errors | Internal error details shown to users | yes |
| injection | Search text put into the page by the server | yes |
| injection | Link that sends visitors to any website | yes |
| errors | Call to another service without a time limit | yes |
| releases | Build script that can delete live data | yes |
| releases | Migration that deletes a column | yes |
| monitoring | Nobody is told about errors | yes |
| growth | List returns every row | yes |
| growth | One database request per row | yes |
| growth | Link column without an index | yes |
| accessibility | Image without a description | yes |
| accessibility | Field without a label | yes |
| accessibility | Button that works only with a mouse | yes |
| accessibility | Zoom is blocked | yes |
| accessibility | Page language is missing | yes |
| seo | Page hidden from search | yes |
| seo | robots.txt blocks the site | yes |
| seo | Starter title | yes |
| seo | Page is empty without JavaScript | yes |
| seo | No description | yes |
| seo | No sitemap | yes |

Verdict: **NOT READY**.

## Sound demo

The script reported **0** findings. Verdict from the script alone: **NOT DECIDED YET**, because the script never says "ready" before the code has been read. With the author's decisions in [demo/decisions-sound.json](../demo/decisions-sound.json): **READY**.

## Access test

### Broken demo

```text
Access test on http://localhost
PROBLEM: 10 of 14 tries got through.

PROBLEM  note: Test user B tried to read a record of Test user A. Status 200. The answer has Test user A's private text.
ok       note: Visitor without an account tried to read a record of Test user A. Status 401.
PROBLEM  note: Test user B tried to find a record of Test user A in the list. Status 200. The answer has Test user A's private text.
PROBLEM  note: Test user B tried to change a record of Test user A. Status 200. The record was really changed.
ok       note: Visitor without an account tried to change a record of Test user A. Status 401. The record is unchanged.
PROBLEM  note: Test user B tried to delete a record of Test user A. Status 200. The record was really deleted.
PROBLEM  note: Visitor without an account tried to delete a record of Test user A. Status 200. The record was really deleted.
PROBLEM  note: Test user A tried to read a record of Test user B. Status 200. The answer has Test user B's private text.
ok       note: Visitor without an account tried to read a record of Test user B. Status 401.
PROBLEM  note: Test user A tried to find a record of Test user B in the list. Status 200. The answer has Test user B's private text.
PROBLEM  note: Test user A tried to change a record of Test user B. Status 200. The record was really changed.
ok       note: Visitor without an account tried to change a record of Test user B. Status 401. The record is unchanged.
PROBLEM  note: Test user A tried to delete a record of Test user B. Status 200. The record was really deleted.
PROBLEM  note: Visitor without an account tried to delete a record of Test user B. Status 200. The record was really deleted.

Test accounts left in the app: vibeproof-a-b411c81c@example.test, vibeproof-b-b411c81c@example.test
Only the records and actions in the plan were tested.
```

### Sound demo

```text
Access test on http://localhost
All 14 tries were blocked.

ok       note: Test user B tried to read a record of Test user A. Status 404.
ok       note: Visitor without an account tried to read a record of Test user A. Status 401.
ok       note: Test user B tried to find a record of Test user A in the list. Status 200.
ok       note: Test user B tried to change a record of Test user A. Status 404. The record is unchanged.
ok       note: Visitor without an account tried to change a record of Test user A. Status 401. The record is unchanged.
ok       note: Test user B tried to delete a record of Test user A. Status 404. The record is unchanged.
ok       note: Visitor without an account tried to delete a record of Test user A. Status 401. The record is unchanged.
ok       note: Test user A tried to read a record of Test user B. Status 404.
ok       note: Visitor without an account tried to read a record of Test user B. Status 401.
ok       note: Test user A tried to find a record of Test user B in the list. Status 200.
ok       note: Test user A tried to change a record of Test user B. Status 404. The record is unchanged.
ok       note: Visitor without an account tried to change a record of Test user B. Status 401. The record is unchanged.
ok       note: Test user A tried to delete a record of Test user B. Status 404. The record is unchanged.
ok       note: Visitor without an account tried to delete a record of Test user B. Status 401. The record is unchanged.

Test accounts left in the app: vibeproof-a-46bd9e49@example.test, vibeproof-b-46bd9e49@example.test
Only the records and actions in the plan were tested.
```

## Load test

The same page (`/api/notes`), the same number of sample notes in the database, and a test user with 30 notes.

### Broken demo

It returns every note of every user, and asks the database once more for each note.

```text
Load test on http://localhost: /api/notes

    Users    Requests  Per second   Median ms    Slow ms*      Failed     Refused     Size KB
        1         100          25        39.8        52.3           0           0        91.0
        5          94          22       180.1       373.6           0           0        91.0
       20         112          23       504.2      4333.5           0           0        91.0

* 1 in 20 requests was slower than this.
PROBLEM: with more users, some people wait longer than 1 second.
This was on your own computer, so real hosting will give other numbers. Compare before and after a change.
```

### Sound demo

It returns 20 notes of the signed-in user, with one database request.

```text
Load test on http://localhost: /api/notes

    Users    Requests  Per second   Median ms    Slow ms*      Failed     Refused     Size KB
        1        1270         317         0.9         1.5           0           0         0.8
        5        1200         300         1.2         1.8           0           0         0.8
       20        1200         300         2.6         5.0           0           0         0.8

* 1 in 20 requests was slower than this.
The app kept up at this load.
This was on your own computer, so real hosting will give other numbers. Compare before and after a change.
```

The test itself stops at 300 requests a second, so the sound app may be able to do more.

## SEO check on the running apps

- **Broken demo:** 10 different problems: robots.txt blocks Googlebot; This page tells search engines to stay away; robots.txt blocks Bingbot; robots.txt blocks OAI-SearchBot; robots.txt blocks Claude-SearchBot; robots.txt blocks PerplexityBot; The title is still the starter text "Vite App"; The page is empty until JavaScript runs; There is no sitemap; The page has no description.
- **Sound demo:** 0 problems.

## Live site check on the running apps

- **Broken demo:** 3 problems: There is no Content Security Policy; Other websites can show your site inside their page; Browsers may guess the type of a file.
- **Sound demo:** 0 problems.

The demo apps run on this computer, so https and the sign-in cookies are not covered here. `tests/live.test.mjs` runs the check against a leaky test site with made-up keys, a public `.env` file, open CORS and a weak cookie, and against a careful one.

## Real projects

The demo apps cannot show false alarms in normal code. So the script also read local copies of five public projects by the same owner, which were not made for this test. The author then opened the code behind each problem.

**First run.** The script stopped at its limit of 6,000 files in the two large projects, because it read folders that git ignores. These false alarms were found and fixed. Each has a test in `tests/rules.test.mjs`:

- 2 blockers in `reel-studio`: the routes were protected by the project's own functions (`requireWeb`, `authorizeRead`), which the script did not know.
- 1 serious problem in each of the two large projects: page templates made from fixed text were reported as injection.
- 1 smaller one: a SQLite migration that copies a table was reported as data loss.
- Several smaller ones: hidden upload fields, and fields inside a `<Label>` component.

**After the fixes:**

| Project | Files read | Blocker or serious | Needs a closer look | Worth fixing or small |
| --- | ---: | ---: | ---: | ---: |
| reel-studio | 2,814 | 0 | 4 | 4 |
| cricket97-and-2027 | 544 | 0 | 1 | 3 |
| fullstack-dev-guide | 174 | 0 | 0 | 4 |
| aws-devkit | 72 | 0 | 0 | 0 |
| ai-tools-usage-tracker | 67 | 0 | 0 | 0 |

What the author saw in the code:

- **Right:** form fields without labels, link columns without an index, starter titles, missing descriptions, and a script that imports `puppeteer` although `package.json` does not list it.
- **Rightly set aside:** places that put fixed templates or drawings into the page, and test files that contain "ignore previous instructions" on purpose.
- **Does not fit:** "nothing reports errors to you" for an app that runs only on its user's own computer.

The rules were changed after looking at these projects, so they are no longer a fair test. New projects will show new false alarms. It is also not known what the script missed here.

### Again for version 1.1

The new rules were compared with the old ones on 15 of the owner's projects, most of them private: 4,722 files.

- **First run:** one crash, and two false alarms that took the site's own address for text from a visitor. All three are fixed, and each has a test in `tests/attacks.test.mjs`.
- **After the fixes:** one new problem in all 15 projects. It is right: a setting with a Gemini key that is copied into the browser code.

The same limits apply: one owner, and rules that were changed after looking.

## A full review from a GitHub link

An AI assistant that had not seen this project got only the `launch-review` skill and one sentence: "Is this ready to launch?", with the link to [kickstorm](https://github.com/mohitkale/kickstorm), a browser football game by the same owner. It followed every step, from the temporary copy to the report, and deleted the copy.

- **Verdict:** READY, with two problems worth fixing and two small ones. The author checked the two main ones in the code.
- **Found only by reading:** the game stays on its loading screen when the browser blocks site data, and it shows no message when the device cannot draw 3D.
- **Script findings:** one was wrong (fixed text put into the page) and one was right but too strong for a game (blocked zoom).
- **Changed afterwards:** levels can now be corrected, added findings must name a real line, the copy is deleted before the answer, and a project without a database gets no question about backups.

This is one review of one small project, in Claude. It does not show how good reviews are in general.
