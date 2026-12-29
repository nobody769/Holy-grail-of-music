# Holy Grail of Music

A shared list of the greatest songs: **<https://nobody769.github.io/Holy-grail-of-music/>**

- Paste a YouTube link to a song or playlist and it fills in the song, artist and length.
- Press the play button on a song to listen right on the page. It carries on down the list.
- **Shuffle** plays at random, but the 60% of songs you heard most recently have to wait, and the longer ago you heard a song, the better its odds. It remembers this per browser.
- Close the browser mid-song and it's still there next time, at the same second, with the same songs coming up.
- Albums play in their real track order, looked up on MusicBrainz. **Change order** lets you drag songs: inside their album when sorted by Artist and album, or anywhere when sorted by **Our own order**. The order is the same for everyone.
- With a phone's screen off, YouTube stops (playing on is part of YouTube Premium). Music files of your own keep playing: add them with **Play with screen off** on the phone. They stay in that browser and are never uploaded.
- Some owners don't allow their videos on other websites. Then the site looks for another upload of the same song that may play here (**Other upload**). If there is none, the song is marked **Only on YouTube** and its button opens YouTube.
- Anyone can look at the list. Only people with an account can change it.
- The same song is recognised even when it comes from a different video. Live versions, remixes and covers count as different songs. If it guesses wrong, press **Add anyway**.
- Every artist has one colour, every album its own shade of it, and singles are only an outline. Albums are looked up on [MusicBrainz](https://musicbrainz.org) while someone is logged in. Whatever is missing is tried again after every added or removed song, and every few minutes while MusicBrainz isn't answering. The pencil changes a wrong one.
- **Download all as zip** gives you a small downloader that gets every song as an mp3 with [yt-dlp](https://github.com/yt-dlp/yt-dlp).

## Quieter than YouTube allows

YouTube's lowest volume is 1%. The extension in `firefox-extension/` turns the player on this site down as far as you like, to 0.01%. It only works on this site's player and collects nothing. Firefox needs it signed: upload the zip at [addons.mozilla.org](https://addons.mozilla.org/developers/).

## First login

Log in with `admin` / `admin`. You then choose your own username, name and password, and paste two keys:

1. **GitHub key**, so the page can save songs: [create it here](https://github.com/settings/personal-access-tokens/new?name=Holy+Grail+of+Music&description=Lets+the+music+list+save+songs&target_name=nobody769&expires_in=365&contents=write). Under Repository access choose **Only select repositories** and pick only `Holy-grail-of-music`.
2. **YouTube key**, so the page can read names and lengths: [enable YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com), then Credentials, Create credentials, API key.

After that, add your friends in **Settings**. They only need their username and password.

The GitHub key expires after a year. Make a new one and paste it in Settings under **Replace the keys**.

## How it works without a server

The page runs on GitHub Pages. The list and the accounts are two files on the [`data` branch](../../tree/data), and every change is a commit, so anything deleted by mistake can be restored from the history.

The two keys are stored there encrypted, and only a correct password opens them. Things to know:

- The encrypted file is public, so anyone can try to guess passwords on their own computer. Use long ones that you don't use anywhere else.
- Everyone with an account can use the GitHub key, which can change this whole repository. Only give accounts to people you trust.
- Deleting an account stops that login. If you no longer trust the person, also replace the GitHub key in Settings and delete the old one [on GitHub](https://github.com/settings/personal-access-tokens).
- Names and usernames are public.

Forgot the main password? Edit `accounts.json` on the `data` branch so it contains only `[]`. Then `admin` / `admin` works again, and all accounts have to be made again. The songs stay.

YouTube's terms don't allow downloading without permission, and most hits are copyrighted. Keep the zip to yourself.

## Working on the code

There is no build step. Run `python -m http.server` and open <http://localhost:8000>; it uses the real list. Tests: `npm test`, and `pytest tests` for the downloader.
