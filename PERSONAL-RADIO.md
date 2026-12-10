# DoodleJazz Personal Radio

This web update adds personal listening modes to the existing local jazz engine. It uses the approved artwork with the musical-note and radio characters kept separate.

## Player refinement beta

**Play My Mix** starts the current personal mix, saved station, or shared arrangement. Volume, Mute, and Auto Shuffle stay in the player toolbar. Volume and mute are device preferences and carry across station changes. **Stations & sharing** opens the saved stations and both link formats.

Open **Inside the Band** for the instrument mix, timing, shuffle source, and announcer. **Your taste** contains Mirror, Complement, Dream, Discovery, the five musical personality controls, and the favorites and taste import tools. The same drawer gives saved moments, routines, and optional pulse input their own sections.

## Beta backlog

1. **Official DoodleJazz Radio.** Retire public World Radio and community broadcaster setup. Prepare Uppy (energetic), Easy (laid-back, working name), and Sleepy (calm). Each station needs a verified stream before the site can label it live. Keep personal stations and their share links.
2. **Public listening time.** Use the existing analytics infrastructure where it fits. Accumulate verified, unmuted playing time across concurrent listeners. Exclude idle, stopped, paused, and muted time. Make ingestion idempotent, publish aggregate totals only, and show an unavailable state when the total cannot be fetched. Use a vintage radio counter for the display.
3. **Beta Testing.** Give experimental music a separate, opt-in audition area with a way back to the current mix. Keep normal station behavior independent of experiments.
4. **Endless Fill and Hot Swing auditions.** Give Endless Fill a steady ride or hi-hat pulse, evolving snare, tom, brush, and ghost notes, recurring motifs, and stable harmony. Let piano and bass respond at soft, moderate, and energetic levels. For Hot Swing, use Cab Calloway's “Reefer Man” as a historical reference for early swing, rhythmic bass, instrumental responses, and lively percussion. Compose original material and audition both arrangements before integrating either one.
5. **Jazz Atlas.** Reuse the local catalog prototype separately from playback. Follow credited musicians, bands, sessions, recordings, versions, arrangements, and historical styles into a persistent graph with deduplication, source links, and provenance. Track catalog records, available audio, actual audio analysis, and broadcast rights separately. The current prototype follows metadata on demand.

If bass pops recur, capture the station or track, timestamp, settings, output device, and a repeatable example before changing the bass engine. Keep the existing broadcast-video workflow in place.

## What works

- **Mirror, Complement, Dream, and Discovery.** Each mode keeps an independent named taste profile. Energy changes musical pace and instrumentation; density, recurring hooks, harmonic color, and syncopation alter the notes the composer plays. Complement contrasts energy and space while preserving other preferences. Dream reduces activity and disables guest voices and solos.
- **Favorites imports.** CSV/JSON imports and manual entries stay in browser storage. Explicit musical tags can suggest settings for review. Song titles and artists do not imply measured audio characteristics. Applying a suggestion is a separate user action.
- **Contextual progression memory.** “I dig this!” teaches the currently audible personal context. Existing manual-mode progression memory remains available.
- **Saved moments.** An AudioWorklet captures up to the preceding 20 seconds of the actual generated output. IndexedDB stores the latest 12 stereo PCM16 WAVs within 64 MiB. Replay uses the saved audio, while “More like this” generates a variation. Download important clips before removing browser data.
- **Daily routines.** Local schedules use an explicit IANA time zone, including overnight and daylight-saving behavior. The first overlapping routine wins. Manual mode or band edits take priority for one hour. Routines resume when the page is awake; this is not an operating-system background scheduler.
- **Optional pulse input.** An explicit user gesture can connect a device exposing the standard Bluetooth Heart Rate Service. Smoothed, fresh readings make bounded changes to tempo and density at phrase boundaries. Unwind, Focus, and Move are user-selected purposes. Disconnection, old readings, or lost sensor contact restore the chosen mix. The simulator is explicitly enabled and labeled.
- **World Radio tools.** Save up to 12 HTTPS stream URLs and listen with native audio controls. Copy the existing compact station link or download a music-only broadcaster setup. Public streaming requires a running audio source and a separate streaming server.

## External connections

No Spotify, Apple Music, YouTube, calendar, Samsung Health, or Health Connect account is connected by this update. A watch needs to expose the supported Bluetooth service; Galaxy Fit3 or other smartwatch compatibility is not assumed. File imports must come from sources that permit the intended use.

No broadcast server, paid hosting subscription, public directory listing, or new scheduled publishing automation is created. The existing station-video workflow is unchanged. AzuraCast and Icecast links in the radio room lead to their official sites.

## Storage and sharing

- Musical profiles, favorites, routines, and context-specific chord likes use the local key doodle-jazz-personal-v1.
- Pulse readings remain in memory. They are not included in profile exports, station links, broadcaster downloads, or saved-moment metadata.
- Profile exports contain only the named five-factor taste profile. Broadcaster exports contain validated musical settings and the existing station URL.
- Existing J1–J9 and S1/S2 link formats are unchanged. They share their original musical recipe, not new personal profiles, pulse readings, or routine data. Use the separate taste export to transfer a personal profile.
- Saved audio records the generated output after its mix/effects and user volume. It does not use a microphone or record an external radio stream.
- Metadata follows the scene acknowledged at audible playback. A 20-second recording can span a musical transition; replay remains the exact captured audio.
- Browser storage failures are reported. There is no cloud account sync in this update.

## Source map

| File | Responsibility |
| --- | --- |
| jazz-core.mjs | Optional deterministic musical personality; absent/null preserves the legacy score and metadata |
| jazz-personal-model.mjs | Profiles, explicit-tag suggestions, imports, schedules, and bounded pulse rules |
| jazz-heart-sensor.mjs | Bluetooth packet parsing and connection lifecycle |
| jazz-personal-ui.mjs | Personal controls, local state, routines, simulator, and saved-moment UI |
| jazz-moments.mjs | Capture lifecycle, WAV encoding, IndexedDB storage, metadata filtering |
| jazz-moment-capture-worklet.mjs | Bounded audio ring buffer with a silent tap output |
| jazz-radio-room.mjs | User-supplied streams, link sharing, and broadcaster exports |
| jazz-player.mjs | Existing player integration and phrase-boundary scene changes |

## Run and verify

Serve this directory over localhost or HTTPS, then open index.html. Audio starts from a Play gesture.

    python3 -m http.server 8766 --bind 127.0.0.1
    node --test tests/*.test.mjs

The optional browser scripts use Playwright with Chromium and a running local server:

    node tests/personal-room-browser.mjs
    node tests/personal-state-browser.mjs

The unit suite includes the unchanged 2,432-bar legacy composition hash, determinism across genres/meters, existing player and station behavior, malformed-input rejection, WAV sample bounds, local retention, export privacy, overnight/DST routines, sensor freshness, and connection cleanup. The browser scripts are intended to exercise actual generated audio, persisted WAV replay, UI state transitions, and narrow layouts; consult the test run results for what was verified in the current environment.

This is a website source update. It does not replace a signed Windows/Android release or claim hardware pairing was tested on a physical watch.

## Verification record — December 9, 2026

- All 66 automated unit tests passed after integration.
- GitHub Pages deployed the main implementation commit 037387ca865d36d8f933ea652137c0a49c30fd7c successfully.
- The deployed page was opened in the cloud browser and its approved artwork and personal controls were visually inspected.
- Live generated playback produced a positive output meter and advancing musical time. Dream mode changed the live arrangement and tempo through a phrase transition.
- An 18-second moment was saved, replayed through native audio controls while the band paused, and remained available after a full page reload.
- Manual favorite entry and explicit-tag suggestions worked; the suggestion remained a draft until Apply.
- A local America/New_York routine selected its mode. Choosing another mode displayed the one-hour manual override. The test routine was disabled after verification.
- The simulator displayed SIMULATED with smoothed BPM, adjusted the chosen tempo by a small amount, and restored it when disabled.
- Station-link copying succeeded.

The two optional headless browser scripts could not run in the local test environment because Chromium was missing and its download was unavailable. They are not counted as passed tests. A physical Bluetooth watch, external radio stream playback, account connections, and a narrow device viewport were not verified in this run.
