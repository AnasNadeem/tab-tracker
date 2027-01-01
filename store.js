// What is stored and how to read it. Shared by the background worker and the popup.
//
// chrome.storage.local
//   tab:<tabId>              an open tab:   { id, start, end: null, ms, pages }
//   closed:<endedAt>:<tabId> a closed tab:  same shape, with `end` set
//   day:<YYYY-MM-DD>         daily totals:  { sites: { host: ms }, hours: [24 x ms], switches, longest }
//   prev                     tabs from before Chrome restarted, waiting to be matched up
//   alive                    last time anything was recorded
// chrome.storage.session
//   live                     what is being counted right now, see tracker.js
//
// A page is { url, title, start, end, ms }. Times are epoch milliseconds, `ms` is time in use.

export const TICK_MS = 60 * 1000;

const CLOSED = 'closed:';
const DAY = 'day:';
const KEEP_CLOSED_DAYS = 7;
const KEEP_TOTALS_DAYS = 90;

export const openKey = (tabId) => `tab:${tabId}`;
export const closedKey = (endedAt, tabId) => `${CLOSED}${endedAt}:${tabId}`;

export function dayKey(time) {
	const date = new Date(time);
	const pad = (n) => String(n).padStart(2, '0');
	return `${DAY}${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const isOpenKey = (key) => key.startsWith('tab:');
export const isClosedKey = (key) => key.startsWith(CLOSED);
export const isHistoryKey = (key) => key.startsWith(CLOSED) || key.startsWith(DAY);

export function isExpired(key, now) {
	const daysAgo = (days) => new Date(now).setDate(new Date(now).getDate() - days);
	if (key.startsWith(CLOSED)) return Number(key.split(':')[1]) < daysAgo(KEEP_CLOSED_DAYS);
	return key.startsWith(DAY) && key < dayKey(daysAgo(KEEP_TOTALS_DAYS));
}

// Lists keys without loading their values where Chrome supports it (130+).
export const storedKeys = async (area) => (area.getKeys ? area.getKeys() : Object.keys(await area.get(null)));

// The site a URL belongs to, or null for browser pages such as chrome://newtab.
export function siteOf(url) {
	try {
		const { protocol, hostname } = new URL(url);
		return protocol === 'http:' || protocol === 'https:' ? hostname.replace(/^www\./, '') : null;
	} catch {
		return null;
	}
}

// Time since `live.cur` was last written down. While a tab is in use that happens every
// minute, so a much longer gap means the computer was asleep: count one minute at most.
export function elapsed(cur, now) {
	const ms = Math.max(0, now - cur.from);
	return ms > 2.5 * TICK_MS ? TICK_MS : ms;
}

// Time in use including the part not written down yet.
export function spentMs(record, live, now) {
	const cur = live?.cur;
	return (record?.ms ?? 0) + (cur && cur.tabId === record?.id ? elapsed(cur, now) : 0);
}
