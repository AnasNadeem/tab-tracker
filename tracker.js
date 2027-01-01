// Decides which tab is being used and writes down for how long.
//
// Every browser event asks the same question, "which tab is in use right now?", and
// only credit() ever adds time. Events are handled one at a time, so the same second
// cannot be counted twice. See docs/how-tracking-works.md.
import {
	openKey, closedKey, dayKey, isOpenKey, isHistoryKey, isExpired, siteOf, storedKeys,
} from './store.js';

const TICK_MS = 60 * 1000;
const IDLE_SECONDS = 120;
const MIN_VISIT_MS = 1000; // pages left sooner are redirects
const MIN_SWITCH_MS = 2000; // tabs left sooner were only passed over
const STRETCH_GAP_MS = 60 * 1000;
const MAX_PAGES = 100;
const MAX_DATA_URL = 1000; // these hold a whole file and can be megabytes long
const REOPEN_MS = 50 * 1000; // how long Chrome gets to reopen tabs, a little under the alarm
const RETITLE_MS = 10 * 1000; // after this, a background tab changing its title is just blinking
const MIGRATE_BATCH = 50;

const reportError = (error) => console.error('Tab Tracker:', error);

function urlOf(tab) {
	const url = tab.url || tab.pendingUrl || '';
	return url.startsWith('data:') ? url.slice(0, MAX_DATA_URL) : url;
}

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

// Time since `cur` was last saved. While a tab is in use that happens every minute, so a
// much longer gap means the computer was asleep: count one minute at most.
function elapsed(cur, now) {
	const ms = Math.max(0, now - cur.from);
	return ms > 2.5 * TICK_MS ? TICK_MS : ms;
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
	const distinct = /^(https?|file|chrome-extension):/.test(url);
	const match = samePage.find((record) => record.id === tab.id) ?? (distinct ? samePage[0] : null);
	if (!match) return null;
	prev.splice(prev.indexOf(match), 1);
	match.id = tab.id;
	return closeRecord(match, null);
}

// Versions up to 3.0 stored each tab under its bare id, with times in seconds.
const isLegacyKey = (key) => /^\d+$/.test(key);
const num = (value) => (Number.isFinite(value) ? value : 0);

function fromLegacy(old) {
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
	const last = old.tabTracker?.at?.(-1);
	const lastSeen = Math.max(old.startTime, num(last?.startTime), num(last?.userStartTime), num(last?.userEndTime));
	return closeRecord(record, old.endTime ?? lastSeen);
}

export function createTracker(chrome, clock = Date.now) {
	const { local, session } = chrome.storage;
	const readOne = async (key) => (await local.get(key))[key];

	// Moves entries: writes the new ones and blanks the old ones in a single step, so that
	// Chrome exiting halfway cannot leave the same time in two places.
	async function move(changes, oldKeys) {
		await local.set({ ...changes, ...Object.fromEntries(oldKeys.map((key) => [key, null])) });
		await local.remove(oldKeys);
	}

	// What is being counted now. Kept in session storage because Chrome stops this
	// worker whenever it is quiet; the variable only saves re-reading it.
	//   cur       null, or the tab in use: { tabId, url, title, from, since, arrived }
	//             from: last saved, since: came to this page, arrived: came to this tab
	//   lastTab   last tab really used for a website, for counting switches
	//   stretch   { site, ms, end, day } unbroken time on one site
	//   waiting   while `prev` holds tabs that may be reopened: when to stop waiting
	let live = null;
	let queue = Promise.resolve();
	const navigated = new Map(); // tab id -> when it last changed page; fine to lose

	// Runs tasks one after another, each with the time its event happened. Resolves to
	// whether the task succeeded.
	function run(task) {
		const now = clock();
		queue = queue.then(async () => {
			live ??= (await session.get('live')).live ?? null;
			if (!live) await start(now);
			await task(now);
			return true;
		}).catch((error) => {
			reportError(error);
			return false;
		});
		return queue;
	}

	// Promises need Chrome 116 here; the callback works in every version we support.
	const idleState = () => new Promise((resolve) => chrome.idle.queryState(IDLE_SECONDS, resolve));

	async function tabInUse() {
		const window = await chrome.windows.getLastFocused().catch(() => null); // no windows open
		if (!window?.focused) return null;
		const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
		if (!tab || tab.incognito) return null;
		const state = await idleState();
		const watching = state === 'idle' && tab.audible;
		return state === 'active' || watching ? tab : null;
	}

	// Notices whether the tab in use has changed and, if so, writes down the time so far.
	async function update(now, { save = false, closedId = null } = {}) {
		let tab = await tabInUse();
		if (tab?.id === closedId) tab = null; // Chrome can still list a tab it is closing
		const before = live.cur;
		const sameTab = Boolean(before && tab) && before.tabId === tab.id;
		const same = sameTab && before.url === urlOf(tab);
		if (same ? !save : !before && !tab) return;

		if (same) before.title = tab.title;
		// If saving fails this time is lost, but it must not end up on the next tab.
		if (before) await credit(before, now).catch(reportError);
		live.cur = tab && {
			tabId: tab.id,
			url: urlOf(tab),
			title: sameTab && !same ? '' : tab.title, // on a new page, still the old page's title
			from: now,
			since: same ? before.since : now,
			arrived: sameTab ? before.arrived : now,
		};
		await session.set({ live });
		if (tab && !before) await chrome.alarms.create('tick', { periodInMinutes: TICK_MS / 60_000 });
		if (!tab) await chrome.alarms.clear('tick');
	}

	// The only place time is added.
	async function credit(cur, now) {
		const ms = elapsed(cur, now);
		if (!ms) return;
		const key = openKey(cur.tabId);
		const parts = splitByHour(cur.from, cur.from + ms);
		const stored = await local.get([...new Set([key, ...parts.map((part) => dayKey(part.from))])]);

		const record = stored[key] ?? newRecord(cur.tabId, cur.since);
		record.ms += ms;
		openPage(record, cur.url, cur.title, cur.since).ms += ms;

		const changes = { [key]: record, alive: now };
		const dayAt = (time) => (changes[dayKey(time)] ??= stored[dayKey(time)] ?? newDay());
		const site = siteOf(cur.url);
		if (site) for (const part of parts) addToDay(dayAt(part.from), site, part);
		if (site && now - cur.arrived >= MIN_SWITCH_MS && live.lastTab !== cur.tabId) {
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

	// Sites that change page without loading one report the new title a moment later.
	async function retitle(tab, now) {
		if (live.cur?.tabId !== tab.id) {
			if (now - navigated.get(tab.id) < RETITLE_MS) await visit(tab, now);
			return;
		}
		if (live.cur.url !== urlOf(tab) || live.cur.title === tab.title) return;
		live.cur.title = tab.title;
		await session.set({ live });
	}

	async function archive(tabId, { isWindowClosing }, now) {
		const key = openKey(tabId);
		const record = await readOne(key);
		if (!record) return;
		closeRecord(record, now);
		if (!isWindowClosing) {
			await move({ [closedKey(now, tabId)]: record }, [key]);
			return;
		}
		// Chrome may be quitting, and may reopen these tabs next time.
		await move({ prev: [...((await readOne('prev')) ?? []), record] }, [key]);
		await waitForReopened(now);
		await session.set({ live });
	}

	async function waitForReopened(now) {
		live.waiting = now + REOPEN_MS;
		await chrome.alarms.create('settle', { delayInMinutes: 1 });
	}

	async function rename(newId, oldId) {
		const record = await readOne(openKey(oldId));
		if (live.cur?.tabId === oldId) live.cur.tabId = newId;
		if (live.lastTab === oldId) live.lastTab = newId;
		await session.set({ live });
		if (!record) return;
		await move({ [openKey(newId)]: { ...record, id: newId } }, [openKey(oldId)]);
	}

	// First event since Chrome started, or since the extension was installed or updated.
	// Tab ids may all have changed, so stored tabs are matched to open ones by page.
	async function start(now) {
		live = { cur: null, lastTab: null, stretch: null, waiting: null };
		await chrome.alarms.clear('tick'); // one may be left from before Chrome restarted
		await chrome.alarms.create('prune', { periodInMinutes: 24 * 60 });
		await prune(now);
		const stored = await local.get(null);
		const tabs = (await chrome.tabs.query({})).filter((tab) => !tab.incognito);
		const startedAt = await migrate(stored, tabs, now);
		const changes = {};
		const prev = stored.prev ?? [];

		for (const [key, value] of Object.entries(stored)) {
			if (isOpenKey(key) && value) prev.push(closeRecord(value, Math.max(value.start, stored.alive ?? 0)));
		}
		for (const tab of tabs) {
			const record = takeMatch(prev, tab) ?? newRecord(tab.id, startedAt[tab.id] ?? now);
			if (urlOf(tab)) openPage(record, urlOf(tab), tab.title, now);
			changes[openKey(tab.id)] = record;
		}
		// Chrome may still be reopening tabs, so give the rest a minute to turn up.
		changes.prev = prev;
		if (prev.length) await waitForReopened(now);

		await move(changes, Object.keys(stored).filter((key) => isOpenKey(key) && !changes[key]));

		await session.set({ live });
	}

	// Converts what 3.0 stored, returning when each open tab was first seen. Works in batches
	// because a full store has no room for two copies. What cannot be saved is left for the
	// next start, so a failure here never stops tracking.
	async function migrate(stored, tabs, now) {
		const openIds = new Set(tabs.map((tab) => String(tab.id)));
		const startedAt = {};
		const oldKeys = Object.keys(stored).filter(isLegacyKey);
		while (oldKeys.length) {
			const batch = oldKeys.splice(0, MIGRATE_BATCH);
			const changes = {};
			for (const key of batch) {
				const record = fromLegacy(stored[key]);
				if (!record) continue;
				if (openIds.has(key)) {
					startedAt[key] = record.start;
					closeRecord(record, now);
				}
				const newKey = closedKey(record.end, key);
				if ((stored[key].endTime || record.ms) && !isExpired(newKey, now)) changes[newKey] = record;
			}
			await move(changes, batch).catch(reportError);
		}
		return startedAt;
	}

	// Tabs that were not reopened belong in history.
	async function settle(now) {
		if (now < live.waiting) return; // an overdue alarm from before the restart
		const prev = (await readOne('prev')) ?? [];
		await move(Object.fromEntries(prev.map((record) => [closedKey(record.end, record.id), record])), ['prev']);
		live.waiting = null;
		await session.set({ live });
	}

	async function prune(now) {
		await local.remove((await storedKeys(local)).filter((key) => isExpired(key, now)));
	}

	async function clearHistory(now) {
		await update(now, { save: true }); // or time from before the clear would be saved after it
		await local.remove((await storedKeys(local)).filter(isHistoryKey));
		live.stretch = null;
		live.waiting = null;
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
			if (change.url) navigated.set(tabId, clock());
			if (change.url || change.status === 'complete') {
				run(async (now) => {
					await update(now);
					await visit(tab, now);
				});
			} else if ('audible' in change) {
				check();
			} else if (change.title) {
				run((now) => retitle(tab, now));
			}
		});
		tabs.onRemoved.addListener((tabId, info) => run(async (now) => {
			navigated.delete(tabId);
			await update(now, { closedId: tabId });
			await archive(tabId, info, now);
		}));
		tabs.onReplaced.addListener((newId, oldId) => run(() => rename(newId, oldId)));

		alarms.onAlarm.addListener(({ name }) => {
			if (name === 'tick') run((now) => update(now, { save: true }));
			if (name === 'settle') run(settle);
			if (name === 'prune') run(prune);
		});

		runtime.onMessage.addListener((message, sender, reply) => {
			const task = { save: (now) => update(now, { save: true }), 'clear-history': clearHistory }[message?.type];
			if (!task) return false;
			run(task).then(reply);
			return true; // reply later
		});
	}

	return { listen };
}
