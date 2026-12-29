# Nuvio BDIX + 4KHD

Copies of the Nuvio plugins that work on my connection, kept here so they are not lost.

Install in Nuvio, under Plugins, with this address:

```
https://raw.githubusercontent.com/RISHAD-HASAN/nuvio-bdix-4khd/main/manifest.json
```

## Included

DhakaFlix, CircleFTP, CinePlex, FlixHub, CTGMovies, Ghuri, BAS PLAY and Discovery Flix, plus 4KHDHub and HDHub4u.

## Left out

- RoyalFlix, DFLIX.live and RoarZone use private addresses that only their own networks can reach.
- FTPBD did not answer when it was tested on 29 December 2026.

## Changes to the original plugins

- **Discovery Flix 1.1.2:** uses the site's live search, because the old search pages ignore the title for shows and miss some films. File names with an apostrophe are found too.
- **BAS PLAY 1.1.1:** opens the requested episode instead of the first one listed. Titles with an apostrophe match.

The other files are unchanged. Run `node --test` to check the two changes.

## Credit

The BDIX plugins were written by mushiii and come from [Nuvio BDIX](https://nuvio-bdix.pages.dev/) 1.8.1. No licence was found there, so all rights stay with the author.

4KHDHub and HDHub4u are the builds from [Nuvio-Scrapper](https://github.com/RISHAD-HASAN/Nuvio-Scrapper), derived from [All-in-One-Nuvio](https://github.com/NuvioPlugin/All-in-One-Nuvio). Its [NOTICE](https://github.com/RISHAD-HASAN/Nuvio-Scrapper/blob/main/NOTICE.md) has the details. Edit them there, not here.
