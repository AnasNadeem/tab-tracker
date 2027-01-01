import { storedKeys, isDayKey, dayKey } from './store.js';
import { plural, formatTime, formatHour, formatDate } from './utils.js';
import { weekOf } from './insights.js';
import { forgottenTabs } from './tabs.js';
import { html, draw, findIcons, bar, siteRow, formatChange, firstHour, hourAxis, enableReadouts, keepFresh } from './ui.js';

const REFRESH_MS = 60_000;
const HOUR_MS = 60 * 60 * 1000;

const { local } = chrome.storage;
const main = document.getElementById('week');
let weeksBack = 0;
let shown = 0; // the week on screen, which takes a moment to follow weeksBack

const longDate = (time) => formatDate(time, { day: 'numeric', month: 'long' });
const isToday = (time) => dayKey(time) === dayKey(Date.now());
const dayName = (time) => (isToday(time) ? 'Today' : formatDate(time, { weekday: 'short' }));

async function refresh() {
	const wanted = weeksBack;
	await chrome.runtime.sendMessage({ type: 'save' }).catch(() => {}); // still show what is stored
	const now = Date.now();
	const days = await local.get((await storedKeys(local)).filter(isDayKey));
	const week = weekOf(days, now, wanted);
	const forgotten = wanted ? [] : forgottenTabs((await chrome.tabs.query({})).filter((tab) => !tab.incognito), now);
	const show = () => {
		if (wanted !== weeksBack) return; // another week was chosen meanwhile
		draw(main, page(week, forgotten.length));
		shown = wanted;
	};
	show();
	await findIcons(week.sites.map(({ site }) => site));
	show();
}

const page = (week, forgottenCount) => html`
	<div class="top">
		<p class="sub">${weeksBack ? '' : 'Your week, '}${longDate(week.days[0].time)} to ${longDate(week.days[6].time)}</p>
		${arrow('earlier', 'Week before', 'm15 6-6 6 6 6', week.hasEarlier)}
		${arrow('later', 'Week after', 'm9 6 6 6-6 6', weeksBack > 0)}
	</div>
	<div class="summary">
		<div>
			<h1 class="total">${formatTime(week.total)}</h1>
			<p class="sub">${describeChange(week.change)}</p>
		</div>
		<p class="sub">
			${week.average !== null && html`<span class="strong">${formatTime(week.average)}</span> on an average day<br>`}
			${week.switchesPerHour !== null && html`<span class="strong">${Math.round(week.switchesPerHour)}</span> tab switches an hour`}
		</p>
	</div>
	<div class="columns">
		<section><h2>Time per day</h2>${daysChart(week.days)}</section>
		<section><h2>When you browse</h2>${hoursGrid(week.days)}</section>
	</div>
	${week.total > 0 && html`<div class="columns">
		<section><h2>Where it went</h2>${sitesList(week)}</section>
		<section><h2>Worth knowing</h2><ul class="facts">${facts(week, forgottenCount).map((fact) => html`<li>${fact}</li>`)}</ul></section>
	</div>`}`;

const arrow = (id, label, path, enabled) => html`
	<button class="arrow" id="${id}" title="${label}" aria-label="${label}" ${!enabled && html`disabled`}>
		<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
			stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>
	</button>`;

function describeChange(change) {
	if (change === null) return weeksBack ? 'on websites. There is no full week before this to compare with.' : 'on websites. Comparisons start once there are two full weeks.';
	const words = formatChange(change);
	return words === 'same' ? 'The same as the week before' : `${words} than the week before`;
}

function daysChart(days) {
	const most = Math.max(...days.map(({ ms }) => ms), 1);
	return html`
		<div class="days">${days.map(({ time, ms }) => html`
			<div class="day"><span class="${isToday(time) && 'today'}">${formatTime(ms)}</span>
				${ms > 0 && html`<i style="height: ${Math.max(2, (ms / most) * 150).toFixed(0)}px"></i>`}</div>`)}
		</div>
		<div class="day-names">${days.map(({ time }) => html`<span class="${isToday(time) && 'today'}">${dayName(time)}</span>`)}</div>`;
}

// Five shades: nothing, then a quarter of an hour each.
const level = (ms) => (ms ? Math.min(4, Math.ceil(ms / (HOUR_MS / 4))) : 0);

function hoursGrid(days) {
	const first = Math.min(...days.map(({ hours }) => firstHour(hours)));
	const hours = Array.from({ length: 24 - first }, (_, i) => first + i);
	return html`
		<div class="chart">
			<div class="grid">${days.map((day) => html`
				<div class="grid-row" role="img" aria-label="${describeDay(day)}">
					<span class="${isToday(day.time) && 'today'}">${dayName(day.time)}</span>
					${hours.map((hour) => html`<div class="cell level-${level(day.hours[hour])}" data-tip="${formatDate(day.time, { weekday: 'long' })}, ${formatHour(hour)} to ${formatHour(hour + 1)}: ${day.hours[hour] ? formatTime(day.hours[hour]) : 'nothing'}"></div>`)}
				</div>`)}
			</div>
			${hourAxis(first)}
			<div class="legend scale sub"><span>None</span>${[0, 1, 2, 3, 4].map((n) => html`<i class="level-${n}"></i>`)}<span>Full hour</span></div>
			<div class="readout"></div>
		</div>`;
}

function describeDay({ time, ms, hours }) {
	const most = hours.indexOf(Math.max(...hours));
	return `${formatDate(time, { weekday: 'long' })}: ${ms ? `${formatTime(ms)}, most from ${formatHour(most)} to ${formatHour(most + 1)}` : 'nothing'}`;
}

const sitesList = ({ sites, others }) => html`
	<ul>
		${sites.map((entry) => siteRow(entry, sites[0].ms))}
		${others.count > 0 && html`
			<li class="site rest" data-key="rest">
				<span class="icon" aria-hidden="true">+</span>
				<span class="site-name"><span class="clip">${plural(others.count, 'other site')}</span>${bar(Math.min(others.ms, sites[0].ms), sites[0].ms)}</span>
				<span class="time">${formatTime(others.ms)}</span>
				<span class="change">${formatChange(others.change)}</span>
			</li>`}
	</ul>`;

function facts({ busiestHour, rise, longest }, forgottenCount) {
	return [
		`Your busiest hour is ${formatHour(busiestHour)} to ${formatHour(busiestHour + 1)}.`,
		rise && `${rise.site} took ${formatChange(rise.ms)} than the week before, the biggest rise.`,
		longest && `Your longest stretch was ${formatTime(longest.ms)} on ${longest.site}, ${isToday(longest.time) ? 'today' : `on ${formatDate(longest.time, { weekday: 'long' })}`}.`,
		forgottenCount > 0 && `You have left ${plural(forgottenCount, 'tab')} unopened for over a week. Open the popup and choose Open tabs to suspend or close ${forgottenCount === 1 ? 'it' : 'them'}.`,
	].filter(Boolean);
}

main.addEventListener('click', ({ target }) => {
	const button = target.closest('.arrow');
	if (!button || shown !== weeksBack) return; // a double click must not go past the last week
	weeksBack += button.id === 'earlier' ? 1 : -1;
	refresh();
});

enableReadouts();
keepFresh(refresh, REFRESH_MS);
