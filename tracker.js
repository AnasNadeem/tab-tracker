// Decides which tab is being used and writes down for how long.
//
// Every browser event asks the same question, "which tab is in use right now?", and
// only credit() ever adds time. Events are handled one at a time, so the same second
// cannot be counted twice. See docs/how-tracking-works.md.
import {
	TICK_MS, openKey, closedKey, dayKey, isOpenKey, isHistoryKey, isExpired, siteOf, elapsed, storedKeys,
} from './store.js';

const IDLE_SECONDS = 120;
const MIN_VISIT_MS = 1000; // pages left sooner are redirects
const MIN_SWITCH_MS = 2000; // tabs left sooner were only passed over
const STRETCH_GAP_MS = 60 * 1000;
const MAX_PAGES = 100;

const urlOf = (tab) => tab.url || tab.pendingUrl || '';
const newDay = () => ({ sites: {}, hours: Array(24).fill(0), switches: 0, longest: null });
const newRecord = (id, start) => ({ id, start, end: null, ms: 0, pages: [] });

// The page to add time to. Moving to a new URL starts a new entry.
function openPage(record, url, title, now) {
	const { pages } = record;
	if (pages.at(-1)?.url !== url) {
		if (pages.length) pages.at(-1).end = now;
		if (pages.at(-1)?.ms < MIN_VISIT_MS) pages.pop();
	}
	if (pages.at(-1)?.url !== url) {
		pages.push({ url, title, start: now, end: null, ms: 0 });
		if (pages.length > MAX_PAGES) pages.shift();
	}
	const page = pages.at(-1);
	page.end = null;
	page.title = title || page.title;
	return page;
}

function closeRecord(record, end) {
	record.end = end;
	if (record.pages.length) record.pages.at(-1).end = end;
	return record;
}

function splitByHour(from, to) {
	const parts = [];
	while (from < to) {
		const nextHour = new Date(from).setMinutes(60, 0, 0);
		const end = Math.min(to, nextHour);
		parts.push({ from, ms: end - from, hour: new Date(from).getHours() });
		from = end;
	}
	return parts;
}

// Takes the record of a tab from before the restart that was on the same page.
// Browser pages such as the new tab page look alike, so those must also match by id.
function takeMatch(prev, tab) {
	const url = urlOf(tab);
	const samePage = prev.filter((record) => record.pages.at(-1)?.url === url);
	const match = samePage.find((record) => record.id === tab.id) ?? (siteOf(url) ? samePage[0] : null);
	if (!match) return null;
	prev.splice(prev.indexOf(match), 1);
	match.id = tab.id;
	return closeRecord(match, null);
}

// Versions up to 3.0 stored each tab under its bare id, with times in seconds.
const isLegacyKey = (key) => /^\d+$/.test(key);
const num = (value) => (Number.isFinite(value) ? value : 0);

function fromLegacy(old, now) {
	if (!num(old?.startTime)) return null;
	const pages = (Array.isArray(old.tabTracker) ? old.tabTracker : []).slice(-MAX_PAGES).map((page) => ({
		url: page.url ?? '',
		title: page.title ?? '',
		start: num(page.startTime),
		end: page.endTime ?? null,
		ms: Math.round(num(page.timeSpentInSec) * 1000),
	}));
	if (!pages.length) pages.push({ url: old.url ?? '', title: old.title ?? '', start: old.startTime, end: null, ms: 0 });
	const record = { id: old.id, start: old.startTime, end: null, ms: Math.round(num(old.timeSpentInSec) * 1000), pages };
	return closeRecord(record, old.endTime ?? now);
}

export function createTracker(chrome, clock = Date.now) {
	const { local, session } = chrome.storage;
	const readOne = async (key) => (await local.get(key))[key];

	// What is being counted now. Kept in session storage because Chrome stops this
	// worker whenever it is quiet; the variable only saves re-reading it.
	//   cur       { tabId, url, from, since } or null
	//   lastTab   last tab that was really used, for counting switches
	//   stretch   { site, ms, end, day } unbroken time on one site
	//   waiting   true while `prev` still holds tabs from before a restart
	let live = null;
	let queue = Promise.resolve();

	// Runs tasks one after another, each with the time its event happened.
	function run(task) {
		const now = clock();
		queue = queue.then(async () => {
			live ??= (await session.get('live')).live ?? (await start(now));
			await task(now);
		}).catch((error) => console.error('Tab Tracker:', error));
		return queue;
	}

	async function tabInUse() {
		const window = await chrome.windows.getLastFocused().catch(() => null); // no windows open
		if (!window?.focused) return null;
		const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
		if (!tab || tab.incognito) return null;
		const state = await chrome.idle.queryState(IDLE_SECONDS);
		const watching = state === 'idle' && tab.audible;
		return state === 'active' || watching ? tab : null;
	}

	// Notices whether the tab in use has changed and, if so, writes down the time so far.
	async function update(now, { save = false } = {}) {
		const tab = await tabInUse();
		const before = live.cur;
		const same = Boolean(before && tab) && before.tabId === tab.id && before.url === urlOf(tab);
		if (same ? !save : !before && !tab) return;

		if (before) await credit(before, same ? tab.title : '', now);
		live.cur = tab && {
			tabId: tab.id, url: urlOf(tab), from: now, since: same ? before.since : now,
		};
		await session.set({ live });
		if (tab && !before) await chrome.alarms.create('tick', { periodInMinutes: TICK_MS / 60_000 });
		if (!tab) await chrome.alarms.clear('tick');
	}

	// The only place time is added.
	async function credit(cur, title, now) {
		const ms = elapsed(cur, now);
		if (!ms) return;
		const key = openKey(cur.tabId);
		const parts = splitByHour(cur.from, cur.from + ms);
		const stored = await local.get([...new Set([key, ...parts.map((part) => dayKey(part.from))])]);

		const record = stored[key] ?? newRecord(cur.tabId, cur.since);
		record.ms += ms;
		openPage(record, cur.url, title, cur.since).ms += ms; // no title: keep the one it has

		const changes = { [key]: record, alive: now };
		const dayAt = (time) => (changes[dayKey(time)] ??= stored[dayKey(time)] ?? newDay());
		const site = siteOf(cur.url);
		if (site) for (const part of parts) addToDay(dayAt(part.from), site, part);
		if (now - cur.since >= MIN_SWITCH_MS && live.lastTab !== cur.tabId) {
			if (live.lastTab) dayAt(cur.from).switches++;
			live.lastTab = cur.tabId;
		}
		await local.set(changes);
	}

	function addToDay(day, site, { from, ms, hour }) {
		day.sites[site] = (day.sites[site] ?? 0) + ms;
		day.hours[hour] += ms;
		const last = live.stretch;
		const unbroken = last?.site === site && last.day === dayKey(from) && from - last.end <= STRETCH_GAP_MS;
		live.stretch = { site, ms: (unbroken ? last.ms : 0) + ms, end: from + ms, day: dayKey(from) };
		if (live.stretch.ms > (day.longest?.ms ?? 0)) day.longest = { site, ms: live.stretch.ms };
	}

	// Records which page a tab is on, whether or not it is being used.
	async function visit(tab, now) {
		if (tab.incognito) return;
		const key = openKey(tab.id);
		let record = await readOne(key);
		if (live.waiting && !record?.pages.length) {
			const prev = (await readOne('prev')) ?? [];
			const match = takeMatch(prev, tab);
			if (match) {
				await local.set({ [key]: match, prev });
				return;
			}
		}
		record ??= newRecord(tab.id, now);
		if (urlOf(tab)) openPage(record, urlOf(tab), tab.title, now);
		await local.set({ [key]: record });
	}

	async function archive(tabId, now) {
		const record = await readOne(openKey(tabId));
		if (!record) return;
		await local.set({ [closedKey(now, tabId)]: closeRecord(record, now) });
		await local.remove(openKey(tabId));
	}

	async function rename(newId, oldId) {
		const record = await readOne(openKey(oldId));
		if (live.cur?.tabId === oldId) live.cur.tabId = newId;
		if (live.lastTab === oldId) live.lastTab = newId;
		await session.set({ live });
		if (!record) return;
		await local.set({ [openKey(newId)]: { ...record, id: newId } });
		await local.remove(openKey(oldId));
	}

	// First event since Chrome started, or since the extension was installed or updated.
	// Tab ids may all have changed, so stored tabs are matched to open ones by page.
	async function start(now) {
		const stored = await local.get(null);
		const tabs = (await chrome.tabs.query({})).filter((tab) => !tab.incognito);
		const changes = {};
		const startedAt = {};
		const prev = stored.prev ?? [];

		for (const [key, value] of Object.entries(stored)) {
			if (isOpenKey(key)) prev.push(closeRecord(value, Math.max(value.start, stored.alive ?? 0)));
			if (!isLegacyKey(key)) continue;
			const record = fromLegacy(value, now);
			if (!record) continue;
			if (!value.endTime) startedAt[key] = record.start;
			if (value.endTime || record.ms) changes[closedKey(record.end, key)] = record;
		}
		for (const tab of tabs) {
			const record = takeMatch(prev, tab) ?? newRecord(tab.id, startedAt[tab.id] ?? now);
			if (urlOf(tab)) openPage(record, urlOf(tab), tab.title, now);
			changes[openKey(tab.id)] = record;
		}
		// Chrome may still be reopening tabs, so give the rest a minute to turn up.
		changes.prev = prev;
		if (prev.length) await chrome.alarms.create('settle', { delayInMinutes: 1 });
		await chrome.alarms.create('prune', { periodInMinutes: 24 * 60 });

		await local.set(changes);
		const gone = Object.keys(stored).filter((key) => isLegacyKey(key) || (isOpenKey(key) && !changes[key]));
		await local.remove(gone);
		await prune(now);

		const fresh = { cur: null, lastTab: null, stretch: null, waiting: prev.length > 0 };
		await session.set({ live: fresh });
		return fresh;
	}

	// Tabs that did not come back after a restart were closed with Chrome.
	async function settle() {
		const prev = (await readOne('prev')) ?? [];
		await local.set(Object.fromEntries(prev.map((record) => [closedKey(record.end, record.id), record])));
		await local.remove('prev');
		live.waiting = false;
		await session.set({ live });
	}

	async function prune(now) {
		await local.remove((await storedKeys(local)).filter((key) => isExpired(key, now)));
	}

	async function clearHistory() {
		await settle();
		await local.remove((await storedKeys(local)).filter(isHistoryKey));
		live.stretch = null;
		await session.set({ live });
	}

	function listen() {
		const { tabs, windows, idle, alarms, runtime } = chrome;
		const check = () => run((now) => update(now));

		runtime.onInstalled.addListener(check);
		runtime.onStartup.addListener(check);
		windows.onFocusChanged.addListener(check);
		tabs.onActivated.addListener(check);
		idle.onStateChanged.addListener(check);
		idle.setDetectionInterval(IDLE_SECONDS);

		tabs.onCreated.addListener((tab) => run((now) => visit(tab, now)));
		tabs.onUpdated.addListener((tabId, change, tab) => {
			if (change.url || change.status === 'complete') {
				run(async (now) => {
					await update(now);
					await visit(tab, now);
				});
			} else if ('audible' in change) {
				check();
			}
		});
		tabs.onRemoved.addListener((tabId) => run(async (now) => {
			await update(now);
			await archive(tabId, now);
		}));
		tabs.onReplaced.addListener((newId, oldId) => run(() => rename(newId, oldId)));

		alarms.onAlarm.addListener(({ name }) => {
			if (name === 'tick') run((now) => update(now, { save: true }));
			if (name === 'settle') run(settle);
			if (name === 'prune') run(prune);
		});

		runtime.onMessage.addListener((message, sender, reply) => {
			if (message?.type !== 'clear-history') return false;
			run(clearHistory).then(() => reply(true));
			return true; // reply later
		});
	}

	return { listen };
}
