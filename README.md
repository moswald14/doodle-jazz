# Doodle Jazz

[Listen to Doodle Jazz](https://moswald14.github.io/doodle-jazz/).

Doodle Jazz plays original jazz in your browser. In the Renaissance sessions, the upright bass answers the piano and the player highlights the current chord within the eight most recent changes. **Controls** sits just under **I dig this!** with genre, tempo, and volume up front. Open **Band mix**, **Arrangement**, or **Playback & voices** for more.

The trio uses lossless recordings of grand piano, upright bass, and a stereo acoustic drum kit, with synthesized alternatives if the samples are unavailable. In swing, the drummer keeps time on the ride, closes the hi-hat on two and four, and answers the lead in the gaps. Cool jazz uses recorded brushes. **New set** and **Shuffle the trio** take effect when the current four-bar phrase ends, and larger tempo changes ease in over three bars. [Sound credits](sounds/)

Polka plays in two with accordion-style reeds and alternating bass. Jazz waltz starts in three with brushes. New Orleans second line uses a parade snare and a syncopated bass drum. Jazz manouche pairs short chord chops with a root–fifth bass.

Under **Genre**, pick a style independently for piano, bass, or drums, or choose **Follow band**. The band genre sets the chord chart and suggested meter. The parts share the same chords, key, tempo, and beats per bar. Changes take effect on the next bar and travel with saved stations and copied links.

**Shuffle the trio** pairs compatible genres for the three players, such as cool-jazz piano over a swing bass line and bebop drums. The mix joins at the next phrase. **Undo** restores the previous choices. An active saved beatMAP takes priority over the drummer's genre.

Each genre has its own stage artwork. Under **Controls → Stations**, enter a name and choose **Save current station** to reopen the setup later in the same browser. In **Share**, **Copy settings link** shares the controls in a short code made from letters and numbers. Existing settings links still work. **Copy station link** shares the controls, opening seed, and up to 32 learned chord progressions with their play weights. Its code includes a SHA-256 checksum and enough data to recreate those choices in a fresh browser. Stations use the built-in sounds. Saved grooves and imported voices have their own file exports.

**Live sheet music** writes the piano, bass, drums, and chord symbols as each measure plays. The cursor follows the current beat. Turn off **Follow live** to read a recent measure, or choose **Print score + tabs** to print or save the latest four as a PDF. The notation writes the rhythms on a sixteenth-note grid with a swing marking where appropriate. [Notation licenses](vendor/)

Choose **Tablature** in **Live sheet music** to switch views during playback. The tabs use standard six-string guitar and four-string bass tuning. The guitar keeps the piano melody and may move accompaniment notes between octaves for playable fingering. The print layout aligns the guitar and bass tabs beneath their staves, with one set of chord symbols and one drum staff for each line of music.

**I dig this!** saves an eight-chord recording, its sheet music and tabs, and any beatMAP that was playing when you clicked. Open **Saved grooves → Sheet music & tabs** to read or print that recorded passage. The cursor follows its audio replay. Saved grooves also offer the editable beatMAP and **Play with band** when a beatMAP is available.

Jazz starts with band drums by default. Existing beatMAP grooves can still be replayed from **Saved grooves**. Choose a **Drum genre** to return to the band kit.

Keep the page open and the device awake. The browser can speak shuffle updates and the Doodle Clock color when an English speaking voice is installed.

For development, serve this folder with an HTTP server at localhost. The AudioWorklet uses the same origin as the page. The deployed site uses HTTPS.

The [private listener dashboard](https://supabase.com/dashboard/project/qjyejfoxoumnhqhnfrqr/explorer/notebook/da2874ff-2837-49b9-a23d-030f4d81dfb1) reports daily distinct browsers after playback begins with sound on. The listener counter runs on the public site, uses a random ID that resets daily at midnight Eastern time, and honors browser privacy signals. Counts are available from installation onward. The database setup is in [listener-analytics.sql](listener-analytics.sql).

The music engine and design come from [Doodlekeeper 0.16b](https://github.com/moswald14/doodletick/tree/0.16b/keeper). Doodle Jazz source is licensed under GPL-3.0-only. The [VDO.Ninja SDK license](./vdoninja-sdk-license.txt) covers the vendored casting SDK.
