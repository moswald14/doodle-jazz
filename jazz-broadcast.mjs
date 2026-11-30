// SPDX-License-Identifier: GPL-3.0-only
import { jazzNewsFeed, jazzSponsor } from './jazz-site-config.mjs?v=3';

const minute = 60;
const maxNewsAge = 72 * 60 * 60 * 1000;
const houseSpot = 'Enjoying the music? You can tip the creator of Doodle Jazz using the Tip link at the top of the page. Thanks for listening.';
const sponsorSpot = jazzSponsor?.name?.trim() && jazzSponsor?.message?.trim()
  ? `This is a paid sponsorship from ${jazzSponsor.name.trim()}. ${jazzSponsor.message.trim().slice(0, 280)}` : '';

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
  const sponsorLink = $('announce-sponsor-link');
  const sponsorURL = sponsorSpot && httpsLink(jazzSponsor.url);
  if (sponsorURL) {
    sponsorLink.href = sponsorURL;
    sponsorLink.textContent = 'Visit ' + jazzSponsor.name;
    sponsorLink.hidden = false;
  }
  let bulletin = null, heard = '', nextSpot, nextNewsCheck, refreshing = null;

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

  function refresh() {
    if (refreshing) return refreshing;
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

  function readNews(preview = false) {
    const news = recentNews();
    if (!news) return;
    const started = announcer.say('Here’s the Doodle Jazz news brief. ' + news.script, { preview, caption: 'News brief' });
    if (started || !preview) heard = news.publishedAt;
  }

  function readSpot(preview = false) {
    return announcer.say(sponsorSpot || houseSpot, { preview, caption: sponsorSpot ? 'Paid sponsorship' : 'Support Doodle Jazz' });
  }

  headlines.addEventListener('click', () => readNews(true));
  $('announce-preview-spot').addEventListener('click', () => readSpot(true));
  details.addEventListener('toggle', () => { if (details.open) void refresh(); });
  $('announce-news').addEventListener('change', () => { if (settings.news) void refresh(); });

  return {
    reset() { nextSpot = 15 * minute; nextNewsCheck = 0; },
    speaking(speaking) {
      headlines.disabled = speaking || !recentNews();
      $('announce-preview-spot').disabled = speaking;
    },
    tick(seconds) {
      if (!enabled()) return;
      if (settings.news && seconds >= nextNewsCheck) {
        nextNewsCheck = seconds + 15 * minute;
        void refresh();
      }
      if (announcer.speaking()) return;
      if (settings.spots && seconds >= nextSpot) {
        nextSpot = seconds + 30 * minute;
        readSpot();
      } else if (settings.news && recentNews() && bulletin.publishedAt !== heard) readNews();
    }
  };
}
