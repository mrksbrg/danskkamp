# Slaget om Bron: Sverige vs Danmark

*Kampen mellan godhet och ondska.* Landskamp i racketlon.

Live: https://mrksbrg.github.io/danskkamp/

A small static web app for recording results of the Sweden–Denmark racketlon team match.
No build step, no backend: plain HTML/CSS/JS, served by GitHub Pages.
The look and wording come from the poster in `assets/poster.webp`; the page is in Swedish.

## Format

Each day, 8 players per country play (name and year of birth are entered per day):

1. **Singles round 1**: 8 matches
2. **Singles round 2**: 8 matches
3. **Doubles**: 4 matches

Every match is four sets (table tennis, badminton, squash, tennis) to 15 points.
Pairings default to S1–D2, S2–D1, S3–D4, S4–D3, … in round 1 and S1–D1, S2–D2, … in round 2, and can be changed in the app.

## Scoring

Ages are computed as `ageYear` (in the results file, default: the year the file was created) minus year of birth.

| Score | How it is calculated |
|---|---|
| **Points** (the real result) | Sum of all points won by the team during the day |
| **Handicap A** | Points + combined age of the team's 8 players |
| **Handicap B** | Points + ages of the team's players in each match played (a player's age counts once per match they play, starting when the match has any score entered) |

If a match is level after four sets, a **gummiarm** point is played (one tennis point). Its winner gets +1, so the match is won by one point; the app shows a GA column for this.

The handicap scores are shown for fun only and never affect the real result.
The **Overall** tab adds both days together.

## How results are stored

* Results live in `results.json` in the separate repo **[danskkamp-results](https://github.com/mrksbrg/danskkamp-results)**.
  Every save is a commit, so the full history of every change is kept (and anything can be restored from there).
* **Visitors** see the results read-only. The page refreshes by itself every 30 seconds
  (usually up to date within a minute; at worst about five minutes if many visitors share one network).
* **The scorekeeper** taps **🔑 Domarläge** on their phone and types the password (`rackets`; capitals
  don't matter). From then on every change is saved to GitHub a few seconds after typing stops.
  A badge in the corner shows the save status. Each change is also kept in the browser, so nothing is
  lost if the network drops; it is uploaded when the connection is back.
* **Paper protocols:** *Skriv ut protokoll* prints one box per match for the day shown
  (both days from the *Totalt* tab). Keep them as the official backup.

### Setting up the password (once, on a computer)

The app saves with a GitHub token that is stored in this repo *encrypted with the password*
(`key.enc.json`). The token can only write to `danskkamp-results`, never to this site, because the
password is short and could be guessed by a determined person; the worst case is messed-up results,
which can be restored from that repo's history.

1. GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.
2. Expiration: shortly after the event. Repository access: **Only select repositories → danskkamp-results**.
3. Permissions → Repository permissions → **Contents: Read and write**. Nothing else.
4. Copy the token, then in this folder run `pbpaste | node tools/encrypt-key.mjs` (or add another password as an argument).
5. Commit and push `key.enc.json`.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy on GitHub Pages

Settings → Pages → *Deploy from a branch* → `main` / root.
