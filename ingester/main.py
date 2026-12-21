import os
import re
import time
import psycopg2
import smtplib
import traceback
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from datetime import datetime, date, timedelta
from typing import Any, Dict, List, Optional
import requests

# --- CONFIGURATION ---
DB_CONNECTION_STRING = os.getenv("DB_CONNECTION_STRING")
EMAIL_USER = os.getenv("EMAIL_USER")
EMAIL_PASSWORD = os.getenv("EMAIL_PASSWORD")
EMAIL_TO = os.getenv("EMAIL_TO")

STALE_ALERT_DAYS = 21

class BookEntry:
    def __init__(self, name, author, weeks, cover_image_url=None):
        self.name = name
        self.author = author
        self.weeks = weeks
        self.cover_image_url = cover_image_url

def get_db_connection():
    """
    Attempts to connect to the database with a retry mechanism.
    Crucial for Serverless DBs like Neon that sleep when inactive.
    """
    max_retries = 5
    retry_delay = 2

    for attempt in range(max_retries):
        try:
            conn = psycopg2.connect(DB_CONNECTION_STRING, connect_timeout=10)
            return conn
        except psycopg2.OperationalError as e:
            print(f"DB Connection Attempt {attempt + 1} failed: {e}")
            if attempt < max_retries - 1:
                print(f"Neon DB might be sleeping. Retrying in {retry_delay} seconds...")
                time.sleep(retry_delay)
            else:
                raise e

def get_latest_date() -> Optional[date]:
    conn = None
    latest_date = None
    try:
        conn = get_db_connection()
        cur = conn.cursor()
        cur.execute("SELECT MAX(date) FROM charts;")
        result = cur.fetchone()
        if result and result[0]:
            latest_date = result[0]
        cur.close()
    finally:
        if conn:
            conn.close()
    return latest_date


def get_skipped_weeks(previous_date: Optional[date], new_date: date) -> List[date]:
    """Return expected weekly chart dates strictly between previous_date and new_date."""
    if not previous_date or new_date <= previous_date:
        return []
    if (new_date - previous_date).days <= 7:
        return []

    skipped: List[date] = []
    candidate = previous_date + timedelta(days=7)
    while candidate < new_date:
        skipped.append(candidate)
        candidate += timedelta(days=7)
    return skipped

APIFY_ACTOR_ID = "jungle_synthesizer~nyt-best-sellers-list-scraper"
NYT_LIST_SLUG = "combined-print-and-e-book-fiction"
APIFY_RUN_TIMEOUT_SECONDS = 120


def parse_published_date(published_date_str: str) -> date:
    cleaned = published_date_str.strip()
    if len(cleaned) < 10:
        raise ValueError(f"Unexpected published_date format: {published_date_str!r}")
    return datetime.strptime(cleaned[:10], "%Y-%m-%d").date()


def normalize_author(raw_author: Optional[str]) -> str:
    return re.sub(r"^by\s+", "", (raw_author or "").strip(), flags=re.IGNORECASE)


def fetch_nyt_chart() -> Dict[str, Any]:
    apify_token = os.getenv("APIFY_API_TOKEN")
    if not apify_token:
        raise ValueError("APIFY_API_TOKEN environment variable is not set")

    url = f"https://api.apify.com/v2/actors/{APIFY_ACTOR_ID}/run-sync-get-dataset-items"
    payload = {
        "listSlugs": [NYT_LIST_SLUG],
        "maxItems": 15,
        "currentOnly": True,
    }
    headers = {
        "Authorization": f"Bearer {apify_token}",
        "Content-Type": "application/json",
    }

    response = requests.post(
        url,
        params={"timeout": APIFY_RUN_TIMEOUT_SECONDS},
        headers=headers,
        json=payload,
        timeout=APIFY_RUN_TIMEOUT_SECONDS + 30,
    )
    if not response.ok:
        raise RuntimeError(
            f"Apify request failed with HTTP {response.status_code}: {response.text[:1000]}"
        )
    items = response.json()

    if not isinstance(items, list) or not items:
        raise ValueError("Apify NYT Best Sellers scraper returned no items")

    # Guard against extra lists if the actor ignores listSlugs
    filtered_items = [
        item for item in items
        if not item.get("list_slug") or item.get("list_slug") == NYT_LIST_SLUG
    ]
    if not filtered_items:
        raise ValueError(f"No items found for list slug {NYT_LIST_SLUG!r} in Apify response")

    published_date_str = next(
        (item.get("published_date") for item in filtered_items if item.get("published_date")),
        None,
    )
    if not published_date_str:
        raise ValueError("Could not find published_date in Apify response")

    chart_data: Dict[str, Any] = {
        "date": parse_published_date(str(published_date_str)),
        "books": [],
    }

    sorted_books = sorted(
        filtered_items,
        key=lambda b: int(b["rank"]) if b.get("rank") is not None else 999,
    )[:15]

    for book in sorted_books:
        title = (book.get("title") or "").strip().upper()
        author = normalize_author(book.get("author"))
        if not title or not author:
            raise ValueError(f"Apify item missing title or author: {book!r}")
        raw_weeks = book.get("weeks_on_list")
        weeks = int(raw_weeks) if raw_weeks else 1
        cover_image_url = book.get("book_image_url") or book.get("book_image")
        if cover_image_url:
            cover_image_url = cover_image_url.replace("http:", "https:")

        chart_data["books"].append(BookEntry(title, author, weeks, cover_image_url))

    if len(chart_data["books"]) != 15:
        raise ValueError(
            f"Expected 15 books for {NYT_LIST_SLUG!r}, got {len(chart_data['books'])}"
        )

    return chart_data

def save_to_db(chart_data):
    conn = None
    try:
        conn = get_db_connection()
        cur = conn.cursor()
        
        chart_date = chart_data["date"]
        print(f"Processing chart for date: {chart_date}")

        for rank, book in enumerate(chart_data["books"], start=1):
            cur.execute("""
                INSERT INTO books (name, author, cover_image_url) 
                VALUES (%s, %s, %s)
                ON CONFLICT (name, author) DO UPDATE 
                SET cover_image_url = COALESCE(EXCLUDED.cover_image_url, books.cover_image_url)
                RETURNING id;
            """, (book.name, book.author, book.cover_image_url))
            
            book_id = cur.fetchone()[0]

            cur.execute("""
                INSERT INTO charts (book_id, rank, weeks_on_list, date)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (book_id, date) DO NOTHING;
            """, (book_id, rank, book.weeks, chart_date))

        conn.commit()
        cur.close()
        print(f"Successfully processed {len(chart_data['books'])} books.")

    except Exception as e:
        print(f"Database Error: {e}")
        if conn:
            conn.rollback()
        raise e
    finally:
        if conn:
            conn.close()

def send_email(subject, body):
    if not all([EMAIL_USER, EMAIL_PASSWORD, EMAIL_TO]):
        print("Email configuration missing. Skipping email.")
        return

    msg = MIMEMultipart()
    msg["From"] = EMAIL_USER
    msg["To"] = EMAIL_TO
    msg["Subject"] = subject
    msg.attach(MIMEText(body, "plain"))

    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465) as server:
            server.login(EMAIL_USER, EMAIL_PASSWORD)
            server.sendmail(EMAIL_USER, EMAIL_TO, msg.as_string())
        print("Email sent successfully!")
    except Exception as e:
        print(f"Failed to send email: {e}")

def get_status_char(status):
    if status == 'On Hold':
        return 'H'
    elif status == 'Available':
        return 'A'
    elif status == 'Unavailable':
        return 'X'
    elif status == 'Reading':
        return 'R'
    else:
        return '_'

def get_email_body_data(nyt_date):
    conn = None
    try:
        conn = get_db_connection()
        cur = conn.cursor()
        
        # Fetch latest chart books (for the just-saved date)
        cur.execute("""
            SELECT b.name, b.author, b.status, c.weeks_on_list, c.rank
            FROM books b
            JOIN charts c ON b.id = c.book_id
            WHERE c.date = %s
            ORDER BY c.rank;
        """, (nyt_date,))
        chart_books = cur.fetchall()
        
        # Fetch all unread books in points order
        cur.execute("""
            SELECT name, author, status, points, weeks
            FROM book_rank_summary
            WHERE status IS NULL OR status IN ('Unread', 'On Hold', 'Available', 'Unavailable')
            ORDER BY points DESC, weeks DESC, high ASC, last ASC, name ASC;
        """)
        unread_books = cur.fetchall()
        cur.close()
        
        return chart_books, unread_books
    finally:
        if conn:
            conn.close()

def run_ingestion():
    print("Starting ingestion check...")
    
    latest_db_date = get_latest_date()
    
    print("Fetching data from NYT...")
    nyt_data = fetch_nyt_chart()
    nyt_date = nyt_data["date"]

    print(f"Latest DB Date: {latest_db_date}")
    print(f"NYT Chart Date: {nyt_date}")

    if latest_db_date and nyt_date <= latest_db_date:
        print("Chart is already up-to-date. No action taken.")
        today = date.today()
        days_since_latest = (today - latest_db_date).days
        if days_since_latest >= STALE_ALERT_DAYS and today.weekday() == 6:
            latest_str = latest_db_date.strftime('%B %d, %Y')
            nyt_str = nyt_date.strftime('%B %d, %Y')
            send_email(
                f"⚠️ NYT Charts Stale: No New Chart Since {latest_str}",
                (
                    f"No new NYT chart has been ingested for {days_since_latest} days.\n\n"
                    f"Latest chart in DB: {latest_str}\n"
                    f"Latest chart returned by Apify: {nyt_str}\n"
                ),
            )
        return "Skipped"

    skipped_weeks = get_skipped_weeks(latest_db_date, nyt_date)

    save_to_db(nyt_data)
    
    chart_books, unread_books = get_email_body_data(nyt_date)
    
    unread_ranks = {}
    for idx, (name, author, status, points, weeks) in enumerate(unread_books, 1):
        unread_ranks[(name, author)] = idx
        
    chart_lines = []
    for name, author, status, weeks_on_list, rank in chart_books:
        if status == 'Read':
            label = 'Read'
        elif status == 'Reading':
            label = 'Reading'
        else:
            unread_rank = unread_ranks.get((name, author))
            label = str(unread_rank) if unread_rank is not None else '-'
        chart_lines.append(f"{rank:>4}. ({weeks_on_list} wks - {label}) {name} by {author}")
        
    top_unread_lines = []
    for idx, (name, author, status, points, weeks) in enumerate(unread_books[:15], 1):
        status_char = get_status_char(status)
        top_unread_lines.append(f"{idx:>4}. ({status_char}) {name} by {author} ({points} pts - {weeks} wks)")
        
    date_str = nyt_date.strftime('%B %d, %Y')
    subject = f"📚 NYT Charts Updated: {date_str}"
    
    chart_section = "\n".join(chart_lines)
    top_unread_section = "\n".join(top_unread_lines)
    
    body = (
        f"Chart of {date_str}\n\n"
        f"{chart_section}\n\n\n"
        f"Updated 1 charts!\n\n"
        f"Top unread books:\n\n"
        f"{top_unread_section}"
    )
    
    send_email(subject, body)

    if skipped_weeks:
        missing_dates = ", ".join(d.strftime('%B %d, %Y') for d in skipped_weeks)
        prev_str = latest_db_date.strftime('%B %d, %Y')
        gap_days = (nyt_date - latest_db_date).days
        print(f"WARNING: Skipped week(s) detected: {missing_dates}")
        send_email(
            f"⚠️ NYT Charts Skipped Week(s): {missing_dates}",
            (
                f"A gap of {gap_days} days was detected between saved NYT charts.\n\n"
                f"Previous chart in DB: {prev_str}\n"
                f"Newly saved chart:    {date_str}\n"
                f"Missing week(s):      {missing_dates}\n\n"
                f"The {date_str} chart was saved normally, but the missing week(s) "
                f"above were not ingested (for example, if NYT's sitemap jumped ahead "
                f"by more than one week)."
            ),
        )
        return "Updated (Skipped Weeks Alert Sent)"

    return "Updated"


# --- Cloud Function Entry Point ---
def update_books_trigger(request):
    try:
        result = run_ingestion()
        return f"Process Complete: {result}", 200
    except Exception as e:
        error_msg = traceback.format_exc()
        print(f"CRITICAL FAILURE:\n{error_msg}")
        # Cloud Scheduler retries failed runs, so this can arrive more than once;
        # the dated subject keeps a day's failures in one thread
        send_email(
            f"⚠️ NYT Charts Ingester Failed: {date.today().strftime('%B %d, %Y')}",
            f"The NYT charts ingester failed:\n\n{error_msg}",
        )
        return f"Error: {e}", 500

if __name__ == "__main__":
    run_ingestion()