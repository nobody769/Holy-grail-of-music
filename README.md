# Holy Grail of Music

A shared list of the greatest songs. Paste a YouTube link to a song or playlist and it fills in the song, artist and length.

- Anyone with the address can look at the list. Only people with an account can change it.
- The same song is recognised even when it comes from a different video. Live versions, remixes and covers count as different songs. If it guesses wrong, press **Add anyway**.
- **Download all as zip** gets every song as an mp3 with [yt-dlp](https://github.com/yt-dlp/yt-dlp). You need to be logged in.
- **Settings** is where accounts are added and deleted.

The first login is `admin` / `admin`. It makes you choose a new username, name and password straight away. This repository is public, so **log in before you give anyone the address**.

## Put it online

### Option 1: from your own computer

Everything works, including the zip button. The site is online while the computer is on.

1. Install [Python](https://www.python.org/downloads/) 3.10 or newer.
2. Run `./start.sh` on Linux or Mac, or double-click `start.bat` on Windows.
3. Open <http://localhost:8000>, log in with `admin` / `admin` and choose your own details.
4. Install [Tailscale](https://tailscale.com/download), sign in, and run `sudo tailscale funnel --bg 8000` (without `sudo` on Windows, in a terminal opened as administrator). It prints an `https://….ts.net` address that works for everyone. Your friend doesn't need Tailscale.

The list and the downloaded songs are in the `data` folder. Copy that folder to back them up.

### Option 2: Render, a free cloud host

The site stays online without your computer. It falls asleep after 15 quiet minutes and then takes about a minute to wake up. YouTube usually blocks downloads from cloud servers, so expect to build the zip on your own computer (see below).

1. Make a free Postgres database at [Neon](https://neon.tech) and copy its connection string. This is where the list is kept.
2. Make a YouTube key: in the [Google Cloud console](https://console.cloud.google.com/apis/library/youtube.googleapis.com) enable **YouTube Data API v3**, then create an API key under Credentials. This is how the cloud version reads names and lengths.
3. At [Render](https://dashboard.render.com/blueprints) choose **New Blueprint**, pick this repository, and paste the two values as `DATABASE_URL` and `YOUTUBE_API_KEY`.
4. Open the address Render gives you and log in with `admin` / `admin` right away.

To get the zip, download this project and run this in its folder:

```
pip install -r requirements.txt
python download_zip.py https://your-site.onrender.com
```

## Good to know

- Forgot the main password? Run `./start.sh reset-admin` (or `start.bat reset-admin`). It becomes `admin` / `admin` again.
- If downloads stop working, restart the site. Starting it updates yt-dlp, which keeps up with changes at YouTube.
- YouTube's terms don't allow downloading without permission, and most hits are copyrighted. Keep the zip to yourself.

## Working on the code

`app.py` is the server, `grail/` has the database, YouTube, duplicate matching and zip code, and `static/` is the page. Run the tests with `pip install pytest` and `pytest`.
