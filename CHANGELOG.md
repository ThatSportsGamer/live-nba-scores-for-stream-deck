# Changelog

Full version history for Live NBA Scores, newest first. The [README](README.md) lists the three most recent updates.

**v1.2.0.2**
- Team keys now look up to 15 days ahead for the next game (25 for college basketball, covering the winter break) before showing Offseason. The Scoreboard looks just as far ahead for the next game day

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

**v1.1.5.0**
- Shorter settings panels (the details are in the README), and the Scoreboard board hint is fixed: it now says how many touching keys a change applies to
- Behind the scenes: the code now says "key" instead of "button" throughout

**v1.1.4.0**
- Fixed: removing a key from a Scoreboard now updates the remaining keys right away instead of up to 30 seconds later. For example, delete one of three keys on a three-game board and the last key switches to "+N more" immediately

**v1.1.3.0**
- Fixed: adding a new Scoreboard key next to an existing board no longer copies that board's league. New Scoreboard keys start with "Select A League", and changing one key only changes that key (keys placed side by side with the same settings still move together)
- The Scoreboard settings panel now tells you how many keys are in the board you're editing, since changing a setting changes all of them (leave a gap between boards to keep them separate)
- Team search now lists the best matches first: an exact abbreviation (try "NY" or "LA"), then names that start with what you typed, then names that contain it
- Added a tip under "Send completed games to the end of the list" for smaller Stream Decks (Mini, Neo, a 15-key MK.2)

**v1.1.2.0**
- Fixed: "today" is now read in Eastern time, which is how ESPN dates its games. Outside the US the keys could ask for tomorrow's slate while tonight's games were still on. The day now changes at 5:00 AM Eastern (2:00 AM Pacific), so late games and their finals stay on the keys overnight everywhere
- If ESPN stops responding for a moment, keys keep showing the last scores with a small amber dot instead of "Err" (after 10 minutes without an update they show "Err")
- One odd game in ESPN's data no longer turns a whole Scoreboard to "Err"
- Requires Stream Deck 7.1 or later

**v1.1.1.0**
- Pregame keys are easier to read: the teams stack on two lines (away team on top, "@ home" below, with a small "@") and the day and time get their own lines. On game day the day line goes away and the start time is shown larger. Same on team keys and Scoreboard keys
- Games a week or more out show the date on the day line ("Sat 10/24"), with the time underneath
- Off-day keys show your team's next game the same way: the "Next Game" label is gone, and the day line reads the weekday ("Thursday"), or the date when it's a week or more away
- The Scoreboard's next-game-day keys (no games today) use the same layout
- Long G League names (RCITY, VALLEY) shrink just enough to fit

**v1.1.0.0**
- New: **Live NBA Scoreboard** action — drag it onto as many keys as you like and they fill with today's games, one game per key, in tip-off order. Pick the league for each board: **NBA** (up to 15 keys), **WNBA** (up to 7) or **G League** (up to 15)
- Same keys as the team action: lead-change and tie flashes with their cards (NY / UP 3, TIED / 88-88), the red crunch-time clock, and fireworks at the final
- Each board remembers its own settings, so an NBA page and a G League page work, and boards with different settings can share a page; give each board its own background color to tell them apart
- Fill top-to-bottom or left-to-right, and optionally send finished games to the end (recommended on smaller Stream Decks). More games than keys: the last key shows "+N more"; extra keys show "No Game". Both open ESPN's scoreboard for that league
- The board moves to the next day at 2:00 AM, same as the team keys. On a day with no games, it shows the next game day's schedule with the day on each key
- Final games now open ESPN's box score instead of Gamecast, on both actions
- Neutral-site games (international games, the NBA Cup final) show "vs" instead of "@", on both actions

**v1.0.1.0**
- Lead-change flash is now 5 solid blinks of the new leader's color with no text, then a 3-second card with the team and margin (e.g. NY / UP 3)
- New: when a game gets tied up, the key blinks in the tying team's color and shows a TIED / 88-88 card

**v1.0.0.0**
- Initial release — NBA, WNBA, and G League scores from ESPN; live/pre-game/final/next-game states; crunch-time clock and 15-second refresh; lead-change flash; end-of-game fireworks; Gamecast or Custom Link on key press; custom key background; search with NBA → G League affiliates
