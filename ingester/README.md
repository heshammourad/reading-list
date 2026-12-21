# NYT charts ingester

Fetches the current NYT Combined Print & E-Book Fiction list using the Apify NYT Best Sellers List Scraper (`jungle_synthesizer/nyt-best-sellers-list-scraper`), saves the top 15 to Postgres (the same database the reading list app reads), and emails a summary of the new chart and the top 15 unread books by points.

`main.py` is deployed as the Cloud Run function `nytimes-books-charts-ingester` (project `heshammourad`, region `us-west1`, entry point `update_books_trigger`). The Cloud Scheduler job `nytimes-charts-updater` calls it daily at 17:00 America/Los_Angeles. It only fetches the current list and does nothing if that date is already in the database, so it doesn't backfill weeks it missed. Running it again is safe.

If a run fails (including DB errors, Apify errors, or fewer than 15 books returned), it emails the traceback and returns a 500. The scheduler job retries failed runs up to 3 times, starting 5 minutes apart, so one bad day can send up to 4 failure emails (same subject, so they thread together). If a newly saved chart skips one or more weeks after the previous chart in Postgres (gap > 7 days), it saves the new chart and also sends a separate skipped-week warning email. If no new chart has been ingested for 21+ days past the latest saved chart date, it sends a weekly Sunday stale-chart warning email.

The unread ranking comes from the `book_rank_summary` view in the database, not from this code.

## Configuration

Set as environment variables on the Cloud Run service:

- `DB_CONNECTION_STRING`: Postgres connection string. Connections retry a few times because the Neon database may be asleep.
- `APIFY_API_TOKEN`: Apify API token used to run the NYT Best Sellers List Scraper actor.
- `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_TO`: Gmail account and app password the summary is sent from, and the recipient. If any is missing, the email is skipped.

## Deploy

From this directory:

```powershell
gcloud run deploy nytimes-books-charts-ingester --source . --function update_books_trigger --region us-west1 --project heshammourad
```

This builds with Google's buildpacks, like the current deployment, and keeps the service's existing environment variables.

## Run locally

With the variables above set in your environment:

```powershell
pip install -r requirements.txt
python main.py
```
