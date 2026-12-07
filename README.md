# Personal Archive

Your personal site: blog, lab write-ups, a shelf of books, films and records, and an About page written as a datasheet.

It also pulls in what you already post elsewhere:

- **Letterboxd:** your diary (films, ratings, reviews, posters) from your public RSS feed
- **Goodreads:** your "read" and "currently reading" shelves (covers, ratings, reviews) from their public RSS feeds
- **Substack:** your posts, shown in Blogs with their images, and linked back to Substack

The feeds are re-read every 15 minutes. No passwords or API keys are needed, because these feeds are public.

## About syncing

The connection only goes one way: from those services into your site. None of the three services lets other sites write to your account. So the setup is:

- Keep logging on Letterboxd and Goodreads, and keep publishing on Substack. The site mirrors them.
- Anything you log only on the site can be exported from the Shelf page as a file in Letterboxd's or Goodreads' import format (**Export for Letterboxd / Goodreads**).
- Blog posts written on the site have **Copy for Substack**, which you then paste into a new Substack post.

For Goodreads, make sure your profile and shelves are public, or the feed is empty.

## Writing from your phone

Only you can write; visitors read, and can leave comments on books, films and records.

- Open your site, scroll to the footer and tap **Log in**. You stay logged in for 30 days on that device.
- Tap **Write**. It opens the right form for the page you're on: a post on Blogs or Index, a project in the Lab, a book, film or record on the Shelf.
- Photos you upload are resized on your phone before they're sent, then stored with the post.
- Every change saves straight to the database. The footer shows "Saved", or what went wrong.
- Tip: in Safari or Chrome, "Add to Home Screen" gives the site an app icon.

If you wrote here before the database existed, log in on that same browser and choose **Import this browser's data** in the footer.

## Deploy on Vercel (free)

1. Put this folder in a GitHub repository.
2. On vercel.com: **Add New → Project**, import the repository, and keep the default settings.
3. **Storage → Create → Upstash (Redis)**, free plan, and connect it to the project. This sets the database settings for you.
4. Under **Settings → Environment Variables**, add:
   - `ADMIN_PASSWORD`: your login password (make it long)
   - `SESSION_SECRET`: any random string of 16 or more characters
   - `LETTERBOXD_USER`, `GOODREADS_USER_ID`, `SUBSTACK_URL` (optional; see `.env.example`)
5. Redeploy.

Without the database step the site still runs, but it refuses to save and tells you why.

## Run it locally

```
ADMIN_PASSWORD='your password' SESSION_SECRET=$(openssl rand -hex 32) LETTERBOXD_USER=yourname node server.js
```

This needs Node 18 or newer and has no dependencies. Then open http://localhost:3000. With no Redis settings, everything you write is saved in `data/db.json`. Back that file up.

## Good to know

- The site starts with sample content. It disappears as soon as you publish your first item, or your feeds load. Sample items are never saved.
- Security: one password, compared in constant time; logins are rate limited (10 tries per 15 minutes); the session is a signed, HttpOnly cookie; every write checks the session and only accepts requests from the site's own pages. Comments are length-limited, rate limited, and have a hidden field to catch bots.
