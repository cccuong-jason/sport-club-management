# 0090. The landing's search bar asks four questions, and its days are a calendar

- Status: Proposed (asked for by the owner on the running page; the built page waits for the owner's look)
- Date: 2027-01-02
- Builds on: ADR 0063 and 0081 (the finder and the changing room), 0079 (the ball tells the level), 0080 (the month sheet), 0085 (the numbers)

## Context

The owner found the bar bare: no pictures, seven plain days, and room to spare. They asked for a level, and for a calendar
drawn in our style.

## Decision

- **Sport, day, area, level.** The level was in the address, the matching and the way through sign-in already (ADR 0063); only the
  question was missing. It uses the four words of the landing, and the same picture of what the ball does as the app.
- **Each question has a small picture** of the art pack. The sport's is the chosen ball and the level's shows that ball too.
- **The calendar is a part of its own** (`DaySheet`), loaded when the question is pointed at, focused or opened. It uses the app's month
  grid and arrow keys; `MonthSheet` itself chooses one day and needs the app's words in the browser, which the landing does not
  send. Several days can be chosen; days that are over, or further away than discovery looks, are no buttons; a day with a game for the
  other answers shows that sport's ball. "Any day", "Today", "Tomorrow" and "Weekend" answer at once.
- **Until it is there, and without JavaScript, the coming week stands there as links.**
- **On a phone it is a sheet at the lower edge**, and its shade closes it.

## Consequences

- The page sends the names of 31 days instead of 7.
- The first load of the landing is about 1 KB larger; the calendar costs nothing until it is asked for.
