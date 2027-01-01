# How tracking works

Every browser event leads to one question: **which tab is in use right now?** If the answer has changed, the time so far is written down and a new visit starts. Time is added in one place only (`credit()` in `tracker.js`), and events are handled one at a time, so the same second cannot be counted twice.

## When time counts

A tab is in use when all of these are true:

- its window is the one in front, and Chrome is the app in front
- it is the selected tab in that window
- you have used the mouse or keyboard in the last 2 minutes, or the tab is playing sound
- the screen is not locked

Choices worth knowing about:

- **Going quiet.** The 2 minutes before you are considered away are counted, because reading looks the same as leaving.
- **Sleep.** Time is saved every minute. A gap of more than 2½ minutes means the computer was asleep, and adds one minute at most.
- **Redirects.** Pages left in under a second are not listed. Their time still counts towards the tab.
- **Incognito** tabs are never recorded.
- **Separate DevTools windows** are not tabs, so time in them does not count.

## What is stored

Everything stays in `chrome.storage` on the device. The shapes are described at the top of `store.js`.

| Data | Kept for |
|---|---|
| Open tabs and the pages visited in them (last 100 per tab) | until the tab is closed |
| Closed tabs | 7 days |
| Daily totals: time per site and per hour, tab switches, longest stretch on one site | 90 days |

"Clear all" removes closed tabs and daily totals. How daily totals become the figures on screen is described in [4.0 design](4.0-design.md).

## Restarts

Chrome stops the background worker when it is quiet, so what is being counted lives in `chrome.storage.session` rather than in variables.

Tab ids change when Chrome restarts. Stored tabs are matched to reopened ones by page, so a restored tab keeps its time. Tabs that have not come back after a minute move to history.

Closing a window may mean Chrome is quitting, so its tabs wait in the same way. The popup already lists them under History meanwhile.

"Open for" in the details of a tab is the time since it was first opened, including time Chrome was closed.

## Keeping it light

- Switching tabs reads two small entries (that tab and today), never the whole history.
- The one-minute timer runs only while time is being counted.
- The popup loads closed tabs only when History is opened, apart from a few recent ones when it needs a page to find a site's icon. It asks the worker to save and then reads, so only the worker writes what is recorded.

## Permissions

`idle` and `alarms` were added in 3.1 and `favicon` in 4.0. None adds a warning, in the case of `favicon` only because `tabs` already covers it. Adding a permission that does (such as `notifications`, `tabGroups` or `sessions`) makes Chrome disable the extension for every existing user until they accept it.
