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

* Everything you type is saved in your browser (`localStorage`) right away.
* **Export results.json** downloads the current results.
* To publish them for everyone: commit the file as `data/results.json`
  (e.g. GitHub → *Add file → Upload files*). GitHub Pages redeploys in about a minute,
  and visitors see the new results. Visitors who have local edits get a "newer published results" banner.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy on GitHub Pages

Settings → Pages → *Deploy from a branch* → `main` / root.
