# Doodle Jazz

[Listen to Doodle Jazz](https://moswald14.github.io/doodle-jazz/).

Doodle Jazz plays original jazz in your browser. In the Renaissance sessions, the upright bass answers the piano and the player highlights the current chord within the eight most recent changes. **I dig this!** sits alongside **Play jazz**. Use the station row at the top of **Controls** to save or open a station, then use the circle of fifths to choose a key. Beats per bar and phrase length sit inside the circle.

The trio uses lossless recordings of grand piano, upright bass, and a stereo acoustic drum kit, with synthesized alternatives if the samples are unavailable. In swing, the drummer keeps time on the ride, closes the hi-hat on two and four, and answers the lead in the gaps. Cool jazz uses recorded brushes. **New set** and **Shuffle the trio** take effect when the current four-bar phrase ends, and larger tempo changes ease in over three bars. [Sound credits](sounds/)

Polka plays in two with accordion-style reeds and alternating bass. Jazz waltz starts in three with brushes. New Orleans second line uses a parade snare and a syncopated bass drum. Jazz manouche pairs short chord chops with a root–fifth bass.

Under **Genre**, choose a preset to set all three players. The instrument controls group genre, level, and mute. Change any instrument genre to create a **Custom** mix that uses the preset's chord chart. The parts share the same key, tempo, and beats per bar. Changes take effect on the next bar and travel with saved stations and copied links.

**Shuffle the trio** changes one or two instrument genres and brings the mix in at the next phrase. **Undo** restores the previous choices. An active saved beatMAP takes priority over the drummer's genre.

Each genre has its own stage artwork. In **Share**, **Copy settings link** shares the controls in a short code made from letters and numbers. **Copy station link** uses a more compact, self-contained code for the controls, opening seed, station name, and up to 32 learned chord progressions with their play weights. Existing settings and station links can still open. Stations use the built-in sounds.

Open **Live sheet music** to see the piano, bass, drums, and chords. The cursor follows the current beat. Turn off **Follow live** to read a recent measure. **Print score + tabs** makes a combined layout, and **Print tabs** prints only the tablature. Both buttons can also save a PDF through the browser. [Notation licenses](vendor/)

Choose **Tablature** in **Live sheet music** to switch views during playback. The tabs use standard six-string guitar and four-string bass tuning. The guitar keeps the piano melody and may move accompaniment notes between octaves for playable fingering. The print layout aligns the guitar and bass tabs beneath their staves, with one set of chord symbols and one drum staff for each line of music.

**I dig this!** saves an eight-chord recording, its sheet music and tabs, and any beatMAP that was playing when you clicked. Open **Saved grooves → Sheet music & tabs** to read or print that recorded passage. The cursor follows its audio replay. Saved grooves also offer the editable beatMAP and **Play with band** when a beatMAP is available.

Jazz starts with band drums by default. Existing beatMAP grooves can still be replayed from **Saved grooves**. Choose a **Drum genre** to return to the band kit.

Choose **Auto-shuffle** for a new mix after 5, 15, 30, or 60 minutes of playback. **Listen forever** locks the transport while the page is open and the device is awake.

With **Announcer** enabled and an English voice installed, the band pauses for spoken changes and then resumes. **Voice settings** has voice selection, volume, a clock color switch, a personal sign-off, and a preview. These preferences stay in the current browser.

For development, serve this folder with an HTTP server at localhost. The AudioWorklet uses the same origin as the page. The deployed site uses HTTPS.

The [private listener dashboard](https://supabase.com/dashboard/project/qjyejfoxoumnhqhnfrqr/explorer/notebook/da2874ff-2837-49b9-a23d-030f4d81dfb1) reports daily distinct browsers after playback begins with sound on. The listener counter runs on the public site, uses a random ID that resets daily at midnight Eastern time, and honors browser privacy signals. Counts are available from installation onward. The database setup is in [listener-analytics.sql](listener-analytics.sql).

The music engine and design come from [Doodlekeeper 0.16b](https://github.com/moswald14/doodletick/tree/0.16b/keeper). Doodle Jazz source is licensed under GPL-3.0-only. The [VDO.Ninja SDK license](./vdoninja-sdk-license.txt) covers the vendored casting SDK.
