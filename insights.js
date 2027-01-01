// Turns daily totals into the figures on screen. No Chrome and no page here, so it is easy
// to test. `days` is what storage returns: { 'day:2027-01-29': { sites, hours, ... }, ... }.
// The choices made here are explained in docs/4.0-design.md.
import { dayKey, isDayKey } from './store.js';

const HOUR_MS = 60 * 60 * 1000;
const RECENT_DAYS = 30;
const MIN_RISE_MS = 15 * 60 * 1000;
const MIN_RATE_MS = 30 * 60 * 1000; // a rate over less time than this means nothing

const sum = (values) => values.reduce((total, value) => total + value, 0);
const daysBefore = (time, count) => new Date(time).setDate(new Date(time).getDate() - count);
const range = (count) => Array.from({ length: count }, (_, i) => i);

export const dayTotal = (day) => sum(day?.hours ?? []);

// Time up to the same time of day as `now`.
function totalByNow(day, now) {
	const hour = new Date(now).getHours();
	const partOfHour = new Date(now).getMinutes() / 60;
	return sum(day.hours.slice(0, hour)) + day.hours[hour] * partOfHour;
}

function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = (sorted.length - 1) / 2;
	return (sorted[Math.floor(middle)] + sorted[Math.ceil(middle)]) / 2;
}

export function topSites(sites = {}, limit) {
	const sorted = Object.entries(sites).map(([site, ms]) => ({ site, ms })).sort((a, b) => b.ms - a.ms);
	const rest = sorted.slice(limit);
	return { top: sorted.slice(0, limit), others: { count: rest.length, ms: sum(rest.map(({ ms }) => ms)) } };
}

// The keys comparedToUsual needs.
export const recentDayKeys = (now) => range(RECENT_DAYS).map((i) => dayKey(daysBefore(now, i)));

// Today against a usual day by this time: { diff, usual: 'Friday' or 'day' }, or null when
// there is too little to compare with.
export function comparedToUsual(days, now) {
	const past = range(RECENT_DAYS).slice(1)
		.map((i) => ({ time: daysBefore(now, i), day: days[dayKey(daysBefore(now, i))] }))
		.filter(({ day }) => day);
	past.pop(); // the oldest may be the day tracking began, which is only part of a day

	const weekday = new Date(now).getDay();
	const sameWeekday = past.filter(({ time }) => new Date(time).getDay() === weekday);
	const enough = sameWeekday.length >= 2;
	if (!enough && past.length < 3) return null;
	const sample = enough ? sameWeekday : past.slice(0, 14);
	return {
		diff: dayTotal(days[dayKey(now)]) - median(sample.map(({ day }) => totalByNow(day, now))),
		usual: enough ? new Intl.DateTimeFormat('en', { weekday: 'long' }).format(now) : 'day',
	};
}

// Adds up sites over several days. The last day can count in part.
function sumSites(days, shareOfLast = 1) {
	const sites = {};
	days.forEach((day, i) => {
		const share = i === days.length - 1 ? shareOfLast : 1;
		for (const [site, ms] of Object.entries(day?.sites ?? {})) sites[site] = (sites[site] ?? 0) + ms * share;
	});
	return sites;
}

// Seven days ending today, or `weeksBack` weeks earlier.
export function weekOf(days, now, weeksBack = 0, siteLimit = 8) {
	const lastDay = daysBefore(now, weeksBack * 7);
	const week = range(7).map((i) => daysBefore(lastDay, 6 - i)).map((time) => ({ time, day: days[dayKey(time)] }));
	const before = range(7).map((i) => days[dayKey(daysBefore(lastDay, 13 - i))]);
	const firstKey = Object.keys(days).filter(isDayKey).sort()[0];

	const total = sum(week.map(({ day }) => dayTotal(day)));
	const sites = sumSites(week.map(({ day }) => day));
	const { top, others } = topSites(sites, siteLimit);

	// Today is not over, so the day a week ago counts only up to the same time.
	const comparable = firstKey < dayKey(daysBefore(lastDay, 13));
	const sameDayBefore = before[6];
	const share = weeksBack || !dayTotal(sameDayBefore) ? 1 : totalByNow(sameDayBefore, now) / dayTotal(sameDayBefore);
	const sitesBefore = comparable ? sumSites(before, share) : {};
	const totalBefore = sum(before.map((day, i) => dayTotal(day) * (i === 6 ? share : 1)));
	const changeOf = (site) => (comparable ? sites[site] - (sitesBefore[site] ?? 0) : null);
	const change = comparable ? total - totalBefore : null;
	const topChange = sum(top.map(({ site }) => changeOf(site)));
	const rises = Object.keys(sites).map((site) => ({ site, ms: changeOf(site) })).sort((a, b) => b.ms - a.ms);

	// Days that are over, since tracking began.
	const wholeDays = week.filter(({ time }) => dayKey(time) >= firstKey && dayKey(time) !== dayKey(now));
	const byHour = range(24).map((hour) => sum(week.map(({ day }) => day?.hours[hour] ?? 0)));
	const stretches = week.filter(({ day }) => day?.longest).map(({ time, day }) => ({ ...day.longest, time }));
	const switches = sum(week.map(({ day }) => day?.switches ?? 0));

	return {
		days: week.map(({ time, day }) => ({ time, ms: dayTotal(day), hours: day?.hours ?? Array(24).fill(0) })),
		total,
		change,
		average: wholeDays.length ? sum(wholeDays.map(({ day }) => dayTotal(day))) / wholeDays.length : null,
		switchesPerHour: total >= MIN_RATE_MS ? switches / (total / HOUR_MS) : null,
		sites: top.map((entry) => ({ ...entry, change: changeOf(entry.site) })),
		others: { ...others, change: comparable ? change - topChange : null },
		busiestHour: total ? byHour.indexOf(Math.max(...byHour)) : null,
		rise: comparable && rises[0]?.ms >= MIN_RISE_MS ? rises[0] : null,
		longest: stretches.sort((a, b) => b.ms - a.ms)[0] ?? null,
		hasEarlier: firstKey < dayKey(week[0].time),
	};
}
