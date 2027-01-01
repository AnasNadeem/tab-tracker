# Changelog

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
