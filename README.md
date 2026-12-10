# Doodle Jazz

[Listen to Doodle Jazz](https://moswald14.github.io/doodle-jazz/).

## Personal Radio

Press **Play My Mix** to start. The playback controls are together below the track title, including Previous, Next, Stop, Volume, Mute, and Auto Shuffle. Open **Inside the Band** for the band mix and the four personal listening modes, including their musical personality and favorites controls. Saved audio moments, daily routines, and optional Bluetooth heart-rate input are in the same drawer.

See [Personal Radio: features, connections, privacy, and verification](PERSONAL-RADIO.md) for the implemented behavior and remaining external integrations. Personal profiles stay on the device. Existing compact station links remain compatible; use the separate taste export to move a personal profile.

## The band

Doodle Jazz plays original jazz in your browser. **I dig this!** sits alongside **Play My Mix**. Use **Stations & sharing** below the player to save, open, or share a station. Leave the name blank to save it under the current stage title. Under **Inside the Band → Band mix**, the circle of fifths selects the key, with beats per bar and phrase length inside the circle.

The band uses lossless recordings of grand piano, upright bass, acoustic drums, and tenor sax, with synthesized alternatives if the samples are unavailable. In swing, the drummer keeps time on the ride, closes the hi-hat on two and four, and answers the lead in the gaps. Cool jazz uses recorded brushes. **New set** and **Shuffle the trio** take effect when the current four-bar phrase ends, and larger tempo changes ease in over three bars. [Sound credits](sounds/)

Polka plays in two with accordion-style reeds and alternating bass. Jazz waltz starts in three with brushes. New Orleans second line uses a parade snare and a syncopated bass drum. Jazz manouche pairs short chord chops with a root–fifth bass.

Under **Genre**, choose a preset to set all three players. The instrument controls group genre, level, and mute. Change any instrument genre to create a **Custom** mix that uses the preset's chord chart. The parts share the same key, tempo, and beats per bar. Changes take effect on the next bar and travel with saved stations and copied links.

Select the star beside Piano, Bass, or Drums to feature that player. The featured part gets more musical detail while the other two support it. Choose **Even mix** to clear the star. The choice travels with saved stations and copied links.

**Shuffle the trio** changes one or two instrument genres and brings the mix in at the next phrase. **Undo** restores the previous choices. An active saved beatMAP takes priority over the drummer's genre.

Choose **Mood** under **Inside the Band → Band mix**. Sleepy keeps the band at 55–82 BPM with softer drums. Focus stays at 84–112 BPM with smaller changes. Uppy runs at 118–156 BPM with a brighter mix and stronger beat. Balanced uses the full range. Mood guides random and scheduled shuffles. Opening a station yourself recalls its saved mix.

Each genre has its own artwork and title vocabulary. The stage title is generated from the audible arrangement and its seed. With a custom trio, the title and picture follow the first instrument that differs from the preset, in piano, bass, and drums order. **Dark mode** is in the header and master volume goes to 110%. **Copy settings link** shares the controls in a short code made from letters and numbers. **Copy station link** uses a self-contained code for the controls, opening seed, station name, and up to 32 learned chord progressions with their play weights. Existing settings and station links can still open. Stations use the built-in sounds.

**Tenor sax** is on by default for fresh sessions. The sax plays short pickups and trades four-bar solos with piano, bass, and the optional **Scat singer**. **Cue sax solo** brings the horn in at the next phrase. The piano and bass each have a **Solo** checkbox. **Drum fills** adds short phrase-ending fills to the band's drum patterns. These switches travel with saved stations and share links. Sax and scat notes appear on the melody line, while bass solos appear on the bass staff. Beat-only arrangements play drums.

**Previous** and **Next** move through your saved stations. If there is no other saved station, **Next** starts a different set and **Previous** can return to an earlier set from this session. The last opened station is remembered on this device.

**I dig this!** remembers the recent chord progression in the background. When **Recall liked progressions** is on, the band sometimes works those changes into a later chorus. The compact **Earlier recordings** drawer gives you access to the audio saved by previous versions.

The player renders audio in advance and fills up to about eight seconds ahead. Output volume and mute apply immediately. Musical changes join the band at a bar or phrase boundary. The band gives one player a four-bar feature about every two minutes. Bass solos can be enabled in the bass controls.

Jazz starts with band drums by default. Existing beatMAP grooves can still be replayed from **Saved grooves**. Choose a **Drum genre** to return to the band kit.

Choose an **Auto Shuffle** interval of 5, 15, 30, or 60 minutes of playback. In **Band mix**, **Shuffle from** can make random mixes, cycle through the stations saved in this browser, or alternate the two. **Vary key** can move a random mix to a neighboring key and **Vary beats per bar** chooses a meter that suits the genre. Both switches are optional and take effect at the next musical phrase. **Open station** and station rotation load the arrangement, seed, and learned progressions in the current player at the next phrase. Your master volume, mute, theme, announcer, and timer preferences carry over. **Listen forever** locks the transport while the page is open and the device is awake.

The **Announcer** is on by default. Chad uses Piper Joe in supported browsers, with an installed English voice as a fallback. The first announcement or **Preview voice** loads about 28 MB of voice files. Speech is made on your device, and the music continues while Joe prepares the line. The band pauses for spoken changes, including when the sax or singer joins, and resumes afterward. Under **Voice settings**, choose a voice and level or edit the default sign-off, “This is Chad with Doodle Jazz.” **Chad’s one-liners** rotate at set changes and between solo sections. **News → Read on air** reads fresh bulletins at musical breaks with or without Auto-shuffle. **Read latest** plays the current brief on demand and shows its sources. [Voice credits](vendor/piper-joe/)

A [GitHub Actions workflow](https://github.com/moswald14/doodle-jazz/actions/workflows/publish-jazz-news.yml) checks for good news around the world every two hours. Set the `JAZZ_NEWS_TOPIC` Actions variable for a standing topic, or enter a topic when running the workflow by hand for a single bulletin. The `OPENAI_API_KEY` Actions secret stays on GitHub in the `OPENAI_API_KEY` environment. A successful brief uses GPT-6 Luna with one web search and goes out to all listeners. The publisher tries discounted Flex processing first, then uses standard pricing if Flex is at capacity. [OpenAI pricing](https://developers.openai.com/api/docs/pricing)

**Tip** opens the creator’s PayPal.Me page. **Sponsor & tip breaks** plays the creator’s tip message after 15 minutes of listening and then at most every 30 minutes. To run a paid spot, set `jazzSponsor` in [jazz-site-config.mjs](jazz-site-config.mjs) to an object with the sponsor’s `name`, approved `message`, and optional HTTPS `url`. The announcement identifies the sponsor as paid before the copy. Listeners can switch the breaks off under **Voice settings**. [FTC endorsement guidance](https://www.ftc.gov/news-events/topics/truth-advertising/advertisement-endorsements)

For development, serve this folder with an HTTP server at localhost. The AudioWorklet uses the same origin as the page. The deployed site uses HTTPS.

The [private listener dashboard](https://supabase.com/dashboard/project/qjyejfoxoumnhqhnfrqr/explorer/notebook/da2874ff-2837-49b9-a23d-030f4d81dfb1) reports daily distinct browsers after playback begins with sound on. The listener counter runs on the public site, uses a random ID that resets daily at midnight Eastern time, and honors browser privacy signals. Counts are available from installation onward. The database setup is in [listener-analytics.sql](listener-analytics.sql).

The music engine and design come from [Doodlekeeper 0.16b](https://github.com/moswald14/doodletick/tree/0.16b/keeper). Doodle Jazz source is licensed under GPL-3.0-only. The [VDO.Ninja SDK license](./vdoninja-sdk-license.txt) covers the vendored casting SDK.


## Render a three-hour station edition

Copy a settings link from **Share**, then run these commands from the repository with Node, Python 3 and FFmpeg installed. Set `FFMPEG` to the executable path if needed. Choose `sleepy` or `uppy` and supply a release date and a fresh cover image.

```sh
node scripts/render-station-edition.mjs "SETTINGS_URL" sleepy 2026-12-02 mix
python scripts/package-station-video.py mix cover.png release "Your title" "Your introduction"
```

The opening keeps the station's trio and meter. Each five-minute change uses the selected mood and the station's key and meter shuffle preferences. The music stays with the ensemble for all 36 chapters. The render saves a stereo WAV and the chapter seeds and settings. Packaging produces a 1080p MP4 with chapters, cover thumbnail, upload description and verification results. The description includes the station, Windows download and sample credits.

## Windows app

[Download Doodle Jazz Desktop for Windows x64](https://github.com/moswald14/doodle-jazz/releases/latest). The portable app runs offline. In version 2.0.4 or later, use **Updates → Check for Windows app update…** to install newer Windows versions from inside the app.
