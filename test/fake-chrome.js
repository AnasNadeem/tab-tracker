// A small in-memory Chrome: tabs, windows, focus, idle state, alarms, storage and a
// clock the test controls. It runs the real tracker, so tests describe what a person
// does ("open a tab, wait ten minutes") and then read what was stored.
import { createTracker } from '../tracker.js';
import { openKey, dayKey, spentMs } from '../store.js';

const NO_WINDOW = -1;
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

class Event {
	listeners = [];
	addListener(fn) { this.listeners.push(fn); }
	fire(...args) { return this.listeners.map((fn) => fn(...args)); }
}

class StorageArea {
	constructor(data = {}) {
		this.data = data;
		this.resetIo();
	}
	resetIo() { this.io = { fullReads: 0, keysRead: 0, writes: 0 }; }
	async get(keys) {
		if (keys === undefined || keys === null) {
			this.io.fullReads++;
			return clone(this.data);
		}
		const list = [].concat(keys);
		this.io.keysRead += list.length;
		return Object.fromEntries(list.filter((k) => k in this.data).map((k) => [k, clone(this.data[k])]));
	}
	async getKeys() { return Object.keys(this.data); }
	async set(items) {
		this.io.writes++;
		for (const [key, value] of Object.entries(items)) if (value !== undefined) this.data[key] = clone(value);
	}
	async remove(keys) { for (const key of [].concat(keys)) delete this.data[key]; }
}

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
// Monday 09:00 local time, so day and hour assertions hold in any timezone.
export const MONDAY_9AM = new Date(2027, 0, 4, 9, 0, 0).getTime();

export class Browser {
	constructor({ now = MONDAY_9AM, local = {}, tabs = [] } = {}) {
		this.now = now;
		this.local = new StorageArea(local);
		this.tabs = new Map();
		this.nextWindow = 1;
		for (const tab of tabs) this.#addTab(tab);
		this.focused = this.tabs.size ? [...this.tabs.values()][0].windowId : 1;
		this.lastFocused = this.focused;
		this.idleState = 'active';
		this.#boot();
	}

	// --- process lifecycle

	#boot() {
		this.session = new StorageArea();
		this.alarms = new Map();
		this.startWorker();
	}

	// Chrome stops the worker after 30 seconds and starts a fresh one for the next event.
	startWorker() {
		const events = (...names) => Object.fromEntries(names.map((name) => [name, new Event()]));
		const browser = this;
		this.chrome = {
			storage: { local: this.local, session: this.session },
			runtime: events('onInstalled', 'onStartup', 'onMessage'),
			tabs: {
				...events('onCreated', 'onActivated', 'onUpdated', 'onRemoved', 'onReplaced'),
				query: async (filter) => [...browser.tabs.values()].filter((tab) =>
					(filter.active === undefined || tab.active === filter.active) &&
					(filter.windowId === undefined || tab.windowId === filter.windowId)).map(clone),
			},
			windows: {
				...events('onFocusChanged'),
				getLastFocused: async () => {
					if (!browser.tabs.size) throw new Error('No last-focused window');
					return { id: browser.lastFocused, focused: browser.focused === browser.lastFocused };
				},
			},
			idle: {
				...events('onStateChanged'),
				setDetectionInterval() {},
				queryState: async () => browser.idleState,
			},
			alarms: {
				...events('onAlarm'),
				create: async (name, { periodInMinutes, delayInMinutes = periodInMinutes }) => {
					browser.alarms.set(name, { at: browser.now + delayInMinutes * MINUTE, period: periodInMinutes && periodInMinutes * MINUTE });
				},
				clear: async (name) => browser.alarms.delete(name),
			},
		};
		createTracker(this.chrome, () => this.now).listen();
	}

	async install() {
		this.chrome.runtime.onInstalled.fire({ reason: 'install' });
		await this.settle();
	}

	// The extension is updated or reloaded: tabs keep their ids, session storage is cleared.
	async reloadExtension() {
		this.#boot();
		this.chrome.runtime.onInstalled.fire({ reason: 'update' });
		await this.settle();
	}

	// Chrome exits without giving the worker a chance to finish.
	async relaunch({ after = 0, tabs = [], lateTabs = [] } = {}) {
		this.now += after;
		this.tabs.clear();
		for (const tab of tabs) this.#addTab(tab);
		this.focused = this.lastFocused = 1;
		this.#boot();
		this.chrome.runtime.onStartup.fire();
		await this.settle();
		for (const tab of lateTabs) await this.open(tab);
	}

	async settle() { for (let i = 0; i < 60; i++) await new Promise((resolve) => setImmediate(resolve)); }

	// --- time

	async wait(ms) {
		const end = this.now + ms;
		for (;;) {
			const due = [...this.alarms].filter(([, a]) => a.at <= end).sort(([, a], [, b]) => a.at - b.at)[0];
			if (!due) break;
			this.now = Math.max(this.now, due[1].at);
			await this.#ring(due);
		}
		this.now = end;
	}

	// The machine is suspended: nothing runs, then overdue alarms ring once on wake.
	async sleep(ms) {
		this.now += ms;
		for (const due of [...this.alarms].filter(([, a]) => a.at <= this.now)) await this.#ring(due);
	}

	async #ring([name, alarm]) {
		if (alarm.period) alarm.at = this.now + alarm.period;
		else this.alarms.delete(name);
		this.chrome.alarms.onAlarm.fire({ name });
		await this.settle();
	}

	// --- what a person does

	#addTab({ id, url, title = `Title of ${url}`, windowId = 1, active = true, ...rest }) {
		if (active) for (const tab of this.tabs.values()) if (tab.windowId === windowId) tab.active = false;
		const tab = { id, url, title, windowId, active, incognito: false, audible: false, ...rest };
		this.tabs.set(id, tab);
		return tab;
	}

	async open(options) {
		const tab = this.#addTab(options);
		this.chrome.tabs.onCreated.fire(clone({ ...tab, url: '', pendingUrl: tab.url, title: '' }));
		if (tab.windowId !== this.focused) await this.focus(tab.windowId);
		if (tab.active) this.chrome.tabs.onActivated.fire({ tabId: tab.id, windowId: tab.windowId });
		this.chrome.tabs.onUpdated.fire(tab.id, { status: 'loading', url: tab.url }, clone({ ...tab, title: '' }));
		this.chrome.tabs.onUpdated.fire(tab.id, { status: 'complete' }, clone(tab));
		await this.settle();
	}

	async activate(id) {
		const { windowId } = this.tabs.get(id);
		for (const tab of this.tabs.values()) if (tab.windowId === windowId) tab.active = tab.id === id;
		this.chrome.tabs.onActivated.fire({ tabId: id, windowId });
		await this.settle();
	}

	// Like Chrome, reports the address as the title until the page has loaded.
	async navigate(id, url) {
		const tab = Object.assign(this.tabs.get(id), { url, title: url });
		this.chrome.tabs.onUpdated.fire(id, { status: 'loading', url }, clone(tab));
		await this.settle();
		tab.title = `Title of ${url}`;
		this.chrome.tabs.onUpdated.fire(id, { status: 'complete' }, clone(tab));
		await this.settle();
	}

	async close(id) {
		const { windowId, active } = this.tabs.get(id);
		this.tabs.delete(id);
		const next = [...this.tabs.values()].filter((tab) => tab.windowId === windowId).at(-1);
		this.chrome.tabs.onRemoved.fire(id, { windowId, isWindowClosing: !next });
		if (active && next) await this.activate(next.id);
		await this.settle();
	}

	async focus(windowId) {
		this.focused = windowId;
		if (windowId !== NO_WINDOW) this.lastFocused = windowId;
		this.chrome.windows.onFocusChanged.fire(windowId);
		await this.settle();
	}

	async leaveChrome() { await this.focus(NO_WINDOW); }

	async setIdle(state) {
		this.idleState = state;
		this.chrome.idle.onStateChanged.fire(state);
		await this.settle();
	}

	async setAudible(id, audible) {
		const tab = Object.assign(this.tabs.get(id), { audible });
		this.chrome.tabs.onUpdated.fire(id, { audible }, clone(tab));
		await this.settle();
	}

	async replace(oldId, newId) {
		const tab = { ...this.tabs.get(oldId), id: newId };
		this.tabs.delete(oldId);
		this.tabs.set(newId, tab);
		this.chrome.tabs.onReplaced.fire(newId, oldId);
		await this.settle();
	}

	async send(message) {
		const reply = new Promise((resolve) => this.chrome.runtime.onMessage.fire(message, {}, resolve));
		await this.settle();
		return reply;
	}

	// --- what was recorded

	record(id) { return this.local.data[openKey(id)]; }
	seconds(id) { return Math.round(spentMs(this.record(id), this.session.data.live, this.now) / 1000); }
	history() {
		return Object.entries(this.local.data).filter(([key]) => key.startsWith('closed:')).map(([, record]) => record);
	}
	day(at = this.now) { return this.local.data[dayKey(at)]; }
}
