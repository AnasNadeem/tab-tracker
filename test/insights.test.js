import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey } from '../store.js';
import { dayTotal, topSites, comparedToUsual, weekOf } from '../insights.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const FRIDAY_3PM = new Date(2027, 0, 29, 15, 0).getTime();
const ago = (days, now = FRIDAY_3PM) => new Date(now).setDate(new Date(now).getDate() - days);

// A day from { hour: minutes }, all on one site unless `sites` (in minutes) says otherwise.
function day(hours, { sites, ...rest } = {}) {
	const list = Array.from({ length: 24 }, (_, hour) => (hours[hour] ?? 0) * MIN);
	const total = list.reduce((a, b) => a + b, 0);
	const bySite = sites ? Object.fromEntries(Object.entries(sites).map(([site, min]) => [site, min * MIN])) : { 'a.com': total };
	return { sites: bySite, hours: list, switches: 0, longest: null, ...rest };
}
const history = (byDaysAgo, now = FRIDAY_3PM) =>
	Object.fromEntries(Object.entries(byDaysAgo).map(([days, record]) => [dayKey(ago(Number(days), now)), record]));

describe('a day', () => {
	test('total adds up the hours, and is zero with nothing recorded', () => {
		assert.equal(dayTotal(day({ 9: 30, 14: 15 })), 45 * MIN);
		assert.equal(dayTotal(undefined), 0);
	});

	test('top sites are longest first and the rest are counted together', () => {
		const { top, others } = topSites({ 'a.com': 1, 'b.com': 5, 'c.com': 3, 'd.com': 2 }, 2);
		assert.deepEqual(top, [{ site: 'b.com', ms: 5 }, { site: 'c.com', ms: 3 }]);
		assert.deepEqual(others, { count: 2, ms: 3 });
		assert.deepEqual(topSites(undefined, 2), { top: [], others: { count: 0, ms: 0 } });
	});
});

describe('compared to usual', () => {
	test('uses the same weekday, up to the current time of day', () => {
		const friday = day({ 10: 60, 15: 60, 20: 60 }); // 1h by 3 pm
		const days = history({ 0: day({ 10: 40 }), 7: friday, 14: friday, 21: friday });
		assert.deepEqual(comparedToUsual(days, FRIDAY_3PM), { diff: -20 * MIN, usual: 'Friday' });
	});

	test('counts part of the current hour', () => {
		const friday = day({ 15: 60 });
		const days = history({ 0: day({ 15: 30 }), 7: friday, 14: friday, 21: friday });
		assert.equal(comparedToUsual(days, FRIDAY_3PM + 30 * MIN).diff, 0);
	});

	test('one unusual day does not shift it', () => {
		const days = history({ 0: day({ 9: 60 }), 7: day({ 9: 60 }), 14: day({ 9: 50, 10: 60, 11: 60 }), 21: day({ 9: 55 }), 28: day({ 9: 1 }) });
		assert.equal(comparedToUsual(days, FRIDAY_3PM).diff, 0);
	});

	test('falls back to any recent day when there are too few of this weekday', () => {
		const days = history({ 0: day({ 9: 60 }), 1: day({ 9: 30 }), 2: day({ 9: 30 }), 3: day({ 9: 30 }), 4: day({ 9: 1 }) });
		assert.deepEqual(comparedToUsual(days, FRIDAY_3PM), { diff: 30 * MIN, usual: 'day' });
	});

	test('the first day recorded is left out, as it is only part of a day', () => {
		const days = history({ 0: day({ 9: 60 }), 1: day({ 9: 30 }), 2: day({ 9: 30 }), 3: day({ 9: 1 }) });
		assert.equal(comparedToUsual(days, FRIDAY_3PM), null);
	});

	test('says nothing without enough history', () => {
		assert.equal(comparedToUsual({}, FRIDAY_3PM), null);
		assert.equal(comparedToUsual(history({ 0: day({ 9: 60 }) }), FRIDAY_3PM), null);
	});
});

describe('a week', () => {
	const full = (record) => history(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i, record])));

	test('covers seven days ending today, oldest first', () => {
		const week = weekOf(full(day({ 9: 60 })), FRIDAY_3PM);
		assert.equal(week.days.length, 7);
		assert.equal(dayKey(week.days[0].time), dayKey(ago(6)));
		assert.equal(dayKey(week.days[6].time), dayKey(FRIDAY_3PM));
		assert.equal(week.total, 7 * HOUR);
	});

	test('is compared with the same stretch of the week before', () => {
		const same = day({ 9: 60, 20: 60 });
		const days = { ...full(same), ...history({ 0: day({ 9: 60 }) }) };
		// The evening of the day a week ago is still to come today, so it must not count as a drop.
		assert.equal(weekOf(days, FRIDAY_3PM).change, 0);
		assert.equal(weekOf(days, FRIDAY_3PM).sites[0].change, 0);
	});

	test('an earlier week is compared in full', () => {
		const days = { ...full(day({ 20: 60 })), ...history({ 7: day({ 20: 30 }) }) };
		const week = weekOf(days, FRIDAY_3PM, 1);
		assert.equal(dayKey(week.days[6].time), dayKey(ago(7)));
		assert.equal(week.change, null); // the week before that is not fully recorded
		const longer = { ...days, ...history(Object.fromEntries([20, 21, 22].map((i) => [i, day({ 20: 60 })]))) };
		assert.equal(weekOf(longer, FRIDAY_3PM, 1).change, -30 * MIN);
	});

	test('is not compared until the week before was recorded in full', () => {
		const days = history(Object.fromEntries(Array.from({ length: 14 }, (_, i) => [i, day({ 9: 60 })])));
		assert.equal(weekOf(days, FRIDAY_3PM).change, null);
		assert.equal(weekOf({ ...days, ...history({ 14: day({ 9: 1 }) }) }, FRIDAY_3PM).change, 0);
	});

	test('sites list their change, and the rest are added together', () => {
		const before = day({ 9: 50 }, { sites: { 'a.com': 30, 'b.com': 10, 'c.com': 10 } });
		const after = day({ 9: 50 }, { sites: { 'a.com': 10, 'b.com': 35, 'new.com': 5 } });
		const days = { ...full(before), ...history(Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((i) => [i, after]))) };
		const week = weekOf(days, FRIDAY_3PM, 0, 2);
		assert.deepEqual(week.sites, [
			{ site: 'b.com', ms: 245 * MIN, change: 175 * MIN },
			{ site: 'a.com', ms: 70 * MIN, change: -140 * MIN },
		]);
		assert.deepEqual(week.others, { count: 1, ms: 35 * MIN, change: -35 * MIN });
		assert.deepEqual(week.rise, { site: 'b.com', ms: 175 * MIN });
	});

	test('the average leaves out today and days before tracking began', () => {
		const days = history({ 0: day({ 9: 5 }), 1: day({ 9: 60 }), 3: day({ 9: 60 }) });
		assert.equal(weekOf(days, FRIDAY_3PM).average, 40 * MIN); // three days, one with no browsing
		assert.equal(weekOf(history({ 0: day({ 9: 5 }) }), FRIDAY_3PM).average, null);
	});

	test('finds the busiest hour, the longest stretch and switches per hour', () => {
		const days = history({
			0: day({ 9: 30 }, { switches: 10, longest: { site: 'a.com', ms: 20 * MIN } }),
			2: day({ 9: 10, 14: 35 }, { switches: 5, longest: { site: 'b.com', ms: 33 * MIN } }),
			3: day({ 9: 45 }),
		});
		const week = weekOf(days, FRIDAY_3PM);
		assert.equal(week.busiestHour, 9);
		assert.deepEqual(week.longest, { site: 'b.com', ms: 33 * MIN, time: week.days[4].time });
		assert.equal(week.switchesPerHour, 15 / 2);
	});

	test('gives no switching rate from only a few minutes', () => {
		assert.equal(weekOf(history({ 0: day({ 9: 1 }, { switches: 8 }) }), FRIDAY_3PM).switchesPerHour, null);
	});

	test('can go back only as far as there is something to show', () => {
		const days = history({ 0: day({ 9: 5 }), 7: day({ 9: 5 }) });
		assert.equal(weekOf(days, FRIDAY_3PM).hasEarlier, true);
		assert.equal(weekOf(days, FRIDAY_3PM, 1).hasEarlier, false);
	});

	test('an empty week has nothing to say', () => {
		const week = weekOf({}, FRIDAY_3PM);
		assert.equal(week.total, 0);
		assert.deepEqual([week.change, week.average, week.busiestHour, week.rise, week.longest, week.switchesPerHour], [null, null, null, null, null, null]);
		assert.equal(week.hasEarlier, false);
	});
});
