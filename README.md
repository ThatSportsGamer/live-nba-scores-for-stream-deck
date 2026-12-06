# Live NBA Scores: Stream Deck Plugin

![Live NBA Scores in action](assets/LiveNBAScoresThumbnail.png)

A Stream Deck plugin that shows live basketball scores directly on your keys—**NBA, WNBA, NBA G League, and Division I men's and women's college basketball**. Two actions: **Live NBA Scores** tracks one team per key, and **Live NBA Scoreboard** fills your keys with today's games for a league. Keys update automatically every 30 seconds.

![Live NBA Scores Plugin](https://img.shields.io/badge/Stream%20Deck-Plugin-blue) ![Version](https://img.shields.io/badge/version-1.2-green) [![Elgato Marketplace](https://img.shields.io/badge/Elgato-Marketplace-black)](https://marketplace.elgato.com/product/live-nba-scores-8f051659-5306-4f5f-b1ff-c91aa8ecc0ea)

---

## Features

- **Five leagues:** NBA, WNBA, and G League (76 teams), plus Division I men's college (365 teams) and women's college (363 teams)
- **Search by name or city:** type a team or location in the settings panel for instant results across every league (college results are tagged NCAA M or NCAA W); searching an NBA team also surfaces its G League affiliate (e.g. "Pelicans" finds Laketown Squadron)
- **Browse by league:** pick a league, then a division (NBA) or conference (WNBA, G League, college), then a team
- **Live scores:** shows away score, home score, period, and game clock while a game is in progress, plus Halftime and End of Quarter. Men's college games show the half (`1st`, `2nd`); everything else shows quarters
- **Crunch time:** the clock turns red in the last 2:00 of regulation (the 4th quarter, or a men's college 2nd half) and overtime, and the key refreshes every 15 seconds instead of 30
- **Lead-change and tie flash:** when the lead flips, the key blinks in the new leader's color and shows a short card with the margin (NY / UP 3); when the game gets tied, it blinks in the tying team's color and shows TIED / 88-88 (basketball scores change too often to flash on every basket)
- **End-of-game fireworks:** a short celebration in the winning team's colors when the game goes final
- **Pregame:** the two teams stacked (`BOS` over `@ NY`) and the tip-off time; on off days, your team's next game with its day and time
- **Off days:** shows your team's next scheduled game (matchup, date, and time) up to two weeks out; past that, the team over "Offseason"
- **Final scores:** "Final", "Final/OT", or "Final/2OT"
- **Gamecast shortcut:** press any key to open that game in ESPN Gamecast (the box score once the game is final)
- **Custom link:** optionally send key presses to a link of your choice (like a regional broadcast page) once the game has started
- **Custom background color:** set a per-key background color and opacity
- **No-flicker updates:** keys only redraw when the display actually changes
- **Multi-key support:** add as many team keys as you want; keys in the same league share one scoreboard request
- **Live NBA Scoreboard action:** a second action that lays out today's games for the NBA, WNBA, G League, or college (the AP Top 25 or one conference), one game per key, with lead-change flashes. Different boards can live on different pages (or share one, each with its own background color)

---

## Recent Updates

**v1.2.0.1**
- Every league now shows the live clock the same way, clock first and then the period, with no leading zero: "8:16 3rd", "3:10 OT", "2OT". Quarters read "1st" to "4th" instead of "Q1" to "Q4", and between quarters the key reads "End 1st"
- Inside the final minute the clock reads "0:45" instead of "45.2"
- Fixed: if a Scoreboard can't load, its keys show their own league (WNBA, NCAA M...) over "Err" instead of always "NBA"

**v1.2.0.0**
- New: Division I men's and women's college basketball. Pick "Men's college (D-I)" or "Women's college (D-I)" under League, then a conference and a school, or just search (results are tagged NCAA M and NCAA W). All 365 men's and 363 women's teams
- Men's games show the half ("8:01 1st", "1:12 2nd", Halftime), women's games show quarters. The clock turns red in the last 2:00 of regulation and overtime
- New on the Scoreboard: for college, a Show list picks the AP Top 25 (a game shows if either team is ranked) or one conference, and Order sorts by tip-off time or by ranking
- Lead-change flashes and fireworks use each school's own colors

**v1.1.6.0**
- New: preseason games get a green PRE day line: "PRE Today" on game day, "PRE Sun" within the week, and "PRE 10/5" further out. Works for the NBA, WNBA, and G League
- New: in the offseason, a team key shows the team over "Offseason" instead of "No Game". Off days now look ahead two weeks for the next game (it used to show the next game however far out); nothing in that window counts as the offseason
- New: an offseason Scoreboard shows the league over "Offseason" on its first key, with the rest blank

Older updates: see the full version history in [CHANGELOG.md](CHANGELOG.md).

---

## Requirements

- [Elgato Stream Deck](https://www.elgato.com/stream-deck) hardware
- [Stream Deck software](https://www.elgato.com/downloads) version 7.1 or later (Mac or Windows)
- No account required—the plugin uses ESPN's free public scoreboard API

---

## Installation

**Elgato Marketplace (recommended)**

1. Open **[Live NBA Scores on the Elgato Marketplace](https://marketplace.elgato.com/product/live-nba-scores-8f051659-5306-4f5f-b1ff-c91aa8ecc0ea)** and install it from there
2. The plugin will appear in the Stream Deck action picker under **Live NBA Scores**

**Manual install**

1. Download the latest **`Live NBA Scores.streamDeckPlugin`** from the [Releases](../../releases) page
2. Double-click the file—Stream Deck will install it automatically

---

## Setup

1. Drag the **Live NBA Scores** action onto any key
2. In the settings panel on the right, either:
   - Type your team's name or city into the search box and pick it from the results, or
   - Choose a league (NBA, WNBA, G League, Men's college (D-I), or Women's college (D-I)), optionally a division or conference, then your team
3. Choose what pressing the key opens—**ESPN Gamecast (free)** or a **Custom Link**
4. (Optional) Turn on a custom key background color

The key loads your team's game within a few seconds and refreshes every 30 seconds from there.

**Scoreboard:**

1. Drag the **Live NBA Scoreboard** action onto as many keys as you want. 15 keys fits any NBA night
2. In the settings panel, pick the league (NBA, WNBA, G League, or a college league; for college, also what to show and the order), the fill order, whether finals move to the end, and an optional background color. Changes apply to the whole board the key is part of

---

## What the Key Shows

![Live NBA Scores key states](assets/button-states.png)

**Before the game** (later in the week; the day is gray):
```
BOS
@ NY
Thursday
7:30 PM
```

**Game day:**
```
BOS
@ NY
7:30 PM
```

**Live game:**
```
BOS 58
NY  61
4:32 3rd
```
The clock line turns red in the last 2:00 of regulation and overtime. Between periods it reads `Halftime` or `End 1st`. Men's college games read the half instead of the quarter (`4:32 2nd`). Inside the final minute the clock reads `0:45`.

**Final score:**
```
BOS 117
NY  121
Final/2OT
```

**Off day** (your team's next game—the weekday, or the date when it's a week or more away):
```
BOS
@ NY
Thursday
7:30 PM
```

**Preseason** (a green PRE day line: `PRE Today`, the weekday within the week, or the date further out):
```
BOS
@ NY
PRE Sun
7:30 PM
```

**Offseason** (nothing scheduled in the next two weeks):
```
 NY
Offseason
```
Pressing the key in this state opens the team's schedule on ESPN.

---

## The Scoreboard

![Live NBA Scoreboard showing a night of games](assets/LiveNBAScoreboardInAction.png)

Each **Live NBA Scoreboard** key is one of today's games, in tip-off order. The keys look and act just like the team keys above: lead-change and tie flashes with their cards, the red crunch-time clock, and fireworks at the final.

- **League:** NBA, WNBA, G League, Men's college (D-I), or Women's college (D-I), set per board. The dropdown shows the most keys each pro league can need (NBA: 15, WNBA: 7, G League: 15)
- **College: Show and Order:** a college board shows either the **Top 25** (the AP poll; a game shows if either team is ranked, up to 25 keys) or **one conference** (up to as many keys as it has teams, e.g. Big Ten: 18). **Order** is tip-off time or ranking (the best-ranked team in each game first). Keys don't show the rankings
- **More games than keys:** the last key shows `+N more`. **More keys than games:** the extra keys show `No Game`. Pressing either opens ESPN's scoreboard for that league (or conference)
- **Fill order:** top-to-bottom (default) or left-to-right. **Finals last:** optionally move finished games to the end
- **Tip for smaller Stream Decks** (Mini, Neo, a 15-key MK.2): turn on finals last, so live and upcoming games keep their keys and finished games move to the `+N more` key.
- **Day change:** the board keeps today's games until 5:00 AM Eastern (2:00 AM Pacific), then moves to the next day. On a day with no games it shows the next game day's schedule (each key shows the day and time on their own lines). It looks two weeks ahead at most; with nothing in that window, the first key shows the league over `Offseason` and the rest go blank.
- **Multiple boards:** each key remembers its own settings, so different pages can show different leagues, and boards can share a page too: give each its own background color to tell them apart. Keys with the same settings join one board even if they don't touch. A settings change covers the key and every touching key with the same settings, so leave a gap if you want to change one group on its own. New Scoreboard keys start with "Select A League" until you pick one, and changing one key only changes that key (keys placed side by side with the same settings still move together)
- **Multiple Stream Decks:** each deck (including a Virtual Stream Deck or Stream Deck Mobile) gets its own boards

---

## How It Works

The plugin reads [ESPN's public scoreboard API](https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard) for today's date (read in Eastern time, rolling over at 5:00 AM Eastern, so late West Coast games stay on the key). One scoreboard request per league is shared by every key (college keys ask for their own conference's games, so the response stays small)—team keys and Scoreboard keys alike—at most every 20 seconds. On days your team doesn't play, it looks up the team's next game from ESPN's team schedule (checked at most hourly). No API key or account is required, and the plugin uses only Node.js built-in modules.

Team lists in the settings panel refresh from ESPN, so relocations, new G League clubs, and conference moves show up without a plugin update. College teams and their conferences come from ESPN's standings. NBA → G League affiliations are hand-maintained, since ESPN doesn't publish them.

---

## Uninstalling

Open Stream Deck → Preferences → Plugins, select **Live NBA Scores**, and click the **−** key.

---

## Contributing

Bug reports and feature requests are welcome—open an [Issue](../../issues) to get started.

---

## Disclaimer

This plugin is not affiliated with, endorsed by, or sponsored by the NBA, WNBA, NBA G League, NCAA, ESPN, or any team or school. All data is sourced from ESPN's public scoreboard API and is subject to ESPN's terms of use. This plugin is intended for individual, personal, non-commercial use only.

---

## Credits

Created by **T.J. Lauerman aka ThatSportsGamer**

Created with Claude Cowork by Anthropic

Data provided by [ESPN](https://www.espn.com/nba/)
