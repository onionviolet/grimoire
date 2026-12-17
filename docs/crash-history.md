# Deadlock crash history

Settings > Support lists available Deadlock minidumps from the game and Steam
folders. Reports are read when Support opens, on window focus and on Refresh.
The list includes older crashes, generic exceptions and unreadable dumps.
The advisory detector's quiet baseline and 14-day limit do not filter it.
Nothing is uploaded, deleted or changed automatically.

A dump file does not prove a crash. Deadlock also writes one when a HUD script
throws, and keeps running. Those dumps open with `JS(file.js:line:column)`, so
they are listed as "Script error" with the pack and script they came from. They
never name a crash suspect. "Game kept running" is added only when Steam's
`gameprocess_log.txt` shows that process exiting with code 0, or at least 60
seconds after the error. Checked on 2026-12-17 against 126 dump files with a
Steam session: after the 4 script errors the game ran on for 287 to 9,009 seconds.
The 122 crash dumps ended the game within 134 seconds, always with a nonzero
exit code. Check the exit time before calling any dump a crash.

Matching process IDs, dump timestamps and exception codes group duplicate
Steam/game copies. Reports without a process ID stay separate. The list loads
50 rows at a time. File signatures cache bounded diagnostic reads; dump memory
is never read for the list or textual support report.

Only previously recorded fatal-resource incidents supply a suspected mod and
game build. Their recorded context can survive dismissal or installation of a
mod update, while it remains in advisory history. Older reports without that
context do not borrow the current mod configuration or current game build.

Users can select up to ten crashes for the existing Generate report action.
The textual export uses the same redaction rules as Grimoire's own log and
includes at most 64 KB of diagnostic comments per crash. Raw dumps are not
bundled into this report. Save original dump copies the selected file after
the user chooses a destination. Show file reveals an existing copy.

The UI uses opaque report IDs. The main process resolves them to discovered
files and checks their signatures again before viewing, revealing or copying.
If Steam removed one copy, another copy can be used. If no copy survives,
the UI asks the user to refresh; ordinary mod and report actions stay available.
