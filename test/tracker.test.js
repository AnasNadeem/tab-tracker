import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Browser, MINUTE, HOUR, DAY, MONDAY_9AM } from './fake-chrome.js';
import { dayKey, readHistory } from '../store.js';

const A = { id: 1, url: 'https://a.com/' };
const B = { id: 2, url: 'https://b.com/' };
const seconds = (ms) => Math.round(ms / 1000);

describe('time on a tab', () => {
	test('a tab closed after switching away is counted once', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(10 * MINUTE);
		await browser.open(B);
		await browser.wait(MINUTE);
		await browser.close(A.id);
		assert.equal(seconds(browser.history()[0].ms), 600);
	});

	test('closing the tab in use counts its last stretch', async () => {
		const browser = new Browser();
		await browser.open(B);
		await browser.open(A);
		await browser.wait(90 * 1000);
		await browser.close(A.id);
		assert.equal(seconds(browser.history()[0].ms), 90);
		assert.equal(browser.record(A.id), undefined);
	});

	test('closing the tab in use counts its last stretch even if Chrome still lists it', async () => {
		const browser = new Browser();
		await browser.open(B);
		await browser.open(A);
		await browser.wait(50 * 1000);
		await browser.close(A.id, { lingers: true });
		await browser.wait(MINUTE);
		await browser.open({ id: 3, url: 'https://c.com/' });
		assert.deepEqual(browser.history().map((r) => seconds(r.ms)), [50]);
		assert.equal(browser.record(A.id), undefined);
		assert.equal(await browser.seconds(B.id), 60);
	});

	test('a background tab that changes page gains no time', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.open(B);
		await browser.wait(HOUR);
		await browser.navigate(A.id, 'https://a.com/refreshed');
		assert.equal(await browser.seconds(A.id), 60);
	});

	test('time follows the focused window', async () => {
		const browser = new Browser();
		await browser.open({ ...A, windowId: 1 });
		await browser.wait(MINUTE);
		await browser.open({ ...B, windowId: 2 });
		await browser.wait(MINUTE);
		await browser.focus(1);
		await browser.wait(30 * MINUTE);
		assert.equal(await browser.seconds(A.id), 31 * 60);
		assert.equal(await browser.seconds(B.id), 60);
	});

	test('time stops while another app is in front', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.leaveChrome();
		await browser.wait(HOUR);
		await browser.focus(1);
		await browser.wait(MINUTE);
		assert.equal(await browser.seconds(A.id), 120);
	});

	test('a tab opened in the background gains no time until it is used', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.open({ ...B, active: false });
		await browser.wait(5 * MINUTE);
		assert.equal(await browser.seconds(B.id), 0);
		await browser.activate(B.id);
		await browser.wait(MINUTE);
		assert.equal(await browser.seconds(B.id), 60);
		assert.equal(await browser.seconds(A.id), 300);
	});

	test('tabs open before install are tracked', async () => {
		const browser = new Browser({ tabs: [A] });
		await browser.install();
		await browser.wait(10 * MINUTE);
		assert.equal(await browser.seconds(A.id), 600);
	});

	test('nothing is lost when Chrome restarts the worker mid-visit', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(5 * MINUTE + 20 * 1000);
		browser.startWorker();
		await browser.wait(5 * MINUTE);
		await browser.open(B);
		assert.equal(await browser.seconds(A.id), 620);
	});

	test('a tab keeps its time when Chrome gives it a new id', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.replace(A.id, 99);
		await browser.wait(MINUTE);
		assert.equal(await browser.seconds(99), 120);
		assert.equal(browser.record(A.id), undefined);
	});

	test('incognito tabs are never stored', async () => {
		const browser = new Browser();
		await browser.open({ id: 7, url: 'https://secret.example/', incognito: true });
		await browser.wait(5 * MINUTE);
		await browser.navigate(7, 'https://secret.example/more');
		await browser.close(7);
		assert.ok(!JSON.stringify([browser.local.data, browser.session.data]).includes('secret'));
	});
});

describe('being away', () => {
	test('locking the screen stops the clock', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(5 * MINUTE);
		await browser.setIdle('locked');
		await browser.wait(9 * HOUR);
		await browser.setIdle('active');
		await browser.open(B);
		assert.equal(await browser.seconds(A.id), 300);
	});

	test('sleeping without a lock event adds at most a minute', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(5 * MINUTE);
		await browser.sleep(9 * HOUR);
		const time = await browser.seconds(A.id);
		assert.ok(time >= 300 && time <= 360, `${time}s`);
	});

	test('no input stops the clock and returning resumes it', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(2 * MINUTE);
		await browser.setIdle('idle');
		await browser.wait(HOUR);
		await browser.setIdle('active');
		await browser.wait(MINUTE);
		assert.equal(await browser.seconds(A.id), 180);
	});

	test('a playing video counts without input, until it stops', async () => {
		const browser = new Browser();
		await browser.open({ ...A, audible: true });
		await browser.wait(2 * MINUTE);
		await browser.setIdle('idle');
		await browser.wait(40 * MINUTE);
		await browser.setAudible(A.id, false);
		await browser.wait(HOUR);
		assert.equal(await browser.seconds(A.id), 42 * 60);
	});

	test('a playing video does not count behind a locked screen', async () => {
		const browser = new Browser();
		await browser.open({ ...A, audible: true });
		await browser.wait(MINUTE);
		await browser.setIdle('locked');
		await browser.wait(HOUR);
		assert.equal(await browser.seconds(A.id), 60);
	});
});

describe('pages within a tab', () => {
	test('each page gets its own time', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.navigate(A.id, 'https://a.com/two');
		await browser.wait(2 * MINUTE);
		await browser.open(B);
		const pages = browser.record(A.id).pages;
		assert.deepEqual(pages.map((p) => [p.url, p.title, seconds(p.ms)]), [
			['https://a.com/', 'Title of https://a.com/', 60],
			['https://a.com/two', 'Title of https://a.com/two', 120],
		]);
		assert.equal(pages[0].end, MONDAY_9AM + MINUTE);
		assert.equal(pages[1].end, null);
	});

	test('a page left within a minute keeps its loaded title', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.navigate(A.id, 'https://a.com/two');
		await browser.wait(20 * 1000);
		await browser.open(B);
		assert.equal(browser.record(A.id).pages.at(-1).title, 'Title of https://a.com/two');
	});

	test('pages on sites that never reload get their own titles', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.navigateInPage(A.id, 'https://a.com/video');
		await browser.wait(40 * 1000);
		await browser.close(A.id);
		assert.equal(browser.history()[0].pages.at(-1).title, 'Title of https://a.com/video');
	});

	test('a background page on a site that never reloads gets its own title', async () => {
		const browser = new Browser();
		await browser.open({ ...B, active: false });
		await browser.open(A);
		await browser.navigateInPage(B.id, 'https://b.com/two');
		assert.equal(browser.record(B.id).pages.at(-1).title, 'Title of https://b.com/two');
	});

	test('a background tab that keeps blinking its title is ignored', async () => {
		const browser = new Browser();
		await browser.open({ ...B, active: false });
		await browser.open(A);
		await browser.wait(MINUTE);
		browser.local.resetIo();
		for (let i = 0; i < 10; i++) await browser.setTitle(B.id, `(${i}) New message`);
		assert.deepEqual(browser.local.io, { fullReads: 0, keysRead: 0, writes: 0 });
	});

	test('long web addresses are kept whole so they still open', async () => {
		const browser = new Browser();
		const url = `https://a.com/share#${'x'.repeat(6000)}`;
		await browser.open({ id: 1, url });
		assert.equal(browser.record(1).pages[0].url, url);
	});

	test('a huge data address does not fill storage', async () => {
		const browser = new Browser();
		await browser.open({ id: 1, url: `data:text/html,${'x'.repeat(100_000)}`, title: 'Data' });
		await browser.wait(MINUTE);
		assert.equal(await browser.seconds(1), 60);
		assert.ok(JSON.stringify([browser.local.data, browser.session.data]).length < 20_000);
	});

	test('redirects passed through in under a second are not listed', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.navigate(A.id, 'https://login.example/redirect');
		await browser.wait(200);
		await browser.navigate(A.id, 'https://a.com/home');
		assert.deepEqual(browser.record(A.id).pages.map((p) => p.url), ['https://a.com/', 'https://a.com/home']);
	});

	test('a tab that changes page endlessly keeps a bounded list and its full time', async () => {
		const browser = new Browser();
		await browser.open(A);
		for (let i = 0; i < 150; i++) {
			await browser.navigate(A.id, `https://a.com/${i}`);
			await browser.wait(2000);
		}
		assert.equal(browser.record(A.id).pages.length, 100);
		assert.equal(await browser.seconds(A.id), 300);
	});
});

describe('restarting Chrome', () => {
	test('a tab that is not reopened moves to history with its time', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(10 * MINUTE);
		await browser.relaunch({ after: 8 * HOUR, tabs: [{ id: 50, url: 'chrome://newtab/' }] });
		await browser.wait(5 * MINUTE);
		const [closed] = browser.history();
		assert.equal(seconds(closed.ms), 600);
		assert.equal(closed.end, MONDAY_9AM + 10 * MINUTE);
		assert.equal(browser.record(A.id), undefined);
	});

	for (const [when, options] of [
		['already there at launch', { tabs: [{ id: 51, url: A.url }] }],
		['restored a moment later', { lateTabs: [{ id: 51, url: A.url }] }],
	]) {
		test(`a reopened tab carries on from its old time (${when})`, async () => {
			const browser = new Browser();
			await browser.open(A);
			await browser.wait(10 * MINUTE);
			await browser.relaunch({ after: 8 * HOUR, ...options });
			await browser.wait(5 * MINUTE);
			assert.equal(await browser.seconds(51), 900);
			assert.equal(browser.record(51).start, MONDAY_9AM);
			assert.deepEqual(browser.history(), []);
		});
	}

	test('a local file carries on from its old time', async () => {
		const browser = new Browser();
		await browser.open({ id: 1, url: 'file:///books/book.pdf' });
		await browser.wait(10 * MINUTE);
		await browser.relaunch({ tabs: [{ id: 51, url: 'file:///books/book.pdf' }] });
		await browser.wait(2 * MINUTE);
		assert.equal(await browser.seconds(51), 720);
		assert.deepEqual(browser.history(), []);
	});

	test('quitting by closing the last window keeps the time of reopened tabs', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(10 * MINUTE);
		await browser.open(B);
		await browser.wait(MINUTE);
		await browser.closeWindow(1);
		await browser.relaunch({ after: HOUR, tabs: [{ id: 51, url: A.url }] });
		await browser.wait(2 * MINUTE);
		assert.equal(await browser.seconds(51), 720);
		assert.deepEqual(browser.history().map((r) => [r.pages[0].url, seconds(r.ms)]), [[B.url, 60]]);
	});

	test('tabs of a last window closed without quitting reach history within a minute', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.closeWindow(1);
		await browser.wait(MINUTE);
		assert.deepEqual(browser.history().map((r) => [seconds(r.ms), r.end]), [[60, MONDAY_9AM + MINUTE]]);
	});

	test('closing one of several windows shows its tabs in history at once', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.open({ ...B, windowId: 2 });
		await browser.closeWindow(2);
		assert.deepEqual((await readHistory(browser.local)).map(([, r]) => r.pages[0].url), [B.url]);
	});

	test('quitting with several windows open keeps the time of every reopened tab', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(10 * MINUTE);
		await browser.open({ ...B, windowId: 2 });
		await browser.wait(MINUTE);
		await browser.closeWindow(1);
		await browser.closeWindow(2);
		await browser.relaunch({ after: HOUR, tabs: [{ id: 51, url: A.url }, { id: 52, url: B.url, windowId: 2 }] });
		await browser.wait(2 * MINUTE);
		assert.deepEqual([await browser.seconds(51), await browser.seconds(52)], [720, 60]);
		assert.deepEqual(browser.history(), []);
	});

	test('a timer left from before the restart does not give up on reopened tabs', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(10 * MINUTE);
		await browser.closeWindow(1);
		await browser.relaunch({ after: HOUR, keepAlarms: true, lateTabs: [{ id: 51, url: A.url }] });
		await browser.wait(2 * MINUTE);
		assert.equal(await browser.seconds(51), 720);
		assert.deepEqual(browser.history(), []);
	});

	test('the minute timer does not survive a restart into the background', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.relaunch({ after: HOUR, keepAlarms: true, tabs: [{ id: 51, url: A.url }], focused: -1 });
		assert.ok(!browser.alarms.has('tick'));
	});

	test('a tab closed as Chrome exits is not counted twice', async () => {
		const browser = new Browser();
		await browser.open(B);
		await browser.open(A);
		await browser.wait(10 * MINUTE);
		const { remove } = browser.local;
		browser.local.remove = async () => {}; // Chrome exits before this happens
		await browser.close(A.id);
		browser.local.remove = remove;
		await browser.relaunch({ tabs: [{ id: 51, url: A.url }] });
		await browser.wait(2 * MINUTE);
		assert.equal(await browser.seconds(51), 120);
		assert.deepEqual(browser.history().filter((r) => r.pages[0].url === A.url).map((r) => seconds(r.ms)), [600]);
	});

	test('updating the extension keeps every open tab, browser pages included', async () => {
		const browser = new Browser();
		await browser.open({ id: 1, url: 'chrome://newtab/' });
		await browser.wait(MINUTE);
		await browser.open(B);
		await browser.wait(MINUTE);
		await browser.reloadExtension();
		await browser.wait(5 * MINUTE);
		assert.equal(await browser.seconds(1), 60);
		assert.equal(await browser.seconds(B.id), 360);
		assert.deepEqual(browser.history(), []);
	});

	test('two tabs on the same page are not merged', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.relaunch({ tabs: [{ id: 51, url: A.url }, { id: 52, url: A.url, active: false }] });
		await browser.wait(2 * MINUTE);
		assert.equal(await browser.seconds(51) + await browser.seconds(52), 180);
	});
});

describe('daily totals', () => {
	test('time is added per site and per hour', async () => {
		const browser = new Browser({ now: MONDAY_9AM + 50 * MINUTE });
		await browser.open({ id: 1, url: 'https://www.a.com/x' });
		await browser.wait(20 * MINUTE);
		await browser.open(B);
		const day = browser.day();
		assert.equal(seconds(day.sites['a.com']), 1200);
		assert.equal(seconds(day.hours[9]), 600);
		assert.equal(seconds(day.hours[10]), 600);
	});

	test('a visit across midnight is split between the two days', async () => {
		const browser = new Browser({ now: MONDAY_9AM + 14 * HOUR + 55 * MINUTE + 30 * 1000 });
		await browser.open(A);
		await browser.wait(10 * MINUTE);
		await browser.open(B);
		assert.equal(seconds(browser.day(MONDAY_9AM).sites['a.com']), 270);
		assert.equal(seconds(browser.day().sites['a.com']), 330);
	});

	test('browser pages such as the new tab page are not sites', async () => {
		const browser = new Browser();
		await browser.open({ id: 1, url: 'chrome://newtab/' });
		await browser.wait(MINUTE);
		await browser.open(B);
		assert.deepEqual(browser.day()?.sites ?? {}, {});
	});

	test('only switches from one website tab to another are counted, like the time', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.open({ id: 9, url: 'chrome://newtab/' });
		await browser.wait(MINUTE);
		await browser.activate(A.id);
		await browser.wait(MINUTE);
		await browser.send({ type: 'save' });
		assert.equal(browser.day().switches, 0);
	});

	test('a new tab counts as a switch once it reaches a website', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.open({ id: 9, url: 'chrome://newtab/' });
		await browser.wait(5000);
		await browser.navigate(9, B.url);
		await browser.wait(MINUTE);
		await browser.send({ type: 'save' });
		assert.equal(browser.day().switches, 1);
	});

	test('tab switches are counted, ignoring tabs passed over', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.open(B);
		await browser.wait(MINUTE);
		await browser.open({ id: 3, url: 'https://c.com/' });
		await browser.wait(500);
		await browser.activate(A.id);
		await browser.wait(MINUTE);
		await browser.leaveChrome();
		assert.equal(browser.day().switches, 2);
	});

	test('a switch counts even if the tab keeps changing its address', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.open(B);
		for (let i = 0; i < 10; i++) {
			await browser.wait(1500);
			await browser.navigate(B.id, `https://b.com/#${i}`);
		}
		await browser.activate(A.id);
		await browser.wait(MINUTE);
		await browser.leaveChrome();
		assert.equal(browser.day().switches, 2);
	});

	test('the longest stretch on one site is kept', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(20 * MINUTE);
		await browser.navigate(A.id, 'https://a.com/next');
		await browser.wait(5 * MINUTE);
		await browser.open(B);
		await browser.wait(10 * MINUTE);
		await browser.leaveChrome();
		const { site, ms } = browser.day().longest;
		assert.deepEqual([site, seconds(ms)], ['a.com', 1500]);
	});
});

describe('when storage is full', () => {
	test('time never goes to the wrong tab, and counting resumes once there is room', async () => {
		const browser = new Browser();
		await browser.open(B);
		await browser.open(A);
		await browser.wait(90 * 1000);
		browser.local.quota = 10;
		await browser.close(A.id);
		await browser.wait(20 * 1000);
		browser.local.quota = Infinity;
		await browser.wait(40 * 1000);
		assert.equal(await browser.seconds(B.id), 60);
		assert.equal(browser.record(A.id)?.ms ?? 60_000, 60_000);
	});
});

describe('staying light', () => {
	test('switching tabs never reads the whole history', async () => {
		const history = Object.fromEntries(Array.from({ length: 700 }, (_, i) =>
			[`closed:${MONDAY_9AM - i * MINUTE}:${1000 + i}`, { id: 1000 + i, start: 0, end: MONDAY_9AM, ms: 1, pages: [] }]));
		const browser = new Browser({ local: history });
		await browser.open(A);
		await browser.open(B);
		browser.local.resetIo();
		for (let i = 0; i < 100; i++) {
			await browser.activate(i % 2 ? A.id : B.id);
			await browser.wait(5000);
		}
		assert.equal(browser.local.io.fullReads, 0);
		assert.ok(browser.local.io.keysRead <= 300, `${browser.local.io.keysRead} keys read`);
		assert.ok(browser.local.io.writes <= 110, `${browser.local.io.writes} writes`);
	});

	test('the minute timer only runs while time is being counted', async () => {
		const browser = new Browser();
		await browser.open(A);
		assert.ok(browser.alarms.has('tick'));
		await browser.leaveChrome();
		assert.ok(!browser.alarms.has('tick'));
	});

	test('sound starting and stopping in a background tab writes nothing', async () => {
		const browser = new Browser();
		await browser.open({ ...B, active: false });
		await browser.open(A);
		browser.local.resetIo();
		await browser.setAudible(B.id, true);
		await browser.setAudible(B.id, false);
		assert.equal(browser.local.io.writes, 0);
	});

	test('history is dropped after 7 days and daily totals after 90', async () => {
		const ago = (days) => MONDAY_9AM - days * DAY;
		const record = { id: 9, start: 0, end: 0, ms: 1, pages: [] };
		const browser = new Browser({
			local: {
				[`closed:${ago(8)}:9`]: record,
				[`closed:${ago(5)}:9`]: record,
				[dayKey(ago(92))]: { sites: {} },
				[dayKey(ago(60))]: { sites: {} },
			},
		});
		await browser.install();
		assert.deepEqual(Object.keys(browser.local.data).filter((k) => /^(closed|day):/.test(k)).sort(),
			[`closed:${ago(5)}:9`, dayKey(ago(60))].sort());
		// Still pruned when Chrome stays open for days.
		await browser.wait(3 * DAY);
		assert.deepEqual(browser.history(), []);
	});

	test('clearing history removes closed tabs and daily totals but not open tabs', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.open(B);
		await browser.wait(MINUTE);
		await browser.close(A.id);
		await browser.send({ type: 'clear-history' });
		assert.deepEqual(browser.history(), []);
		assert.equal(browser.day(), undefined);
		assert.equal(await browser.seconds(B.id), 60);
	});
});

describe('clearing history', () => {
	test('time from before the clear does not come back', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(50 * 1000);
		await browser.send({ type: 'clear-history' });
		await browser.wait(10 * 1000);
		assert.equal(await browser.seconds(A.id), 60);
		assert.equal(seconds(browser.day().sites['a.com']), 10);
	});


	test('clearing works when storage is full', async () => {
		const browser = new Browser();
		await browser.open(B);
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.close(A.id);
		await browser.wait(MINUTE);
		browser.local.quota = 10;
		await browser.wait(30 * 1000);
		assert.equal(await browser.send({ type: 'clear-history' }), true);
		assert.deepEqual(browser.history(), []);
		assert.equal(browser.day(), undefined);
	});

	test('tabs closed with Chrome do not come back just after a restart', async () => {
		const browser = new Browser();
		await browser.open(A);
		await browser.wait(MINUTE);
		await browser.relaunch({ tabs: [{ id: 50, url: B.url }] });
		await browser.send({ type: 'clear-history' });
		await browser.wait(5 * MINUTE);
		assert.deepEqual(browser.history(), []);
	});
});

describe('updating from 3.0', () => {
	const old = (id, url, fields) => ({
		id, url, title: `Title of ${url}`, startTime: MONDAY_9AM - DAY, endTime: null, active: false, timeSpentInSec: 120,
		tabTracker: [{ url, title: `Title of ${url}`, startTime: MONDAY_9AM - DAY, endTime: null, userStartTime: 1, userEndTime: 2, timeSpentInSec: 120 }],
		...fields,
	});

	test('closed tabs stay in history', async () => {
		const browser = new Browser({ local: { 5: old(5, 'https://old.com/', { endTime: MONDAY_9AM - HOUR }) } });
		await browser.install();
		const [closed] = browser.history();
		assert.equal(closed.ms, 120_000);
		assert.equal(closed.end, MONDAY_9AM - HOUR);
		assert.equal(closed.pages[0].url, 'https://old.com/');
		assert.equal(browser.local.data[5], undefined);
	});

	test('open tabs keep their age, restart their count, and move the old count to history', async () => {
		const browser = new Browser({ tabs: [A], local: { 1: old(1, A.url) } });
		await browser.install();
		await browser.wait(MINUTE);
		assert.equal(browser.record(1).start, MONDAY_9AM - DAY);
		assert.equal(await browser.seconds(1), 60);
		assert.equal(browser.history()[0].ms, 120_000);
	});

	test('a store too full for two copies is still converted', async () => {
		const local = Object.fromEntries(Array.from({ length: 200 }, (_, i) =>
			[i + 100, old(i + 100, `https://old.com/${i}`, { endTime: MONDAY_9AM - i * MINUTE })]));
		const browser = new Browser({ tabs: [A], local, quota: JSON.stringify(local).length + 2000 });
		await browser.install();
		await browser.wait(MINUTE);
		assert.equal(await browser.seconds(1), 60);
		assert.equal(browser.history().length, 200);
	});

	test('a failed write loses no old entries', async () => {
		const browser = new Browser({ tabs: [A], local: { 5: old(5, 'https://old.com/', { endTime: MONDAY_9AM - HOUR }) } });
		const { set } = browser.local;
		browser.local.set = async () => { browser.local.set = set; throw new Error('disk error'); };
		await browser.install();
		await browser.reloadExtension();
		assert.deepEqual(browser.history().map((r) => r.ms), [120_000]);
	});

	test('tabs that vanished long ago do not look recently closed', async () => {
		const longAgo = MONDAY_9AM - 60 * DAY;
		const entry = old(5, 'https://old.com/', { startTime: longAgo });
		Object.assign(entry.tabTracker[0], { startTime: longAgo, userStartTime: longAgo, userEndTime: longAgo + 2 * MINUTE });
		const browser = new Browser({ tabs: [A], local: { 5: entry } });
		await browser.install();
		assert.deepEqual(browser.history(), []);
	});

	test('old entries past 7 days are not converted', async () => {
		const browser = new Browser({ local: { 5: old(5, 'https://old.com/', { endTime: MONDAY_9AM - 8 * DAY }) } });
		await browser.install();
		assert.deepEqual(browser.history(), []);
	});

	test('damaged entries do not stop tracking', async () => {
		const browser = new Browser({ tabs: [A], local: { 1: { id: 1 }, 2: null, 3: old(3, 'https://x.com/', { timeSpentInSec: null, tabTracker: undefined, endTime: MONDAY_9AM }) } });
		await browser.install();
		await browser.wait(MINUTE);
		assert.equal(await browser.seconds(1), 60);
	});
});
