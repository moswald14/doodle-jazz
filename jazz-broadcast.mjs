// SPDX-License-Identifier: GPL-3.0-only
import { jazzNewsFeed, jazzSponsor } from './jazz-site-config.mjs?v=3';

const minute = 60;
const maxNewsAge = 72 * 60 * 60 * 1000;
const houseSpot = 'Enjoying the music? You can tip the creator of Doodle Jazz using the Tip link at the top of the page. Thanks for listening.';
const sponsorSpot = jazzSponsor?.name?.trim() && jazzSponsor?.message?.trim()
  ? `This is a paid sponsorship from ${jazzSponsor.name.trim()}. ${jazzSponsor.message.trim().slice(0, 280)}` : '';
const chadLines = [
  'The drummer brought brushes. We’re expecting a clean sweep.',
  'We found the pocket. Please leave it where you found it.',
  'That turnaround took the scenic route.',
  'If the bass walks off, assume it’s still keeping time.',
  'That rest was doing a lot of work.',
  'We tried taking five. Somebody counted us back in.',
  'That chord had a lot to get off its chest.',
  'The piano takes requests. It mostly requests more piano.',
  'That flat was intentional. The rent is another story.',
  'Our sheet music has a dress code. Everything’s in flats.',
  'The band has a plan. It’s penciled in.',
  'The one is around here somewhere.',
  'The bass walked into a bar. Then three more.',
  'There’s a whole meeting happening on beats two and four.',
  'The ceiling is low. We make up for it with extensions.',
  'We go easy on the cymbals. They have a lot to carry.',
  'The last chord is still deciding how it feels.',
  'We rehearsed the part where it sounds spontaneous.',
  'The band gets paid by the chord. That explains the ninths.',
  'This room takes its coffee with a little swing.'
];

function httpsLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {}
  return '';
}

export function createJazzBroadcast({ announcer, settings, enabled }) {
  const $ = id => document.getElementById(id);
  const details = document.querySelector('.announcer-settings');
  const headlines = $('announce-headlines'), sources = $('announce-news-sources'), status = $('announce-news-status');
  const timing = $('announce-news-timing');
  const sponsorLink = $('announce-sponsor-link');
  const sponsorURL = sponsorSpot && httpsLink(jazzSponsor.url);
  if (sponsorURL) {
    sponsorLink.href = sponsorURL;
    sponsorLink.textContent = 'Visit ' + jazzSponsor.name;
    sponsorLink.hidden = false;
  }
  let bulletin = null, refreshing = null, nextSpot = 15 * minute;
  let nextLine = 2 * minute, unspoken = [], lastLine;
  let shuffleMinutes = 0, cycles = 0, newsDue = false;

  function chadLine() {
    if (!unspoken.length) unspoken = [...chadLines];
    const choices = unspoken.filter(line => line !== lastLine);
    const line = choices[Math.floor(Math.random() * choices.length)];
    unspoken.splice(unspoken.indexOf(line), 1);
    lastLine = line;
    return line;
  }

  function recentNews() {
    return bulletin && Date.now() - Date.parse(bulletin.publishedAt) < maxNewsAge ? bulletin : null;
  }

  function paint() {
    const news = recentNews();
    headlines.disabled = !news || announcer.speaking();
    sources.hidden = !news;
    sources.replaceChildren();
    if (!news) {
      status.textContent = 'No recent news brief is available.';
      return;
    }
    const date = new Date(news.publishedAt).toLocaleDateString();
    status.textContent = news.topic + ' · ' + date;
    for (const { url, title } of news.sources) {
      const link = document.createElement('a');
      link.href = url;
      link.textContent = title;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      sources.append(link);
    }
  }

  function paintTiming(seconds, nextShuffleAt, waitingForShuffle) {
    const interval = shuffleMinutes * settings.newsEvery;
    let text = '';
    if (!settings.newsEvery) text = 'Automatic news is off.';
    else if (!interval) text = 'Turn on Auto-shuffle to schedule news.';
    else if (newsDue) text = 'News at the next break.';
    else if (seconds === undefined) text = 'Every ' + interval + ' min of playback.';
    else {
      const untilShuffle = waitingForShuffle ? 0 : Math.max(0, nextShuffleAt - seconds);
      const untilNews = untilShuffle + (settings.newsEvery - cycles - 1) * shuffleMinutes * minute;
      text = untilNews ? 'Next news in about ' + Math.ceil(untilNews / minute) + ' min of playback.' : 'News at the next shuffle.';
    }
    if (timing.textContent !== text) timing.textContent = text;
  }

  function refresh() {
    if (refreshing || !jazzNewsFeed) return refreshing;
    refreshing = (async () => {
      try {
        const reply = await fetch(jazzNewsFeed, { credentials: 'omit', cache: 'no-cache', signal: AbortSignal.timeout(7000) });
        if (!reply.ok) throw new Error('News unavailable.');
        const news = await reply.json();
        const age = Date.now() - Date.parse(news.publishedAt);
        const links = Array.isArray(news.sources) ? news.sources.slice(0, 4)
          .flatMap(({ url, title } = {}) => {
            const safe = httpsLink(url);
            return safe && typeof title === 'string' && title.trim() ? [{ url: safe, title: title.trim().slice(0, 120) }] : [];
          }) : [];
        bulletin = typeof news.topic === 'string' && news.topic.length <= 100 &&
          typeof news.script === 'string' && news.script.trim() && news.script.length <= 420 &&
          age >= -minute * 1000 && age < maxNewsAge && links.length ? { ...news, sources: links } : null;
      } catch { /* A fresh bulletin can still play when the connection drops. */ }
      paint();
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  function newsCopy() {
    const news = recentNews();
    return news ? 'Here’s the Doodle Jazz news brief. ' + news.script : '';
  }

  const spotCaption = sponsorSpot ? 'Paid sponsorship' : 'Support Doodle Jazz';
  function resetNews() {
    cycles = 0;
    newsDue = false;
    paintTiming();
  }
  function setShuffleInterval(minutes) {
    shuffleMinutes = minutes;
    resetNews();
    if (shuffleMinutes && settings.newsEvery) void refresh();
  }

  headlines.addEventListener('click', () => {
    const copy = newsCopy();
    if (copy) announcer.say(copy, { preview: true, caption: 'News brief' });
  });
  $('announce-preview-spot').addEventListener('click', () =>
    announcer.say(sponsorSpot || houseSpot, { preview: true, caption: spotCaption }));
  details.addEventListener('toggle', () => { if (details.open) void refresh(); });
  $('announce-news-every').addEventListener('change', () => setShuffleInterval(shuffleMinutes));

  return {
    setShuffleInterval,
    reset() {
      nextSpot = 15 * minute;
      nextLine = 2 * minute;
      resetNews();
    },
    shuffled() {
      if (!shuffleMinutes || !settings.newsEvery) return;
      if (++cycles < settings.newsEvery) return;
      cycles = 0;
      newsDue = true;
      void refresh();
    },
    speaking(speaking) {
      headlines.disabled = speaking || !recentNews();
      $('announce-preview-spot').disabled = speaking;
    },
    tick(seconds, { lines, nextShuffleAt, waitingForShuffle, setChanged, atHead }) {
      if (enabled() && !announcer.speaking()) {
        let caption = '';
        if (newsDue) {
          const news = newsCopy();
          if (news || !refreshing) newsDue = false;
          if (news) { lines.push(news); caption = 'News brief'; }
        }
        if (settings.spots && seconds >= nextSpot) {
          nextSpot = seconds + 30 * minute;
          lines.push(sponsorSpot || houseSpot);
          caption = caption ? caption + ' · ' + spotCaption : spotCaption;
        }
        if (settings.oneLiners && !caption && (setChanged || atHead && seconds >= nextLine)) {
          nextLine = seconds + 8 * minute;
          lines.push(chadLine());
        }
        if (lines.length) announcer.say(lines.join(' '), { caption });
      }
      if (details.open) paintTiming(seconds, nextShuffleAt, waitingForShuffle);
    }
  };
}
