# Calendar articles and mobile publication

User requirement, 2026-12-25: attach related news articles when uploading calendar schedules, and keep the calendar readable on phones.

The same day's approved schedule UI supports calendar and original date-grouped list views. Keep their shared live API data, search/category controls, exact article bindings, administrative callbacks and saved view preference. The list defaults to all dates and can be limited to the selected month. Keep the calendar detail drawer and its existing width preference. UI publication must not replace live schedule data with a preview snapshot or issue a dashboard API write. Check both views, reload, today/undated navigation and mobile scroll/drawer behavior.

For each new or changed event, read the original related article when one is available. Verify the event date and time zone against the article or official announcement. Preserve tentative wording and conflicting dates; do not invent a publication date or a source URL. Prefer the original publisher, and distinguish company newsrooms from independent news. Show a short paraphrased title, publisher, known publication date and original link. Do not republish article bodies or attach private messages, credentials or local file URLs.

The calendar accepts an `articles` array on a schedule record. Each article has `title`, `publisher`, public HTTP(S) `url`, `kind` (`news` or `official`) and optional ISO `published_at`. Preserve other schedule fields, links and memos when saving. The existing administrative writer and its authentication remain unchanged. Do not POST an older snapshot over newer data.

For GitHub Pages publication, `schedule-calendar/articles.json` also supports exact event bindings: each entry has the existing `sortKey`, exact `text` and an `articles` array. This file is public. A changed date or text will not inherit an old article. The normal schedule editor preserves inline metadata, binding old articles to their original event until reviewed. Revalidate the article before updating its `articles_for` binding or copying it to a changed event. Do not match by loose keywords or attach news to every event in a day.

Before publication:

1. Read the latest public dashboard API snapshot without writing it. Review the original sources and update the related article records for the events in this upload. If no verified related article is available, keep the event without an article and record the check privately.
2. Run `node scripts/validate_schedule_articles.cjs schedule-calendar/articles.json <private-latest-dashboard-snapshot.json>`. This checks structure, URLs and exact event matches; it does not prove article accuracy. Review absent or changed bindings. Preserve unmodified source data and unrelated work.
3. Run `node --test scripts/test_schedule_calendar.cjs scripts/test_schedule_date_delete.cjs`. Check the actual desktop view and phone widths 320–430px, including date selection, article links, drawer close/focus/scroll and no horizontal overflow. Use isolated headless checks; do not manipulate the user's desktop without permission.
4. Stage only this upload's files. Verify the same commit's Pages deployment, cache-bypassed public file hashes and rendered date/article content on desktop and mobile. Confirm the live schedules, links and memos were not changed by a UI-only upload.

Use the existing approved publication scope. This UI requirement does not create a new scheduled job or authorize extra messenger deliveries, account access or financial data changes.
