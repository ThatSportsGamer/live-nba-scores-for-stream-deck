/**
 * Live NBA Scores — Stream Deck Plugin
 * NBA, WNBA, and NBA G League scores via ESPN's public site API.
 * Uses Node.js built-in modules only (net, https, crypto, zlib).
 * No npm packages required.
 */

'use strict';

const net    = require('net');
const https  = require('https');
const crypto = require('crypto');
const events = require('events');
const path   = require('path');
const fs     = require('fs');
const zlib   = require('zlib');

// ── Logging ───────────────────────────────────────────────────────────────────
const LOG_FILE = path.join(__dirname, 'plugin.log');
try { fs.writeFileSync(LOG_FILE, `=== NBA Plugin ${new Date().toISOString()} ===\nNode: ${process.version}\nArgs: ${process.argv.slice(2).join(' ')}\n`); } catch (e) { /* ignore */ }

// plugin.log is only reset when the plugin starts, so on a deck that stays up
// for days it would otherwise grow without limit (every poll logs a few lines).
// Past LOG_MAX_BYTES it is truncated and starts over.
const LOG_MAX_BYTES = 512 * 1024;
let   logBytes      = 0;

function log(...args) {
    const ts   = new Date().toISOString().slice(11, 19);
    const line = `[${ts}] ${args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')}\n`;
    try {
        if (logBytes > LOG_MAX_BYTES) { fs.writeFileSync(LOG_FILE, `=== log trimmed ${new Date().toISOString()} ===\n`); logBytes = 0; }
        fs.appendFileSync(LOG_FILE, line);
        logBytes += line.length;
    } catch (e) { /* ignore */ }
}

process.on('uncaughtException',  err => log('CRASH:', err.stack || err.message));
process.on('unhandledRejection', err => log('UNHANDLED:', String(err)));

// ── TEST MODE (dev only) ────────────────────────────────────────────────────
// Set to a date string (e.g. '2026-03-15') to make the plugin think "today" is
// that date, so it pulls that day's scoreboard for testing and screenshots.
// MUST be set back to null before shipping a release.
const DEBUG_ANCHOR_DATE = null;
if (DEBUG_ANCHOR_DATE) log('*** TEST MODE: pretending today is ' + DEBUG_ANCHOR_DATE + ' ***');

// Keyed by '<league>:<teamId>' — skips the ESPN fetch for that team only and
// renders the fixed game below instead, so each key can show a different test
// state at the same time (handy for lining up Marketplace screenshots without
// waiting for real games). A value of `null` forces the "No Game" state.
// MUST be set back to {} before shipping a release.
// Example:
// const DEBUG_FAKE_GAMES = {
//     'nba:18': {   // Knicks — pre-game
//         state: 'preview', matchup: 'BOS @ NY', awayId: '2', homeId: '18',
//         awayAbbr: 'BOS', homeAbbr: 'NY', time: '7:30 PM', link: 'https://www.espn.com/nba/',
//     },
//     'nba:13': {   // Lakers — live, clutch time (red clock)
//         state: 'live', matchup: 'LAL @ GS', awayId: '13', homeId: '9', awayAbbr: 'LAL', homeAbbr: 'GS',
//         awayScore: 108, homeScore: 110, period: 4, clock: '1:12', statusName: 'STATUS_IN_PROGRESS',
//         link: 'https://www.espn.com/nba/',
//     },
//     'wnba:9': {   // Liberty — final
//         state: 'final', matchup: 'NY @ LV', awayId: '9', homeId: '17', awayAbbr: 'NY', homeAbbr: 'LV',
//         awayScore: 88, homeScore: 81, period: 4, link: 'https://www.espn.com/wnba/',
//     },
// };
const DEBUG_FAKE_GAMES = {};
if (Object.keys(DEBUG_FAKE_GAMES).length) log('*** TEST MODE: returning fake games for ' + Object.keys(DEBUG_FAKE_GAMES).join(', ') + ' ***');

// ── Parse Stream Deck launch arguments ────────────────────────────────────────
let sdPort, pluginUUID, registerEvent;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '-port')          sdPort        = argv[i + 1];
    if (argv[i] === '-pluginUUID')    pluginUUID    = argv[i + 1];
    if (argv[i] === '-registerEvent') registerEvent = argv[i + 1];
}

log('port=' + sdPort + ' uuid=' + pluginUUID + ' event=' + registerEvent);

if (!sdPort || !pluginUUID || !registerEvent) {
    log('ERROR: Missing required args. Stream Deck may not have launched this plugin correctly.');
    process.exit(1);
}

// ── Minimal WebSocket client (no external deps) ───────────────────────────────
class SimpleWS extends events.EventEmitter {
    constructor(port, host) {
        super();
        this.readyState  = 0; // CONNECTING
        this._buf        = Buffer.alloc(0);
        this._handshaked = false;

        this._sock = net.createConnection(parseInt(port, 10), host || '127.0.0.1');

        this._sock.on('connect', () => {
            log('TCP connected, sending WS upgrade...');
            const key = crypto.randomBytes(16).toString('base64');
            this._sock.write([
                'GET / HTTP/1.1',
                `Host: 127.0.0.1:${port}`,
                'Upgrade: websocket',
                'Connection: Upgrade',
                `Sec-WebSocket-Key: ${key}`,
                'Sec-WebSocket-Version: 13',
                '', '',
            ].join('\r\n'));
        });

        this._sock.on('data',  chunk => this._onData(chunk));
        this._sock.on('error', err   => { log('TCP error:', err.message); this.emit('error', err); });
        this._sock.on('close', ()    => { this.readyState = 3; log('TCP closed'); this.emit('close'); });
    }

    _onData(chunk) {
        this._buf = Buffer.concat([this._buf, chunk]);

        if (!this._handshaked) {
            let end = -1;
            for (let i = 0; i <= this._buf.length - 4; i++) {
                if (this._buf[i]===13 && this._buf[i+1]===10 &&
                    this._buf[i+2]===13 && this._buf[i+3]===10) { end = i + 4; break; }
            }
            if (end === -1) return;

            const header = this._buf.slice(0, end).toString('ascii');
            log('HTTP response:', header.split('\r\n')[0]);

            if (!header.includes('101')) {
                log('WS upgrade failed!');
                this.emit('error', new Error('WebSocket upgrade rejected'));
                return;
            }

            this._handshaked = true;
            this.readyState  = 1; // OPEN
            this._buf        = this._buf.slice(end);
            log('WS handshake OK');
            this.emit('open');
        }

        this._parseFrames();
    }

    _parseFrames() {
        while (this._buf.length >= 2) {
            const b0       = this._buf[0];
            const b1       = this._buf[1];
            const opcode   = b0 & 0x0f;
            const isMasked = !!(b1 & 0x80);
            let   plen     = b1 & 0x7f;
            let   offset   = 2;

            if (plen === 126) {
                if (this._buf.length < 4) return;
                plen = this._buf.readUInt16BE(2); offset = 4;
            } else if (plen === 127) {
                if (this._buf.length < 10) return;
                plen = Number(this._buf.readBigUInt64BE(2)); offset = 10;
            }

            const maskLen = isMasked ? 4 : 0;
            const total   = offset + maskLen + plen;
            if (this._buf.length < total) return;

            let payload = Buffer.from(this._buf.slice(offset + maskLen, total));
            if (isMasked) {
                const mask = this._buf.slice(offset, offset + 4);
                for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
            }
            this._buf = this._buf.slice(total);

            if      (opcode === 0x1) this.emit('message', payload.toString('utf8'));
            else if (opcode === 0x8) { this.readyState = 3; log('WS close frame'); this.emit('close'); return; }
            else if (opcode === 0x9) this._sendFrame(0x8a, payload); // pong — must echo ping payload per RFC 6455
        }
    }

    send(str) {
        if (this.readyState !== 1) { log('WARN: send() called but WS not open (state=' + this.readyState + ')'); return; }
        this._sendFrame(0x81, Buffer.from(String(str), 'utf8'));
    }

    // Write one WebSocket frame. Client frames must be masked per RFC 6455.
    _sendFrame(opcode, payload) {
        const len  = payload.length;
        const mask = crypto.randomBytes(4);
        let   hdr;

        if (len < 126) {
            hdr = Buffer.alloc(6);
            hdr[0] = opcode; hdr[1] = 0x80 | len;
            mask.copy(hdr, 2);
        } else if (len < 65536) {
            hdr = Buffer.alloc(8);
            hdr[0] = opcode; hdr[1] = 0x80 | 126;
            hdr.writeUInt16BE(len, 2);
            mask.copy(hdr, 4);
        } else {
            log('WS: payload too large (' + len + ' bytes)'); return;
        }

        const masked = Buffer.alloc(len);
        for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i % 4];
        this._sock.write(Buffer.concat([hdr, masked]));
    }
}

// ── Plugin state ──────────────────────────────────────────────────────────────
const instances     = new Map(); // context -> settings ({ league, teamId, teamAbbr, teamName, linkType, customLink, bgColor, bgOpacity })
const prevLeader    = new Map(); // context -> { eventId, leaderId, tied } — last team that held the lead (ties don't reset it) + whether the last poll was tied
const prevState     = new Map(); // context -> last known game state string
const flashing      = new Set(); // contexts mid-flash animation
const refreshing    = new Set(); // contexts mid-async refresh
const lastRender    = new Map(); // context -> JSON key of last rendered lines
const currentGame   = new Map(); // context -> parsed game object | null
const refreshTimers = new Map(); // context -> timeoutId (self-rescheduling; cadence varies, see scheduleNextRefresh)
const gameFinalAt   = new Map(); // context -> timestamp when live→final was detected (drives the Custom Link post-final grace window)

// ── Connect to Stream Deck ────────────────────────────────────────────────────
log('Connecting to Stream Deck on port', sdPort);
const ws = new SimpleWS(sdPort);

ws.on('open', () => {
    log('WS open — registering plugin');
    ws.send(JSON.stringify({ event: registerEvent, uuid: pluginUUID }));
});

ws.on('message', raw => {
    let ev;
    try { ev = JSON.parse(raw); } catch (e) { log('Bad JSON:', e.message); return; }
    log('← SD event:', ev.event, ev.context ? ev.context.slice(0, 8) : '');
    try { handleEvent(ev); } catch (e) { log('handleEvent crash:', e.stack || e.message); }
});

ws.on('error', err => log('WS error:', err.message));
ws.on('close', ()  => {
    log('WS closed — exiting so Stream Deck can restart');
    setTimeout(() => process.exit(0), 2000);
});

// ── Stream Deck event handler ─────────────────────────────────────────────────
function handleEvent(ev) {
    const { event, context, payload } = ev;
    // Scoreboard keys are a separate action with their own handler (see the
    // Scoreboard section at the bottom of this file).
    if (ev.action === BOARD_ACTION || (context && boardKeys.has(context))) { handleBoardEvent(ev); return; }
    switch (event) {

        case 'willAppear':
            instances.set(context, (payload && payload.settings) || {});
            log('willAppear — settings:', instances.get(context));
            if (refreshTimers.has(context)) clearTimeout(refreshTimers.get(context));
            refreshKey(context);
            scheduleNextRefresh(context);
            break;

        case 'willDisappear':
            instances.delete(context);
            prevLeader.delete(context);
            prevState.delete(context);
            lastRender.delete(context);
            currentGame.delete(context);
            gameFinalAt.delete(context);
            refreshing.delete(context);
            flashing.delete(context);
            if (refreshTimers.has(context)) {
                clearTimeout(refreshTimers.get(context));
                refreshTimers.delete(context);
            }
            break;

        case 'didReceiveSettings':
            instances.set(context, (payload && payload.settings) || {});
            log('didReceiveSettings:', instances.get(context));
            lastRender.delete(context);
            refreshKey(context);
            break;

        case 'keyUp': {
            const cfg  = instances.get(context) || {};
            const game = currentGame.get(context);
            const url  = resolveLink(cfg, game, context);
            log('keyUp — opening URL:', url);
            if (url) ws.send(JSON.stringify({ event: 'openUrl', payload: { url } }));
            if (!(game && game.link)) {
                lastRender.delete(context);
                refreshKey(context);
            }
            break;
        }

        case 'sendToPlugin':
            if (payload && payload.event === 'requestTeams') {
                sendLiveTeams(context).catch(e => log('sendLiveTeams error:', e.message));
            } else if (payload && payload.settings) {
                instances.set(context, payload.settings);
                lastRender.delete(context);
                refreshKey(context);
            }
            break;
    }
}

// ── League config ─────────────────────────────────────────────────────────────
// All three leagues come from the same ESPN site API, in the same shape — only
// the URL path differs. `web` is the matching www.espn.com section, used for
// the team-schedule fallback link.
const LEAGUES = {
    nba:     { label: 'NBA',      api: 'nba',             web: 'nba'          },
    wnba:    { label: 'WNBA',     api: 'wnba',            web: 'wnba'         },
    gleague: { label: 'G League', api: 'nba-development', web: 'nba-g-league' },
    // Division I college basketball. Men's play two halves, women's four quarters.
    // ESPN's college scoreboard returns only its featured (Top 25) games unless a
    // conference group is named: 50 = all of Division I, or one conference's id.
    ncaam:   { label: 'NCAA M',   api: 'mens-college-basketball',   web: 'mens-college-basketball',   college: true, periods: 2 },
    ncaaw:   { label: 'NCAA W',   api: 'womens-college-basketball', web: 'womens-college-basketball', college: true, periods: 4 },
};
const leagueConf = league => LEAGUES[league] || LEAGUES.nba;
const isCollege  = league => !!leagueConf(league).college;
const regPeriods = league => leagueConf(league).periods || 4;
const ESPN_BASE  = 'https://site.api.espn.com/apis/site/v2/sports/basketball/';
const COLLEGE_ALL_D1 = '50';
// The scoreboard group a college team key asks for: its own conference (a small
// payload), or all of Division I for a key saved without one.
const teamGroup = cfg => isCollege(cfg.league) ? String(cfg.confId || COLLEGE_ALL_D1) : '';

// ── Adaptive refresh cadence ───────────────────────────────────────────────────
// Every 30 seconds normally, dropping to every 15 seconds in "clutch time" —
// the last 2:00 of regulation (4th quarter, or a men's college 2nd half) or of any overtime — when a single missed
// window can skip right past a lead change. Same idea as the NFL/CFB plugins'
// two-minute-warning cadence. Self-rescheduling (setTimeout that re-arms
// after each refresh) since the right delay depends on the refresh result.
function nextRefreshDelay(context) {
    return isClutchTime(currentGame.get(context)) ? 15_000 : 30_000;
}

function isClutchTime(game) {
    if (!game || game.state !== 'live' || game.period < (game.regPeriods || 4)) return false;
    if (game.statusName === 'STATUS_END_PERIOD' || game.statusName === 'STATUS_HALFTIME') return false;
    const secondsLeft = parseClockSeconds(game.clock);
    return secondsLeft !== null && secondsLeft <= 120;
}

function scheduleNextRefresh(context) {
    const delay = nextRefreshDelay(context);
    const timer = setTimeout(async () => {
        await refreshKey(context);
        // Only re-arm if this key is still on screen and this timer is still
        // the one it owns — a willDisappear or fresh willAppear can land while
        // the fetch above is in flight.
        if (!instances.has(context) || refreshTimers.get(context) !== timer) return;
        scheduleNextRefresh(context);
    }, delay);
    refreshTimers.set(context, timer);
}

// ── Key-press link ────────────────────────────────────────────────────────────
// Defaults to (and always falls back to) ESPN Gamecast. A Custom Link only
// takes over once the game has actually started, and hands back to Gamecast
// 30 minutes after the final — same grace window as the other five plugins.
// With no game at all (true offseason), opens the team's ESPN schedule.
const CUSTOM_LINK_FINAL_GRACE_MS = 30 * 60 * 1000;

// Tidies a user-typed Custom Link: trims whitespace and adds https:// when no
// scheme was typed, since Stream Deck won't open a bare domain as a web page.
// Returns '' for anything that can't be a web link (blank, or a non-http
// scheme like file:), so callers fall back to the default link.
function normalizeCustomUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(javascript|data|file|vbscript|mailto):/i.test(s)) return '';
    return 'https://' + s.replace(/^\/+/, '');
}

function scheduleFallbackUrl(league, teamId) {
    const web = leagueConf(league).web;
    return teamId ? `https://www.espn.com/${web}/team/schedule/_/id/${teamId}`
                  : `https://www.espn.com/${web}/schedule`;
}

function resolveLink(cfg, game, context) {
    const customUrl = normalizeCustomUrl(cfg.customLink);
    if (cfg.linkType === 'custom' && customUrl && game) {
        let useCustom = game.state === 'live' || game.state === 'final' || game.state === 'delay';
        if (useCustom && game.state === 'final') {
            const finalAt = gameFinalAt.get(context);
            if (!finalAt || Date.now() - finalAt > CUSTOM_LINK_FINAL_GRACE_MS) useCustom = false;
        }
        if (useCustom) return customUrl;
    }
    if (game && game.link) return game.link;
    return scheduleFallbackUrl(cfg.league || 'nba', cfg.teamId);
}

// ── Refresh one key ────────────────────────────────────────────────────────
async function refreshKey(context) {
    if (refreshing.has(context)) { log('Refresh already in progress, skipping'); return; }
    if (flashing.has(context))   { log('Flash in progress, skipping refresh'); return; }

    const cfg = instances.get(context);
    if (!cfg || !cfg.teamId) {
        setKey(context, ['Select a', 'Team in', 'Settings']);
        return;
    }

    const league = LEAGUES[cfg.league] ? cfg.league : 'nba';

    refreshing.add(context);
    log('Refreshing', league, cfg.teamAbbr || cfg.teamId);
    try {
        const game = await fetchTeamGame(league, cfg.teamId, teamGroup(cfg));
        // The key may have left the screen while the request was in flight;
        // presenting now would re-create its per-key memory for nothing.
        if (!instances.has(context)) return;
        presentGame(context, game, cfg);
    } catch (err) {
        log('Fetch error:', err.message);
        setKey(context, [cfg.teamAbbr || leagueConf(league).label, 'Err'], undefined, resolveBgColor(cfg));
    } finally {
        refreshing.delete(context);
    }
}

// Draws one key for one game: fireworks on live → final, the lead-change /
// tie flash + card, or the plain score. Shared by team keys (refreshKey)
// and Scoreboard keys (renderBoardKey).
function presentGame(context, game, cfg) {
    const league = LEAGUES[cfg.league] ? cfg.league : 'nba';
    currentGame.set(context, game || null);

    // Detect live → final transition and play fireworks. Matched by game, so
    // a Scoreboard key whose slot moves to another game never compares two.
    const gid           = game ? (game.eventId || game.link || game.matchup) : null;
    const prevGame      = prevState.get(context);
    const prevGameState = prevGame && prevGame.gid === gid ? prevGame.state : null;
    prevState.set(context, game ? { gid, state: game.state } : null);
    if (!game || game.state !== 'final') gameFinalAt.delete(context);
    if (prevGameState === 'live' && game && game.state === 'final') {
        gameFinalAt.set(context, Date.now()); // starts the Custom Link post-final grace window
        const winnerId = game.homeScore >= game.awayScore ? game.homeId : game.awayId;
        log('Game over — fireworks for', teamName(league, winnerId));
        refreshing.delete(context);
        playFireworks(context, teamName(league, winnerId), flashColor(league, winnerId)).catch(e => log('fireworks error:', e.message));
        return;
    }

    const lines   = buildLines(game, cfg);
    const spacing = lines.spacing || (lines.some(l => typeof l === 'object') ? 1.2 : 1.4);
    log('→', JSON.stringify(lines));

    // Lead-change / tie flash. In basketball the score changes nearly every
    // poll, so flashing on every basket would mean a key that never stops
    // flashing. Instead, two moments:
    //  • Lead change — the lead flips to the other team (a tie in between
    //    doesn't reset who last led, so "BOS leads → tie → NY leads" counts,
    //    but "BOS → tie → BOS" doesn't). Flash in the new leader's color,
    //    then a "NY / UP 3" card (the margin, not points scored).
    //  • Tie — the game goes from a lead to level (not 0-0). Flash in the
    //    tying team's color, then a "TIED / 88-88" card.
    // Both work even when both teams score between polls, since they only
    // compare who led before and after. The first lead of the game doesn't flash.
    if (game && game.state === 'live') {
        const leaderId = game.awayScore > game.homeScore ? game.awayId
                       : game.homeScore > game.awayScore ? game.homeId
                       : null;
        const tied = !leaderId && (game.awayScore + game.homeScore) > 0;
        const prev = prevLeader.get(context);
        const samePrevGame = prev && prev.eventId === game.eventId;
        const lastLeader = samePrevGame ? prev.leaderId : null;
        prevLeader.set(context, { eventId: game.eventId, leaderId: leaderId || lastLeader, tied });

        let event = null;
        if (samePrevGame && leaderId && lastLeader && lastLeader !== leaderId) {
            const margin = Math.abs(game.awayScore - game.homeScore);
            const abbr   = leaderId === game.awayId ? game.awayAbbr : game.homeAbbr;
            event = { color: flashColor(league, leaderId), card: cardLines(abbr, 'UP ' + margin), what: 'Lead change' };
        } else if (samePrevGame && tied && !prev.tied && lastLeader) {
            const tyingId = lastLeader === game.awayId ? game.homeId : game.awayId;
            event = { color: flashColor(league, tyingId), card: cardLines('TIED', game.awayScore + '-' + game.homeScore), what: 'Tie' };
        }
        if (event) {
            log(event.what, '— flashing', event.color, JSON.stringify(event.card));
            refreshing.delete(context);
            flashKey(context, event.color, lines, spacing, resolveBgColor(cfg), event.card).catch(e => log('flashKey error:', e.message));
            return;
        }
    } else {
        prevLeader.delete(context);
    }

    setKey(context, lines, spacing, resolveBgColor(cfg));
}

// ── Text sizing ───────────────────────────────────────────────────────────────
// Real Helvetica-Bold glyph widths (per 1000 em units, standard AFM metrics),
// so wide abbreviations ("WSH", "MEM") get sized as precisely as narrow ones
// ("NY", "SA"). Basketball scores run three digits, so unlike the NHL plugin a
// fixed font size can't cover every "ABBR 123" line — fitFs() shrinks each
// game's score lines just enough to fit the key, and both lines share the
// smaller size so they stay visually matched.
const GLYPH_WIDTH_1000 = {
    A: 722, B: 722, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278,
    J: 556, K: 722, L: 611, M: 889, N: 722, O: 778, P: 667, Q: 778, R: 722,
    S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
    0: 556, 1: 556, 2: 556, 3: 556, 4: 556, 5: 556, 6: 556, 7: 556, 8: 556, 9: 556,
    ' ': 278,
};
function textWidthPx(str, fs) {
    let units = 0;
    for (const ch of str) units += GLYPH_WIDTH_1000[ch] !== undefined ? GLYPH_WIDTH_1000[ch] : 600;
    return units * fs / 1000;
}
function fitFs(text, maxFs) {
    let fs = maxFs;
    while (fs > 9 && textWidthPx(text, fs) > 64) fs--;
    return fs;
}

// ── Period / clock labels ─────────────────────────────────────────────────────
// Ordinals for every league (NHL.com style, T.J. 12-05): quarters "1st".."4th",
// men's college halves "1st" / "2nd"; then "OT", "2OT"...
const ORD = ['', '1st', '2nd', '3rd', '4th'];
function periodLabel(period, reg = 4) {
    if (period >= 1 && period <= reg) return ORD[period];
    const ot = period - reg;
    return ot <= 1 ? 'OT' : ot + 'OT';
}

// Parses ESPN's display clock into seconds. ESPN uses "M:SS" above a minute
// and "SS.s" (tenths) inside the final minute; returns null for anything else.
function parseClockSeconds(clockStr) {
    if (!clockStr) return null;
    const s = String(clockStr).trim();
    let m = /^(\d+):(\d{2})(?:\.\d+)?$/.exec(s);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    m = /^(\d+(?:\.\d+)?)$/.exec(s);
    if (m) return parseFloat(m[1]);
    return null;
}

// Clock for the live line: "M:SS", no leading zero; ESPN's "45.2" inside the
// final minute becomes "0:45" (same as Live NHL Scores).
function clockText(clockStr) {
    const secs = parseClockSeconds(clockStr);
    if (secs === null) return String(clockStr || '').trim();
    const t = Math.floor(secs);
    return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}

// ── Build key display lines ────────────────────────────────────────────────
const CLOCK_GOLD   = '#FFD700';
const CLUTCH_RED   = '#FF3B30';

function buildLines(game, cfg) {
    const abbr = cfg.teamAbbr || leagueConf(cfg.league).label;
    if (!game) return offseasonLines(abbr);

    // Upcoming game (today, or the next one on an off day): stacked layout,
    // day line by calendar days — see pregameLines / pregameWhen.
    if (game.state === 'nextgame' || game.state === 'preview') {
        const when = game.startIso ? pregameWhen(game.startIso, new Date(), game.tbd || game.time === 'TBD') : { day: null, time: game.time };
        if (game.pre) return pregameLines(game.awayAbbr, game.homeAbbr, game.neutral, null, null, preseasonDayLines(game, when));
        return pregameLines(game.awayAbbr, game.homeAbbr, game.neutral, when.day, when.time);
    }
    if (game.state === 'ppd')     return pregameLines(game.awayAbbr, game.homeAbbr, game.neutral, null, null, { text: 'PPD',   fs: 14, color: '#E74C3C' });
    if (game.state === 'delay')   return pregameLines(game.awayAbbr, game.homeAbbr, game.neutral, null, null, { text: 'DELAY', fs: 14, color: '#3498DB' });

    if (game.state === 'live' || game.state === 'final') {
        const awayText = game.awayAbbr + ' ' + game.awayScore;
        const homeText = game.homeAbbr + ' ' + game.homeScore;
        const fs       = Math.min(fitFs(awayText, 18), fitFs(homeText, 18));

        let statusText, statusColor = CLOCK_GOLD, statusFs = 11;
        if (game.state === 'final') {
            const reg = game.regPeriods || 4;
            const ot  = game.period > reg ? game.period - reg : 0;
            statusText = ot === 0 ? 'Final' : (ot === 1 ? 'Final/OT' : 'Final/' + ot + 'OT');
            statusFs   = 12;
        } else if (game.statusName === 'STATUS_HALFTIME') {
            statusText = 'Halftime';
        } else if (game.statusName === 'STATUS_END_PERIOD') {
            statusText = 'End ' + periodLabel(game.period, game.regPeriods);
        } else {
            statusText = (clockText(game.clock) + ' ' + periodLabel(game.period, game.regPeriods)).trim();
            if (isClutchTime(game)) statusColor = CLUTCH_RED;
        }

        return [
            { text: awayText,   fs },
            { text: homeText,   fs },
            { text: statusText, fs: statusFs, color: statusColor },
        ];
    }

    return [abbr, '---'];
}

// ── Team data ─────────────────────────────────────────────────────────────────
// Keyed by league, then ESPN team id. Colors are ESPN's own primary/alternate
// team colors. `abbr` is what the key shows — ESPN's abbreviation except where
// it's too wide for a three-digit score line (Utah's "UTAH" → UTA, and two
// G League teams whose ESPN codes are full words). The property inspector
// pulls the live team list from ESPN, so a new or relocated team still works
// without a plugin update; this table just supplies display abbreviations and
// flash colors, falling back to ESPN's abbreviation and white.
const TEAMS = {
    nba: {
        '2':      { abbr: 'BOS',  short: "Celtics",          color: '#008348', alt: '#FFFFFF' }, // Boston Celtics
        '17':     { abbr: 'BKN',  short: "Nets",             color: '#000000', alt: '#FFFFFF' }, // Brooklyn Nets
        '18':     { abbr: 'NY',   short: "Knicks",           color: '#1D428A', alt: '#F58426' }, // New York Knicks
        '20':     { abbr: 'PHI',  short: "76ers",            color: '#1D428A', alt: '#E01234' }, // Philadelphia 76ers
        '28':     { abbr: 'TOR',  short: "Raptors",          color: '#D91244', alt: '#000000' }, // Toronto Raptors
        '4':      { abbr: 'CHI',  short: "Bulls",            color: '#CE1141', alt: '#000000' }, // Chicago Bulls
        '5':      { abbr: 'CLE',  short: "Cavaliers",        color: '#860038', alt: '#BC945C' }, // Cleveland Cavaliers
        '8':      { abbr: 'DET',  short: "Pistons",          color: '#1D428A', alt: '#C8102E' }, // Detroit Pistons
        '11':     { abbr: 'IND',  short: "Pacers",           color: '#0C2340', alt: '#FFD520' }, // Indiana Pacers
        '15':     { abbr: 'MIL',  short: "Bucks",            color: '#00471B', alt: '#EEE1C6' }, // Milwaukee Bucks
        '7':      { abbr: 'DEN',  short: "Nuggets",          color: '#0E2240', alt: '#FEC524' }, // Denver Nuggets
        '16':     { abbr: 'MIN',  short: "Timberwolves",     color: '#266092', alt: '#79BC43' }, // Minnesota Timberwolves
        '25':     { abbr: 'OKC',  short: "Thunder",          color: '#007AC1', alt: '#EF3B24' }, // Oklahoma City Thunder
        '22':     { abbr: 'POR',  short: "Trail Blazers",    color: '#E03A3E', alt: '#000000' }, // Portland Trail Blazers
        '26':     { abbr: 'UTA',  short: "Jazz",             color: '#4E008E', alt: '#79A3DC' }, // Utah Jazz
        '9':      { abbr: 'GS',   short: "Warriors",         color: '#FDB927', alt: '#1D428A' }, // Golden State Warriors
        '12':     { abbr: 'LAC',  short: "Clippers",         color: '#12173F', alt: '#C8102E' }, // LA Clippers
        '13':     { abbr: 'LAL',  short: "Lakers",           color: '#552583', alt: '#FDB927' }, // Los Angeles Lakers
        '21':     { abbr: 'PHX',  short: "Suns",             color: '#29127A', alt: '#E56020' }, // Phoenix Suns
        '23':     { abbr: 'SAC',  short: "Kings",            color: '#5A2D81', alt: '#6A7A82' }, // Sacramento Kings
        '1':      { abbr: 'ATL',  short: "Hawks",            color: '#C8102E', alt: '#FDB927' }, // Atlanta Hawks
        '30':     { abbr: 'CHA',  short: "Hornets",          color: '#008CA8', alt: '#1D1060' }, // Charlotte Hornets
        '14':     { abbr: 'MIA',  short: "Heat",             color: '#98002E', alt: '#000000' }, // Miami Heat
        '19':     { abbr: 'ORL',  short: "Magic",            color: '#0150B5', alt: '#9CA0A3' }, // Orlando Magic
        '27':     { abbr: 'WSH',  short: "Wizards",          color: '#E31837', alt: '#002B5C' }, // Washington Wizards
        '6':      { abbr: 'DAL',  short: "Mavericks",        color: '#0064B1', alt: '#BBC4CA' }, // Dallas Mavericks
        '10':     { abbr: 'HOU',  short: "Rockets",          color: '#CE0E2D', alt: '#000000' }, // Houston Rockets
        '29':     { abbr: 'MEM',  short: "Grizzlies",        color: '#5D76A9', alt: '#12173F' }, // Memphis Grizzlies
        '3':      { abbr: 'NO',   short: "Pelicans",         color: '#0A2240', alt: '#B4975A' }, // New Orleans Pelicans
        '24':     { abbr: 'SA',   short: "Spurs",            color: '#000000', alt: '#C4CED4' }, // San Antonio Spurs
    },
    wnba: {
        '20':     { abbr: 'ATL',  short: "Dream",            color: '#E31837', alt: '#5091CC' }, // Atlanta Dream
        '19':     { abbr: 'CHI',  short: "Sky",              color: '#5091CD', alt: '#FFD520' }, // Chicago Sky
        '18':     { abbr: 'CON',  short: "Sun",              color: '#F05023', alt: '#0A2240' }, // Connecticut Sun
        '5':      { abbr: 'IND',  short: "Fever",            color: '#002D62', alt: '#E03A3E' }, // Indiana Fever
        '9':      { abbr: 'NY',   short: "Liberty",          color: '#86CEBC', alt: '#000000' }, // New York Liberty
        '131935': { abbr: 'TOR',  short: "Tempo",            color: '#33476D', alt: '#7B1B38' }, // Toronto Tempo
        '16':     { abbr: 'WSH',  short: "Mystics",          color: '#E03A3E', alt: '#002B5C' }, // Washington Mystics
        '3':      { abbr: 'DAL',  short: "Wings",            color: '#002B5C', alt: '#C4D600' }, // Dallas Wings
        '129689': { abbr: 'GS',   short: "Valkyries",        color: '#B38FCF', alt: '#000000' }, // Golden State Valkyries
        '17':     { abbr: 'LV',   short: "Aces",             color: '#A7A8AA', alt: '#000000' }, // Las Vegas Aces
        '6':      { abbr: 'LA',   short: "Sparks",           color: '#552583', alt: '#FDB927' }, // Los Angeles Sparks
        '8':      { abbr: 'MIN',  short: "Lynx",             color: '#266092', alt: '#79BC43' }, // Minnesota Lynx
        '11':     { abbr: 'PHX',  short: "Mercury",          color: '#3C286E', alt: '#FA4B0A' }, // Phoenix Mercury
        '132052': { abbr: 'POR',  short: "Fire",             color: '#CEE5EB', alt: '#000000' }, // Portland Fire
        '14':     { abbr: 'SEA',  short: "Storm",            color: '#2C5235', alt: '#FEE11A' }, // Seattle Storm
    },
    gleague: {
        '4':      { abbr: 'CAP',  short: "Go-Go",            color: '#002B5C', alt: '#E31837' }, // Capital City Go-Go
        '3':      { abbr: 'CLC',  short: "Charge",           color: '#061642', alt: '#FDBB30' }, // Cleveland Charge
        '28':     { abbr: 'CPS',  short: "Skyhawks",         color: '#000000', alt: '#B3042A' }, // College Park Skyhawks
        '5':      { abbr: 'DEL',  short: "Blue Coats",       color: '#003DA6', alt: '#DD0031' }, // Delaware Blue Coats
        '8':      { abbr: 'GRD',  short: "Gold",             color: '#C8102E', alt: '#1D428A' }, // Grand Rapids Gold
        '9':      { abbr: 'GBO',  short: "Swarm",            color: '#007BBC', alt: '#1D1160' }, // Greensboro Swarm
        '6':      { abbr: 'LAK',  short: "Squadron",         color: '#002A5C', alt: '#B4975A' }, // Laketown Squadron
        '12':     { abbr: 'LIN',  short: "Nets",             color: '#006BB6', alt: '#ED174C' }, // Long Island Nets
        '13':     { abbr: 'MNE',  short: "Celtics",          color: '#006532', alt: '#F1F2F3' }, // Maine Celtics
        '15':     { abbr: 'MCC',  short: "Cruise",           color: '#FA002C', alt: '#006BB6' }, // Motor City Cruise
        '7':      { abbr: 'NOB',  short: "Boom",             color: '#002D62', alt: '#FDBB30' }, // Noblesville Boom
        '11':     { abbr: 'OSC',  short: "Magic",            color: '#000000', alt: '#0077C0' }, // Osceola Magic
        '17':     { abbr: 'RAP',  short: "905",              color: '#CE1141', alt: '#000000' }, // Raptors 905
        '25':     { abbr: 'WES',  short: "Knicks",           color: '#006BB6', alt: '#F58426' }, // Westchester Knicks
        '26':     { abbr: 'WCB',  short: "Bulls",            color: '#CE1141', alt: '#000000' }, // Windy City Bulls
        '27':     { abbr: 'WIS',  short: "Herd",             color: '#00471B', alt: '#EEE1C6' }, // Wisconsin Herd
        '2':      { abbr: 'AUS',  short: "Spurs",            color: '#000000', alt: '#C4CED4' }, // Austin Spurs
        '22':     { abbr: 'CVL',  short: "Lakers",           color: '#552583', alt: '#FDB927' }, // Coachella Valley Lakers
        '10':     { abbr: 'IWA',  short: "Wolves",           color: '#0C2340', alt: '#236192' }, // Iowa Wolves
        '14':     { abbr: 'MHU',  short: "Hustle",           color: '#E2231A', alt: '#717271' }, // Memphis Hustle
        '124612': { abbr: 'MXC',  short: "Capitanes",        color: '#3A4C98', alt: '#FFFFFF' }, // Mexico City Capitanes
        '16':     { abbr: 'OKL',  short: "Blue",             color: '#007AC1', alt: '#EF3B24' }, // Oklahoma City Blue
        '18':     { abbr: 'RGV',  short: "Vipers",           color: '#CE1141', alt: '#BEC0C2' }, // Rio Grande Valley Vipers
        '128019': { abbr: 'RCR',  short: "Remix",            color: '#E03A3E', alt: '#000000' }, // Rip City Remix
        '19':     { abbr: 'SLC',  short: "Stars",            color: '#002B5C', alt: '#F9A01B' }, // Salt Lake City Stars
        '1':      { abbr: 'SAN',  short: "Clippers",         color: '#C8102E', alt: '#1D428A' }, // San Diego Clippers
        '20':     { abbr: 'SCW',  short: "Warriors",         color: '#006BB6', alt: '#FDB927' }, // Santa Cruz Warriors
        '21':     { abbr: 'SXF',  short: "Skyforce",         color: '#000000', alt: '#98002E' }, // Sioux Falls Skyforce
        '23':     { abbr: 'STO',  short: "Kings",            color: '#5A2D81', alt: '#000000' }, // Stockton Kings
        '24':     { abbr: 'TEX',  short: "Legends",          color: '#0053BC', alt: '#00285E' }, // Texas Legends
        '129713': { abbr: 'VAL',  short: "Suns",             color: '#E56020', alt: '#1D1160' }, // Valley Suns
    },
};

// College teams (700+) aren't in the table above: their name and colors are
// remembered from each ESPN scoreboard as games come in (DYN_TEAMS), so the
// lead-change flash and the fireworks still use the school's own color.
const DYN_TEAMS = {}; // league -> id -> { abbr, short, color, alt }
function rememberTeam(league, t) {
    if (!t || !t.id || !t.color) return;
    const short = String(t.shortDisplayName || '');
    (DYN_TEAMS[league] = DYN_TEAMS[league] || {})[String(t.id)] = {
        abbr:  t.abbreviation,
        short: short && short.length <= 11 ? short : t.abbreviation,
        color: '#' + String(t.color).replace(/^#/, ''),
        alt:   t.alternateColor ? '#' + String(t.alternateColor).replace(/^#/, '') : null,
    };
}
const teamInfo = (league, id) => TEAMS[league]?.[id] || DYN_TEAMS[league]?.[id];

const teamAbbr = (league, id, fallback) => TEAMS[league]?.[id]?.abbr  || fallback || '???';
const teamName = (league, id)           => teamInfo(league, id)?.short || teamAbbr(league, id);

// Relative luminance (0 = black, 1 = white) of a #RRGGBB color.
function luminance(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return 1;
    const n = parseInt(m[1], 16);
    const ch = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}

// The flash and fireworks both sit on a black key, so a near-black primary
// (Nets, Spurs, several G League clubs) would flash invisibly — use the
// team's alternate color instead, and white if that's dark too.
function flashColor(league, id) {
    const t = teamInfo(league, id);
    if (!t) return '#FFFFFF';
    if (luminance(t.color) >= 0.04) return t.color;
    if (t.alt && luminance(t.alt) >= 0.04) return t.alt;
    return '#FFFFFF';
}

// ── ESPN API ──────────────────────────────────────────────────────────────────
// ESPN's edge rejects requests that don't look like a real browser (a 403
// "Access Denied" HTML page), so send a realistic header set — same as the
// NFL/CFB plugins.
const ESPN_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Encoding': 'gzip, deflate, br',
};

// The 15 s socket timeout only fires when the connection goes quiet; a server
// that trickles bytes would keep the request (and the "refreshing" flag of
// every key waiting on it) alive indefinitely. FETCH_DEADLINE_MS caps the whole
// request, and the promise settles exactly once whichever way it ends.
const FETCH_DEADLINE_MS = 20_000;

function fetchJson(url) {
    return new Promise((resolve, reject) => {
        let settled = false, deadline = null;
        const settle = (fn, value) => { if (settled) return; settled = true; clearTimeout(deadline); fn(value); };

        const req = https.get(url, { headers: ESPN_HEADERS }, res => {
            if (res.statusCode !== 200) {
                res.resume(); // drain so the socket can be reused/closed cleanly
                settle(reject, new Error('HTTP ' + res.statusCode));
                return;
            }

            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('error', e => settle(reject, e));
            res.on('end', () => {
                try {
                    let buf = Buffer.concat(chunks);
                    const enc = res.headers['content-encoding'];
                    if (enc === 'gzip')      buf = zlib.gunzipSync(buf);
                    else if (enc === 'br')   buf = zlib.brotliDecompressSync(buf);
                    else if (enc === 'deflate') buf = zlib.inflateSync(buf);
                    settle(resolve, JSON.parse(buf.toString('utf8')));
                } catch (e) { settle(reject, e); }
            });
        });

        deadline = setTimeout(() => { req.destroy(); settle(reject, new Error('Request timed out')); }, FETCH_DEADLINE_MS);
        req.on('error', e => settle(reject, e));
        req.setTimeout(15_000, () => { req.destroy(); settle(reject, new Error('Request timed out')); });
    });
}

// "Today" as ESPN's YYYYMMDD. ESPN's scoreboard dates are US Eastern dates, so
// the date is read in America/New_York rather than from the host clock — a
// viewer in London or Tokyo would otherwise ask for tomorrow's slate while
// tonight's games were still on. The day rolls over at 5:00 AM Eastern
// (= 2:00 AM Pacific, the old West Coast behavior), so a late game or its final
// stays on the key well past midnight everywhere. Built-in Intl only.
const ET_ZONE   = 'America/New_York';
const ET_FORMAT = new Intl.DateTimeFormat('en-US', {
    timeZone: ET_ZONE, hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
});
const DAY_ROLLOVER_ET_HOUR = 5;

function etParts(ms) {
    const o = {};
    for (const p of ET_FORMAT.formatToParts(new Date(ms))) o[p.type] = p.value;
    return { year: +o.year, month: +o.month, day: +o.day };
}
// Off days look ahead a set number of days per league; nothing in that window =
// offseason. Keeps keys from showing a game months away all summer. 15 days for
// the NBA, WNBA and G League; 25 for college basketball (covers the winter break).
const LOOKAHEAD_DAYS = 15;
const COLLEGE_LOOKAHEAD_DAYS = 25;
const lookaheadDays = league => isCollege(league) ? COLLEGE_LOOKAHEAD_DAYS : LOOKAHEAD_DAYS;
function lookaheadLimitYmd(league) {   // YYYYMMDD, the league's look-ahead past today's scoreboard date
    const t = scoreboardDateStr();
    const d = new Date(Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8) + lookaheadDays(league)));
    return d.toISOString().slice(0, 10).replace(/-/g, '');
}
// ISO date → YYYYMMDD in ET, so an evening game isn't pushed to the next UTC day.
const etYmd = iso => { const p = etParts(Date.parse(iso)); return p.year + String(p.month).padStart(2, '0') + String(p.day).padStart(2, '0'); };

function scoreboardDateStr() {
    if (DEBUG_ANCHOR_DATE) return DEBUG_ANCHOR_DATE.replace(/-/g, '');
    const p = etParts(Date.now() - DAY_ROLLOVER_ET_HOUR * 3600e3);
    return p.year + String(p.month).padStart(2, '0') + String(p.day).padStart(2, '0');
}

// One scoreboard request per league per ~20s, shared by every key — ten
// keys on NBA teams cost the same one request as a single key.
//
// If ESPN stops answering, the last good scoreboard for the same date keeps
// driving the keys for up to SCOREBOARD_STALE_MAX_MS instead of dropping every
// key to "Err", and a small amber dot marks them as not live (dataStale, drawn
// by setKey). The fallback result is cached like any other, so retries stay
// one per league per TTL.
const SCOREBOARD_TTL_MS       = 20_000;
const SCOREBOARD_STALE_MAX_MS = 10 * 60_000;
const scoreboardCache   = {}; // league|group -> { date, fetchedAt, promise }
const scoreboardLastGood = {}; // league|group -> { date, data, at }
const staleLeagues      = new Set();
let   dataStale         = false; // true while any league is being served from its last good scoreboard

// College scoreboards take a group: '' = ESPN's featured (Top 25) games,
// '50' = all of Division I, or one conference's id. Pro leagues ignore it.
function scoreboardUrl(league, date, group) {
    const conf = leagueConf(league);
    let url = ESPN_BASE + conf.api + '/scoreboard?dates=' + date + '&limit=' + (conf.college ? 500 : 100);
    if (conf.college && group) url += '&groups=' + group;
    return url;
}

function fetchScoreboard(league, group = '') {
    if (!isCollege(league)) group = '';
    const key    = league + '|' + group;
    const date   = scoreboardDateStr();
    const cached = scoreboardCache[key];
    if (cached && cached.date === date && Date.now() - cached.fetchedAt < SCOREBOARD_TTL_MS) return cached.promise;

    const url     = scoreboardUrl(league, date, group);
    const promise = fetchJson(url).then(data => {
        scoreboardLastGood[key] = { date, data, at: Date.now() };
        if (staleLeagues.delete(key)) { dataStale = staleLeagues.size > 0; log('ESPN is answering again (' + key + ') — data live'); }
        return data;
    }, err => {
        const lg = scoreboardLastGood[key];
        if (lg && lg.date === date && Date.now() - lg.at < SCOREBOARD_STALE_MAX_MS) {
            if (!staleLeagues.has(key)) log('ESPN fetch failed (' + key + ') — showing cached data:', err.message);
            staleLeagues.add(key); dataStale = true;
            return lg.data;
        }
        throw err;
    });
    scoreboardCache[key] = { date, fetchedAt: Date.now(), promise };
    promise.catch(() => { if (scoreboardCache[key]?.promise === promise) delete scoreboardCache[key]; });
    return promise;
}

async function fetchTeamGame(league, teamId, group = '') {
    const debugKey = league + ':' + teamId;
    if (Object.prototype.hasOwnProperty.call(DEBUG_FAKE_GAMES, debugKey)) return DEBUG_FAKE_GAMES[debugKey];

    const data  = await fetchScoreboard(league, group);
    const event = (data?.events || []).find(e =>
        e.competitions?.[0]?.competitors?.some(c => String(c.team?.id) === String(teamId)));

    if (event) return parseEvent(event, league);

    // Off day — show the next scheduled game instead of a dead-end "No Game".
    log(league.toUpperCase(), 'no game today for', teamId, '— looking up next game');
    try { return await fetchNextGame(league, teamId); }
    catch (e) { log('Next-game lookup failed:', e.message); return null; }
}

function parseEvent(e, league) {
    const comp   = e.competitions[0];
    const status = comp.status || e.status || {};
    const type   = status.type || {};
    const state  = type.state;        // 'pre' | 'in' | 'post'
    const name   = type.name || '';   // STATUS_SCHEDULED, STATUS_IN_PROGRESS, STATUS_HALFTIME, STATUS_END_PERIOD, STATUS_FINAL...

    const away     = comp.competitors.find(c => c.homeAway === 'away');
    const home     = comp.competitors.find(c => c.homeAway === 'home');
    const awayId   = String(away?.team?.id || ''), homeId = String(home?.team?.id || '');
    rememberTeam(league, away?.team); rememberTeam(league, home?.team);
    // AP poll rank (ESPN sends 99 for unranked). College Scoreboards use it for
    // Top 25 and the ranking sort; keys don't show it.
    const rankOf   = c => { const r = c?.curatedRank?.current; return (r >= 1 && r <= 25) ? r : null; };
    const awayAbbr = teamAbbr(league, awayId, away?.team?.abbreviation);
    const homeAbbr = teamAbbr(league, homeId, home?.team?.abbreviation);
    // Neutral-site games (Paris, Mexico City, the NBA Cup final...) read "vs"
    const matchup  = awayAbbr + (comp.neutralSite ? ' vs ' : ' @ ') + homeAbbr;

    const gcLink = (e.links || []).find(l => (l.text || '').toLowerCase() === 'gamecast') || (e.links || [])[0];
    const link   = gcLink?.href || `https://www.espn.com/${leagueConf(league).web}/game/_/gameId/${e.id}`;

    const base = { matchup, awayId, homeId, awayAbbr, homeAbbr, neutral: !!comp.neutralSite, eventId: e.id, link, startMs: Date.parse(e.date), startIso: e.date,
        regPeriods: regPeriods(league), awayRank: rankOf(away), homeRank: rankOf(home),
        pre: e.season?.type === 1 || e.seasonType?.type === 1 };   // preseason (scoreboard: season.type; team schedule: seasonType.type)

    if (name.includes('POSTPONED') || name.includes('CANCEL') || name.includes('SUSPENDED')) return { ...base, state: 'ppd' };
    if (/DELAY/.test(name)) return { ...base, state: 'delay' };

    if (state === 'pre') {
        const timeValid = comp.timeValid !== false && e.timeValid !== false;
        return { ...base, state: 'preview', tbd: !timeValid, time: timeValid ? fmtTime(e.date) : 'TBD' };
    }

    const awayScore = parseInt(away?.score, 10) || 0;
    const homeScore = parseInt(home?.score, 10) || 0;
    const period    = status.period || 1;

    // Finished games open ESPN's box score instead of Gamecast
    if (state === 'post') return { ...base, link: `https://www.espn.com/${leagueConf(league).web}/boxscore/_/gameId/${e.id}`, state: 'final', awayScore, homeScore, period };

    return {
        ...base,
        state: 'live',
        awayScore, homeScore, period,
        clock:      status.displayClock || '',
        statusName: name,
    };
}

// ── Next scheduled game ───────────────────────────────────────────────────────
// ESPN's team-schedule endpoint only returns one season type at a time
// (preseason, regular season, postseason...), defaulting to whichever is
// current. So: check the default first, then the regular season and the
// postseason, and take the earliest game that hasn't started yet. Cached per
// team for an hour — schedules rarely change, and this only runs on off days.
const NEXT_GAME_TTL_MS = 60 * 60 * 1000;
const nextGameCache    = {}; // '<league>:<teamId>' -> { fetchedAt, promise }

// A cached result whose game has already tipped off is stale (e.g. last
// night's game, cached before it started) — drop it and look again.
async function fetchNextGame(league, teamId) {
    const key    = league + ':' + teamId;
    const cached = nextGameCache[key];
    if (cached && Date.now() - cached.fetchedAt < NEXT_GAME_TTL_MS) {
        const g = await cached.promise;
        if (!g || g.startMs > Date.now()) return g;
        delete nextGameCache[key];
    }

    const promise = findNextGame(league, teamId);
    nextGameCache[key] = { fetchedAt: Date.now(), promise };
    promise.catch(() => { if (nextGameCache[key]?.promise === promise) delete nextGameCache[key]; });
    return promise;
}

async function findNextGame(league, teamId) {
    const base = ESPN_BASE + leagueConf(league).api + '/teams/' + teamId + '/schedule';
    const now  = Date.now();

    const pickUpcoming = data => (data?.events || [])
        .filter(e => {
            const st = (e.competitions?.[0]?.status || e.status)?.type?.state;
            return st === 'pre' && new Date(e.date).getTime() > now;
        })
        .sort((a, b) => new Date(a.date) - new Date(b.date))[0] || null;

    let next = null;
    for (const suffix of ['', '?seasontype=2', '?seasontype=3']) {
        try {
            const candidate = pickUpcoming(await fetchJson(base + suffix));
            if (candidate && (!next || new Date(candidate.date) < new Date(next.date))) next = candidate;
        } catch (e) { log('Schedule fetch failed (' + (suffix || 'default') + '):', e.message); }
        if (next) break; // the default (current season type) is always the soonest when it has one
    }
    if (!next) { log(league.toUpperCase(), 'no upcoming games for', teamId); return null; }
    if (etYmd(next.date) > lookaheadLimitYmd(league)) { log(league.toUpperCase(), 'next game for', teamId, 'is past the look-ahead — Offseason'); return null; }

    const game = parseEvent(next, league);
    const d    = new Date(next.date);
    return {
        ...game,
        state:     'nextgame',
        startMs:   d.getTime(),
        startIso:  next.date,
        time:      game.time === 'TBD' ? 'TBD' : fmtTime(next.date),
    };
}

// ── Live team lists (for the property inspector's search/browse UI) ───────────
// The property inspector ships a static team list for instant first paint;
// this refreshes it from ESPN (team list + conference/division) so expansion
// teams, relocations, and G League changes show up without a plugin update.
const TEAM_LIST_CACHE = {}; // league -> { fetchedAt, teams: [{ value, abbr, name, division }] }
const TEAM_LIST_TTL   = 24 * 60 * 60 * 1000;

async function getLiveTeamList(league) {
    const cached = TEAM_LIST_CACHE[league];
    if (cached && Date.now() - cached.fetchedAt < TEAM_LIST_TTL) return cached.teams;
    try {
        const teams = await fetchTeamList(league);
        if (teams && teams.length) {
            TEAM_LIST_CACHE[league] = { fetchedAt: Date.now(), teams };
            return teams;
        }
        throw new Error('empty team list');
    } catch (e) {
        log('getLiveTeamList(' + league + ') failed, ' + (cached ? 'serving stale cache' : 'no cache available') + ':', e.message);
        return cached ? cached.teams : null;
    }
}

// ESPN's name for the MAAC is "Metro Conference"; show the real one.
const CONF_NAME_FIX = { 'Metro Conference': 'Metro Atlantic Athletic Conference' };

// ESPN sometimes repeats the school as both location and nickname
// ("Stonehill Stonehill", "Long Island University Long Island University").
function cleanTeamName(s) {
    const w = String(s || '').trim().split(/\s+/);
    if (w.length % 2 === 0) {
        const h = w.length / 2;
        if (w.slice(0, h).join(' ') === w.slice(h).join(' ')) return w.slice(0, h).join(' ');
    }
    return w.join(' ');
}
async function fetchTeamList(league) {
    const api    = leagueConf(league).api;
    const groups = {}; // teamId -> division/conference name

    if (isCollege(league)) {
        // College: the standings list every Division I team under its conference
        // (365 men's, 363 women's) — /teams would need several pages. `group` is
        // the conference id the team key's scoreboard request uses.
        const data = await fetchJson('https://site.api.espn.com/apis/v2/sports/basketball/' + api + '/standings');
        const out  = [];
        for (const conf of data?.children || [])
            for (const entry of conf.standings?.entries || []) {
                const t = entry.team || {};
                if (!t.id) continue;
                out.push({ value: String(t.id), abbr: t.abbreviation, name: cleanTeamName(t.displayName),
                           division: CONF_NAME_FIX[conf.name] || conf.name, group: String(conf.id) });
            }
        return out.sort((a, b) => a.name.localeCompare(b.name));
    }

    if (league === 'nba') {
        // NBA browses by division, which ESPN's /groups endpoint has.
        const data = await fetchJson(ESPN_BASE + 'nba/groups');
        for (const conf of data?.groups || [])
            for (const div of conf.children || [])
                for (const t of div.teams || []) groups[String(t.id)] = div.name;
    } else {
        // WNBA and G League have no divisions (and /groups comes back empty for
        // them) — browse by conference, taken from the standings. Standings also
        // list only active clubs, which filters out ESPN's defunct G League
        // entries (Ignite, etc.) that the /teams endpoint still returns.
        const data = await fetchJson('https://site.api.espn.com/apis/v2/sports/basketball/' + api + '/standings');
        for (const conf of data?.children || [])
            for (const entry of conf.standings?.entries || [])
                groups[String(entry.team.id)] = conf.name.replace(/ Conference$/, '');
    }

    const data  = await fetchJson(ESPN_BASE + api + '/teams?limit=100');
    const teams = (data?.sports?.[0]?.leagues?.[0]?.teams || []).map(x => x.team);
    return teams
        .filter(t => groups[String(t.id)])
        .map(t => ({
            value:    String(t.id),
            abbr:     teamAbbr(league, String(t.id), t.abbreviation),
            name:     t.displayName,
            division: groups[String(t.id)],
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

// Each league goes to the PI in its own message, and the big college lists in
// chunks: one ~100 KB message with every league never reached the panel.
const TEAM_CHUNK = 100;
async function sendLiveTeams(context) {
    const leagues = Object.keys(LEAGUES);
    let sent = 0;
    await Promise.all(leagues.map(async l => {
        const list = await getLiveTeamList(l).catch(e => { log(l + ' team list error:', e.message); return null; });
        if (!list || !list.length) return;
        for (let i = 0; i < list.length; i += TEAM_CHUNK) {
            const chunk = list.slice(i, i + TEAM_CHUNK).map(t => ({ value: t.value, abbr: t.abbr, name: t.name, division: t.division, group: t.group }));
            ws.send(JSON.stringify({ event: 'sendToPropertyInspector', context,
                payload: { event: 'teamsData', teams: { [l]: chunk }, append: i > 0 } }));
        }
        sent++;
        log('Sent live ' + l + ' teams to PI:', list.length);
    }));
    if (!sent) log('sendLiveTeams: all leagues failed, PI keeps its static fallback');
}

function fmtTime(iso) {
    try { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return '?:??'; }
}

// ── SVG key renderer ───────────────────────────────────────────────────────
function escXml(s) {
    return String(s).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}

// Turns a user-chosen hex color + opacity (0-100) into a fill/opacity pair for
// the SVG <rect>. Plain black if no custom background is set. Only applied to
// the steady-state key — the lead-change flash and fireworks use their own
// colors on top of it.
function resolveBgColor(cfg) {
    if (!cfg || !cfg.bgColor) return { fill: 'black', opacity: 1 };
    const hex = String(cfg.bgColor).replace('#', '');
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) return { fill: 'black', opacity: 1 };
    const opacityPct = cfg.bgOpacity != null ? Number(cfg.bgOpacity) : 100;
    const opacity    = Math.max(0, Math.min(100, isNaN(opacityPct) ? 100 : opacityPct)) / 100;
    return { fill: '#' + hex, opacity };
}

// Accepts an array of strings (auto-sized) or { text, fs, color } objects (explicit size).
// ── Stacked pregame layout ────────────────────────────────────────────────────
// Every pregame / upcoming-game key, on team keys and Scoreboard keys alike:
//   AWAY            (16)
//   @ HOME          (16, with a small "@" — or "vs" at neutral sites — raised
//                    to the middle of the capitals; the whole line centered)
//   Wednesday       (11.5, gray) — the weekday; "Sat 10/24" when 7+ days out
//   12:00 PM        (11.5) — or TBD when the start time isn't set
// On game day the day line goes away and the time is shown larger (14).
// One size for every matchup in every league; settled on real hardware
// (Windows + XL, Mac + Mini) with a separate font-test plugin, 2026-10-17.
const PRE_TEAM_FS = 16, PRE_AT_FS = 10, PRE_DAY_FS = 11.5, PRE_TIME_FS = 11.5, PRE_GAMEDAY_TIME_FS = 14;
const PRE_SPACING = 1.12, PRE_DAY_COLOR = '#BBBBBB', PRE_MAX_W = 66;
const PRESEASON_COLOR = '#2ECC71';   // preseason day line (same green as Live MLB Scores' spring training line)

// Offseason: nothing left on the schedule within the league's look-ahead (lookaheadDays). The team (or the board's
// league) over a gray "Offseason", in place of the old "No Game". A long
// name with a space goes on two lines rather than shrinking past readable.
function offseasonLines(name) {
    const fit = (t, max) => { let fs = max; while (fs > 9 && preWidth(t, fs) > PRE_MAX_W) fs -= 0.5; return fs; };
    const words = String(name).split(' ');
    if (words.length > 1 && fit(name, 18) < 12) {
        const mid = Math.ceil(words.length / 2);
        const a = words.slice(0, mid).join(' '), b = words.slice(mid).join(' ');
        const fs = Math.min(fit(a, 16), fit(b, 16));
        return [{ text: a, fs }, { text: b, fs }, { text: 'Offseason', fs: PRE_DAY_FS, color: PRE_DAY_COLOR }];
    }
    return [{ text: name, fs: fit(name, 18) }, { text: 'Offseason', fs: PRE_DAY_FS, color: PRE_DAY_COLOR }];
}

// Preseason day line, in green: "PRE Today" on game day, "PRE Sun" within the week,
// "PRE 11/22" further out (T.J., 2026-11-21: "PRE Sun 11/22" is too wide).
function preseasonDayLines(game, when) {
    let label = 'PRE Today';
    if (when.day) {
        try {
            const d = new Date(game.startIso);
            label = 'PRE ' + (when.day.includes(' ')
                ? d.toLocaleDateString([], { month: 'numeric', day: 'numeric' })
                : d.toLocaleDateString([], { weekday: 'short' }));
        } catch (e) { label = 'PRE'; }
    }
    return [{ text: label, fs: PRE_DAY_FS, color: PRESEASON_COLOR }, { text: when.time, fs: PRE_TIME_FS }];
}
// Helvetica-Bold advance widths (per 1000 em) — only used to shrink a team line
// that can't fit at 16 (e.g. G League's RCITY / VALLEY); unknown glyphs count wide.
const PRE_GLYPHS = {
    A: 722, B: 722, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278,
    J: 556, K: 722, L: 611, M: 889, N: 722, O: 778, P: 667, Q: 778, R: 722,
    S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
    0: 556, 1: 556, 2: 556, 3: 556, 4: 556, 5: 556, 6: 556, 7: 556, 8: 556, 9: 556,
    '&': 778, '-': 333, '.': 278, '@': 975, ' ': 278,
    // lowercase + slash (Helvetica Bold) for "Offseason", league names and the PRE day line
    '/': 278, a: 556, b: 611, c: 556, d: 611, e: 556, f: 333, g: 611, h: 611, i: 278, j: 278, k: 556, l: 278, m: 889,
    n: 611, o: 611, p: 611, q: 611, r: 389, s: 556, t: 333, u: 611, v: 556, w: 778, x: 556, y: 556, z: 500,
};
function preWidth(str, fs) {
    let u = 0;
    for (const ch of String(str)) u += PRE_GLYPHS[ch] !== undefined ? PRE_GLYPHS[ch] : 800;
    return u * fs / 1000;
}
function preFitFs(extraPx, text) {
    let fs = PRE_TEAM_FS;
    while (fs > 9 && extraPx + preWidth(text, fs) > PRE_MAX_W) fs -= 0.5;
    return fs;
}

// Day/time text for an upcoming game, by calendar days in the viewer's local time:
// game day → { day: null, time }, 1–6 days → { day: 'Thursday', time },
// 7+ days → { day: 'Sat 10/24', time }. tbd → time 'TBD'.
// A TBD game's placeholder time is often midnight Eastern, so its date is read
// in Eastern time (otherwise it would land on the day before out West).
function pregameWhen(iso, now, tbd) {
    try {
        const d = new Date(iso), n = now || new Date();
        const tz = tbd ? { timeZone: 'America/New_York' } : {};
        const ymd = x => Date.parse(x.toLocaleDateString('en-CA', tz) + 'T00:00:00Z'); // YYYY-MM-DD
        const days = Math.round((ymd(d) - ymd(n)) / 86400000);
        const time = tbd ? 'TBD' : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        if (days <= 0) return { day: null, time };
        if (days < 7)  return { day: d.toLocaleDateString([], { weekday: 'long', ...tz }), time };
        return { day: d.toLocaleDateString([], { weekday: 'short', ...tz }) + ' ' + d.toLocaleDateString([], { month: 'numeric', day: 'numeric', ...tz }), time };
    } catch (e) { return { day: null, time: tbd ? 'TBD' : '' }; }
}

// Lines for a stacked pregame key. `last` replaces the day/time lines (PPD / DELAY).
function pregameLines(awayAbbr, homeAbbr, neutral, day, time, last) {
    const pre = neutral ? 'vs' : '@';
    const lines = [
        { text: awayAbbr, fs: preFitFs(0, awayAbbr) },
        { home: homeAbbr, pre, afs: PRE_AT_FS, fs: preFitFs(preWidth(pre + ' ', PRE_AT_FS), homeAbbr) },
    ];
    if (Array.isArray(last)) lines.push(...last);
    else if (last) lines.push(last);
    else if (day)  lines.push({ text: day, fs: PRE_DAY_FS, color: PRE_DAY_COLOR }, { text: time, fs: PRE_TIME_FS });
    else          lines.push({ text: time, fs: PRE_GAMEDAY_TIME_FS });
    lines.spacing = PRE_SPACING;
    return lines;
}

// SVG for the "@ HOME" line. Stream Deck's renderer ignores dy / baseline
// shifts, so the line is drawn twice in the same centered layout: first with
// the "@" invisible, then with only the "@" visible, lifted so its middle sits
// at the middle of the capitals. Both copies lay out identically on any font.
function preHomeLineSvg(y, fs, item, color) {
    const lift  = 0.344 * fs - 0.276 * item.afs - 0.4;
    const attrs = `x="36" text-anchor="middle" xml:space="preserve" font-family="Helvetica Neue,Arial,sans-serif" font-size="${fs}" font-weight="600" fill="${color || 'white'}"`;
    const pre   = escXml(item.pre + ' '), home = escXml(item.home);
    return `<text y="${y.toFixed(2)}" ${attrs}><tspan font-size="${item.afs}" fill="none">${pre}</tspan><tspan>${home}</tspan></text>` +
           `<text y="${(y - lift).toFixed(2)}" ${attrs}><tspan font-size="${item.afs}">${pre}</tspan><tspan fill="none">${home}</tspan></text>`;
}

function makeImage(lines, lineSpacing = 1.4, bgColor = 'black', bgOpacity = 1, stale = false) {
    const W = 72, H = 72, PAD = 4, MAX_W = W - PAD * 2;

    const items = lines.map(l => {
        if (typeof l === 'string') {
            let fs = 16;
            while (fs > 8 && l.length * fs * 0.60 > MAX_W) fs--;
            return { text: l, fs };
        }
        return l;
    });

    const lineHeights = items.map(({ fs }) => fs * lineSpacing);
    const totalH      = lineHeights.reduce((a, b) => a + b, 0);
    let   y           = (H - totalH) / 2 + items[0].fs * 0.80;

    const rows = items.map(({ text, fs, color, home }, i) => {
        if (i > 0) y += lineHeights[i - 1] - items[i - 1].fs * 0.80 + fs * 0.80;
        if (home !== undefined) return preHomeLineSvg(y, fs, items[i], color);
        return `<text x="36" y="${y.toFixed(1)}" text-anchor="middle" fill="${color || 'white'}" ` +
               `font-family="Helvetica Neue,Arial,sans-serif" font-size="${fs}" font-weight="600">${escXml(text)}</text>`;
    }).join('');

    const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="144" height="144" overflow="hidden">` +
        `<rect width="${W}" height="${H}" fill="${bgColor}" fill-opacity="${bgOpacity}"/>` +
        rows + (stale ? `<circle cx="65" cy="7" r="3.2" fill="#FFB020"/>` : '') + `</svg>`;

    return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

function makeFireworks(frame, winnerColor, winnerName) {
    const W = 72, H = 72;
    const cx = 36, cy = 36;
    const COLORS = [winnerColor, '#FFD700', '#FFFFFF'];

    let circles = '';
    [0, 4, 8, 12, 16, 20, 24, 28, 32, 36].forEach((startFrame, burstIdx) => {
        const f = frame - startFrame;
        if (f < 0 || f >= 6) return;
        const progress = f / 5;
        const r        = 5 + progress * 28;
        const pSize    = Math.max(0.5, 3.5 - progress * 2.5);
        const opacity  = (1 - progress * 0.65).toFixed(2);
        for (let i = 0; i < 8; i++) {
            const angle = (i * 45 + burstIdx * 22.5) * Math.PI / 180;
            const px    = (cx + r * Math.cos(angle)).toFixed(1);
            const py    = (cy + r * Math.sin(angle)).toFixed(1);
            const color = COLORS[(i + burstIdx) % COLORS.length];
            circles += `<circle cx="${px}" cy="${py}" r="${pSize.toFixed(1)}" fill="${color}" opacity="${opacity}"/>`;
        }
    });

    const throb   = Math.floor(frame / 2) % 2 === 0;
    const winSize = throb ? 20 : 16;
    let nameSize  = 13;
    while (nameSize > 7 && winnerName.length * nameSize * 0.62 > 62) nameSize--;
    const nameY = throb ? 25 : 27;

    const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="144" height="144" overflow="hidden">` +
        `<rect width="${W}" height="${H}" fill="black"/>` +
        circles +
        `<text x="36" y="${nameY}" text-anchor="middle" fill="white" ` +
        `font-family="Helvetica Neue,Arial,sans-serif" font-size="${nameSize}" font-weight="700">${escXml(winnerName)}</text>` +
        `<text x="36" y="50" text-anchor="middle" fill="#FFD700" ` +
        `font-family="Helvetica Neue,Arial,sans-serif" font-size="${winSize}" font-weight="800">WIN!</text>` +
        `</svg>`;

    return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

async function playFireworks(context, winnerName, winnerColor) {
    if (flashing.has(context)) return;
    flashing.add(context);
    log('→ fireworks for', winnerName, winnerColor);
    try {
        for (let i = 0; i < 42; i++) {
            const img = makeFireworks(i, winnerColor, winnerName);
            ws.send(JSON.stringify({ event: 'setImage', context, payload: { image: img, target: 0 } }));
            await sleep(120);
        }
    } finally {
        flashing.delete(context);
        lastRender.delete(context);
        if (!keyAlive(context)) return; // key left the screen mid-animation — nothing to redraw
        // A Scoreboard key redraws its slot; a team key refetches its game.
        if (boardKeys.has(context)) renderBoardKey(context, boardSlotGame.get(context) || null);
        else refreshKey(context);
    }
}

// bgColor may be a plain CSS color string (flash colors, 'black') or a
// { fill, opacity } object (resolveBgColor's output).
function setKey(context, lines, lineSpacing, bgColor, force) {
    const bg  = (bgColor && typeof bgColor === 'object') ? bgColor : { fill: bgColor || 'black', opacity: 1 };
    const key = JSON.stringify({ lines, bg, stale: dataStale });
    if (!force) {
        if (lastRender.get(context) === key) return; // skip if unchanged
        lastRender.set(context, key);
    }
    ws.send(JSON.stringify({ event: 'setImage', context, payload: { image: makeImage(lines, lineSpacing, bg.fill, bg.opacity, dataStale), target: 0 } }));
}

// A key still on screen — team key or Scoreboard key.
function keyAlive(context) { return instances.has(context) || boardKeys.has(context); }

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// Card shown after the flash: top line white (team, or TIED), bottom line
// yellow ("UP 3" = lead margin, or the tied score). Sized to fit; same look as the other
// plugins' scoring cards.
const CARD_MS = 3000;
function cardLines(top, bottom) {
    const fit = (t, max) => Math.min(max, Math.floor(62 / (t.length * 0.62)));
    return [{ text: top, fs: fit(top, 24) }, { text: bottom, fs: fit(bottom, 16), color: '#FFD700' }];
}

// Flash: 5 solid blinks of the color with no text (2.0 s), then the card for
// 3 s, then back to the score.
async function flashKey(context, color, lines, spacing, restColor = 'black', card = null) {
    if (flashing.has(context)) return;
    flashing.add(context);
    log('→ flash', color, card ? JSON.stringify(card) : '');
    try {
        for (let i = 0; i < 5; i++) {
            if (!keyAlive(context)) return; // key was removed mid-flash
            setKey(context, [''], spacing, color, true);
            await sleep(200);
            setKey(context, [''], spacing, restColor, true);
            await sleep(200);
        }
        if (card && keyAlive(context)) {
            setKey(context, card, 1.3, 'black', true);
            await sleep(CARD_MS);
        }
    } finally {
        flashing.delete(context);
        lastRender.delete(context);
        if (keyAlive(context)) setKey(context, lines, spacing, restColor);
    }
}


// ══ Scoreboard action ═════════════════════════════════════════════════════════
// A second action in this plugin: every key you drag on becomes one slot of a
// board showing today's games for one league — NBA, WNBA or G League — in
// tip-off order. Same keys as the team action: lead-change / tie flash +
// card, red clock in crunch time, fireworks at the final.
//  • Each key stores its own settings, so different pages (or different
//    blocks of keys on one page) can show different leagues. Keys on the same
//    Stream Deck with the same settings form one board, filled in key order.
//  • A settings change applies to the whole board the key belongs to: every
//    Scoreboard key with the same settings that touches it (side or corner),
//    and the keys touching those. Boards with different settings can sit
//    side by side; two blocks with identical settings that touch are one board.
//  • Each board can have its own custom key background color.
//  • New keys start on the NBA.
//  • "Today" rolls over at 2am, same as the team keys. On a day with no games
//    the board shows the next game day's schedule (from ESPN's season
//    calendar), with the day on each key.
//  • More games than keys → the last key shows "+N more" (opens ESPN's
//    scoreboard for that league). Extra keys show "No Game".
//  • Shares the team keys' one-request-per-league scoreboard fetch.
const BOARD_ACTION = 'com.tj.livenbascores.scoreboard';
const BOARD_DEFAULTS = { league: 'nba', show: 'top25', sortBy: 'time', sortOrder: 'column', finalsLast: false, bgColor: null, bgOpacity: 100 };

const boardKeys       = new Map(); // context -> { device, coords, settings }
const boardSlotGame   = new Map(); // context -> game currently in that slot
let   boardOverflow   = new Set(); // contexts acting as "+N more"
let   boardTimer      = null;
let   boardRefreshing = false;
let   boardDebounce   = null;
let   boardGames      = [];        // every game on any board (drives the 15s crunch-time cadence)

function boardCfg(settings) {
    const s = Object.assign({}, BOARD_DEFAULTS, settings || {});
    // A brand-new key has no league yet: leave it unset (no default is saved) so it
    // never joins, or moves, a neighbouring board until the user picks one.
    s.unset = !(settings && settings.league && LEAGUES[settings.league]);
    s.league = s.unset ? '' : settings.league;
    // College boards: `show` = 'top25' or a conference id; `sortBy` = 'time' or 'rank'.
    // Pro boards ignore both (kept blank so they don't split a board).
    const college = !s.unset && isCollege(s.league);
    s.show   = college ? (/^(top25|\d+)$/.test(String(s.show || '')) ? String(s.show) : 'top25') : '';
    s.sortBy = college && s.sortBy === 'rank' ? 'rank' : 'time';
    s.sortOrder  = s.sortOrder === 'row' ? 'row' : 'column';
    s.finalsLast = !!s.finalsLast;
    s.bgColor    = /^#[0-9a-fA-F]{6}$/.test(String(s.bgColor || '')) ? s.bgColor : null;
    s.bgOpacity  = s.bgOpacity != null && !isNaN(Number(s.bgOpacity)) ? Number(s.bgOpacity) : 100;
    return s;
}
const boardSig    = st => [st.league, st.show, st.sortBy, st.sortOrder, st.finalsLast, st.bgColor || '', st.bgColor ? st.bgOpacity : ''].join('|');
// The scoreboard group a board reads: '' for pro leagues and the college Top 25
// (ESPN's featured games), else the conference id.
const boardGroup  = st => isCollege(st.league) && st.show !== 'top25' ? st.show : '';
const boardKeyCfg = st => ({ teamAbbr: '', league: st.league, bgColor: st.bgColor, bgOpacity: st.bgOpacity });
const boardMoreUrl = (league, group = '') => `https://www.espn.com/${leagueConf(league).web}/scoreboard` + (group ? '/_/group/' + group : '');

function clearKeyMemory(context) {
    prevLeader.delete(context); prevState.delete(context);
    lastRender.delete(context); currentGame.delete(context); flashing.delete(context);
    gameFinalAt.delete(context); boardSlotGame.delete(context);
}

// The board a key belongs to: same device, same settings, connected through
// touching keys (8 directions).
function boardBlock(context) {
    const start = boardKeys.get(context);
    if (!start || start.settings.unset) return [context];   // an unset key is never part of a board
    const sig = boardSig(start.settings), out = new Set([context]), queue = [context];
    while (queue.length) {
        const k = boardKeys.get(queue.shift());
        for (const [ctx, o] of boardKeys) {
            if (out.has(ctx) || o.device !== start.device || boardSig(o.settings) !== sig) continue;
            if (Math.abs(o.coords.row - k.coords.row) <= 1 && Math.abs(o.coords.column - k.coords.column) <= 1) {
                out.add(ctx); queue.push(ctx);
            }
        }
    }
    return [...out];
}

// Tell the settings panel how many keys make up this key's board, so it can
// warn that a change applies to all of them.
function sendBoardInfo(context) {
    const k = boardKeys.get(context);
    if (!k) return;
    const n = k.settings.unset ? 0 : boardBlock(context).length;
    ws.send(JSON.stringify({ event: 'sendToPropertyInspector', context, payload: { boardKeys: n } }));
}

function handleBoardEvent({ event, context, payload, device }) {
    switch (event) {
        case 'propertyInspectorDidAppear':
            sendBoardInfo(context);
            break;
        case 'willAppear': {
            const raw      = (payload && payload.settings) || {};
            const settings = boardCfg(raw);
            const coords   = (payload && payload.coordinates) || { row: 0, column: 0 };
            boardKeys.set(context, { device: device || '__unknown__', coords, settings });
            log('Scoreboard willAppear row=' + coords.row + ' col=' + coords.column + ' league=' + (settings.unset ? '(unset)' : settings.league) + ' keys=' + boardKeys.size);
            if (boardDebounce) clearTimeout(boardDebounce);
            boardDebounce = setTimeout(() => { boardDebounce = null; refreshBoard(); }, 300);
            break;
        }
        case 'willDisappear':
            boardKeys.delete(context);
            boardOverflow.delete(context);
            clearKeyMemory(context);
            if (boardKeys.size === 0 && boardTimer) { clearTimeout(boardTimer); boardTimer = null; log('Scoreboard: no keys — timer stopped'); }
            // Remaining keys re-flow right away (e.g. the last one becomes "+N more") instead of at the next poll.
            // Debounced like willAppear, so a page or profile switch that removes every key does one no-op refresh.
            else {
                if (boardDebounce) clearTimeout(boardDebounce);
                boardDebounce = setTimeout(() => { boardDebounce = null; refreshBoard(); }, 300);
            }
            break;
        case 'didReceiveSettings':
        case 'sendToPlugin': {
            const k = boardKeys.get(context);
            const incoming = payload && payload.settings;
            if (!k || !incoming) break;
            const next = boardCfg(incoming);
            if (boardSig(next) === boardSig(k.settings)) break; // our own setSettings echoing back
            // Find this key's board using its OLD settings, then move the whole board.
            const block = boardBlock(context);
            log('Scoreboard settings → ' + boardSig(next) + ' for ' + block.length + ' key(s)');
            for (const ctx of block) {
                const o = boardKeys.get(ctx);
                o.settings = next;
                clearKeyMemory(ctx);
                if (ctx !== context) ws.send(JSON.stringify({ event: 'setSettings', context: ctx, payload: next }));
            }
            refreshBoard();
            sendBoardInfo(context);
            break;
        }
        case 'keyUp': {
            const k      = boardKeys.get(context);
            if (!k || k.settings.unset) break;   // nothing chosen yet — nothing to open
            const league = k.settings.league, group = boardGroup(k.settings);
            if (boardOverflow.has(context)) {
                ws.send(JSON.stringify({ event: 'openUrl', payload: { url: boardMoreUrl(league, group) } }));
                break;
            }
            const game = boardSlotGame.get(context);
            if (game && game.link) { ws.send(JSON.stringify({ event: 'openUrl', payload: { url: game.link } })); break; }
            // "No Game" key: refresh the board and open ESPN's scoreboard for the league
            refreshBoard();
            ws.send(JSON.stringify({ event: 'openUrl', payload: { url: boardMoreUrl(league, group) } }));
            break;
        }
    }
}

function sortBoardKeys(contexts, order) {
    return contexts.sort((a, b) => {
        const ca = boardKeys.get(a).coords, cb = boardKeys.get(b).coords;
        if (order === 'row') return (ca.row - cb.row) || (ca.column - cb.column);
        return (ca.column - cb.column) || (ca.row - cb.row);
    });
}


// ── Today's games for one league (or the next game day's, if none today) ──────
// Today comes from the same cached scoreboard the team keys use. With no games
// today, the response's season calendar names the next game date, fetched once
// and cached for 10 minutes.
const nextDayCache   = {}; // league|group -> { today, fetchedAt, games }
const NEXT_DAY_TTL_MS = 10 * 60 * 1000;

// One malformed event in ESPN's payload shouldn't turn a whole board to "Err" —
// skip it and keep the rest.
function parseEvents(events, league) {
    const out = [];
    for (const e of Array.isArray(events) ? events : []) {
        try { out.push(parseEvent(e, league)); } catch (err) { log('Skipping unparseable event:', err.message); }
    }
    return out;
}

async function fetchBoardDay(league, group = '') {
    const data  = await fetchScoreboard(league, group);
    let games   = parseEvents(data?.events, league);
    if (!games.length) {
        const today  = scoreboardDateStr();
        const key    = league + '|' + group;
        const cached = nextDayCache[key];
        if (cached && cached.today === today && Date.now() - cached.fetchedAt < NEXT_DAY_TTL_MS) return cached.games;
        const cal  = (data?.leagues?.[0]?.calendar || []).map(c => String(typeof c === 'string' ? c : (c && (c.startDate || c.value)) || '').slice(0, 10).replace(/-/g, ''));
        const next = cal.filter(d => /^\d{8}$/.test(d) && d > today && d <= lookaheadLimitYmd(league)).sort()[0];   // the league's look-ahead at most
        if (next) {
            const nd = await fetchJson(scoreboardUrl(league, next, group));
            games = parseEvents(nd?.events, league); // the keys show the day themselves (pregameLines)
        }
        nextDayCache[key] = { today, fetchedAt: Date.now(), games };
    }
    return games.sort((a, b) => (a.startMs || 0) - (b.startMs || 0));
}

function boardGameList(games, st) {
    let list = games.slice();
    if (isCollege(st.league)) {
        // Top 25: a game shows if either team is ranked (ESPN's featured list can
        // also carry unranked showcase games). Ranking order: best rank in the game first.
        if (st.show === 'top25') list = list.filter(g => g.awayRank || g.homeRank);
        if (st.sortBy === 'rank') {
            const best = g => Math.min(g.awayRank || 99, g.homeRank || 99);
            list.sort((a, b) => (best(a) - best(b)) || ((a.startMs || 0) - (b.startMs || 0)));
        }
    }
    if (st.finalsLast) list = [...list.filter(g => g.state !== 'final'), ...list.filter(g => g.state === 'final')];
    return list;
}

function scheduleBoard() {
    if (boardTimer) clearTimeout(boardTimer);
    if (boardKeys.size === 0) { boardTimer = null; return; }
    const delay = boardGames.some(isClutchTime) ? 15_000 : 30_000; // same crunch-time rule as team keys
    boardTimer = setTimeout(async () => { await refreshBoard(); }, delay);
}

async function refreshBoard() {
    if (boardKeys.size === 0) return;
    if (boardRefreshing) return;
    boardRefreshing = true;
    try {
        // Boards = same device + same settings.
        const boards = new Map();
        for (const [ctx, k] of boardKeys) {
            if (k.settings.unset) {   // not on any board: prompt only, never fetched for
                clearKeyMemory(ctx); boardOverflow.delete(ctx);
                if (!flashing.has(ctx)) setKey(ctx, ['Select a', 'League in', 'Settings']);
                continue;
            }
            const id = k.device + '#' + boardSig(k.settings);
            if (!boards.has(id)) boards.set(id, { settings: k.settings, keys: [] });
            boards.get(id).keys.push(ctx);
        }
        // One fetch per league (and college group) in use, shared with the team keys.
        const dayKey  = st => st.league + '|' + boardGroup(st);
        const sources = new Map([...boards.values()].map(b => [dayKey(b.settings), b.settings]));
        const days = new Map();
        await Promise.all([...sources].map(async ([key, st]) => {
            try { days.set(key, await fetchBoardDay(st.league, boardGroup(st))); }
            catch (err) { log('Scoreboard fetch error (' + key + '):', err.message); days.set(key, null); }
        }));

        const overflow = new Set(), allGames = [];
        for (const b of boards.values()) {
            const st     = b.settings, cfg = boardKeyCfg(st), day = days.get(dayKey(st));
            const sorted = sortBoardKeys(b.keys.slice(), st.sortOrder);
            if (!day) { for (const ctx of sorted) if (!flashing.has(ctx)) setKey(ctx, [leagueConf(st.league).label, 'Err'], undefined, resolveBgColor(cfg)); continue; }
            const games = boardGameList(day, st);
            // A college Top 25 board on a day with games but none ranked shows "No Game", not Offseason.
            if (!games.length && day.length) { for (const ctx of sorted) renderBoardKey(ctx, null, cfg); continue; }
            if (!games.length) { sorted.forEach((ctx, i) => renderBoardOffseason(ctx, i === 0, leagueConf(st.league).label, cfg)); continue; }
            allGames.push(...games);
            const over  = games.length > sorted.length;
            const slots = over ? sorted.length - 1 : sorted.length;
            for (let i = 0; i < slots; i++) renderBoardKey(sorted[i], games[i] || null, cfg);
            if (over) {
                const ctx = sorted[sorted.length - 1];
                overflow.add(ctx);
                clearKeyMemory(ctx);
                setKey(ctx, [{ text: '+' + (games.length - slots), fs: 22, color: '#FFD700' }, { text: 'more', fs: 13, color: '#999999' }], 1.3, resolveBgColor(cfg));
            }
            log('Scoreboard ' + leagueConf(st.league).label + ': ' + games.length + ' games, ' + sorted.length + ' keys');
        }
        boardOverflow = overflow;
        boardGames = allGames;
    } catch (err) {
        log('Scoreboard error:', err.message);
        for (const [ctx, k] of boardKeys) if (!flashing.has(ctx)) setKey(ctx, [leagueConf(k.settings?.league)?.label || 'NBA', 'Err']);
    } finally {
        boardRefreshing = false;
        scheduleBoard();
    }
}

// Offseason board: the first key names the league over "Offseason", the rest go
// blank (a press still opens the league's scores page).
function renderBoardOffseason(context, first, label, cfg) {
    if (flashing.has(context)) return;
    boardSlotGame.set(context, null);
    prevLeader.delete(context); prevState.delete(context);
    setKey(context, first ? offseasonLines(label) : [{ text: '', fs: 16 }], 1.4, resolveBgColor(cfg));
}

function renderBoardKey(context, game, cfg) {
    if (flashing.has(context)) return;
    const k = boardKeys.get(context);
    if (k && k.settings.unset) { setKey(context, ['Select a', 'League in', 'Settings']); return; }
    cfg = cfg || boardKeyCfg(k ? k.settings : boardCfg({}));
    boardSlotGame.set(context, game);
    if (!game) {
        prevLeader.delete(context); prevState.delete(context);
        setKey(context, ['No', 'Game'], undefined, resolveBgColor(cfg));   // matches the other Scoreboards
        return;
    }
    presentGame(context, game, cfg);
}
