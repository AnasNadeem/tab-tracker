# Changelog

## 4.0.0

A new design around two questions: where did my time go, and which tabs can I let go?

### Added
- **Today:** your time next to what is usual for that weekday, a chart of the hours, top sites, your longest stretch on one site, and how often you switch tabs
- **Open tabs:** finds tabs you have not opened for over a week. Suspend them to free memory, or close them, with undo. Needs Chrome 121 or newer
- Finds duplicate tabs and closes the extra copies
- **Week:** a full page with time per day, an hour-by-hour grid, and how each site compares with the week before. Go back through the last 90 days
- Click a tab in History to reopen it
- Site icons, from Chrome's own cache

### Changed
- New icon
- Light and dark follow your system, unless you already chose one. Change it on the Week page, or press T
- The details of a tab show when each page was visited, instead of its total time

This version also includes everything in 3.1.0 below. **If you are updating from 3.0, your totals will probably be lower than before**, because earlier versions counted time while you were away.

## 3.1.0

**Your totals will probably be lower than before. That is the fix.** Earlier versions counted time while you were away and counted some visits twice.

### Fixed
- Time stops when you lock the screen, step away, or switch to another app
- Closing a tab no longer counts its last visit twice
- Background tabs no longer gain time when they reload or change page
- With several windows, time goes to the one you are using
- Tabs that were already open when you installed the extension are tracked
- Tabs open when Chrome quits keep their time instead of being deleted
- History is sorted by most recently closed
- Clicking a tab in another window brings that window forward

### Changed
- The header shows time on websites today, instead of time since the popup was first opened
- Much less work in the background: switching tabs no longer reads your whole history
- The popup no longer loads a font from Google, and contacts no servers
- Daily totals per site are kept on your device for 90 days, ready for upcoming insights. "Clear All" removes them
- Incognito tabs are no longer recorded

### Updating
Counts for open tabs start again from zero. What was recorded before the update stays in History for 7 days.
