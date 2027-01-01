# Nuvio BDIX + 4KHD

A set of Nuvio plugins for BDIX and web sources, in one list.

Install in Nuvio, under Plugins, with this address:

```
https://raw.githubusercontent.com/RISHAD-HASAN/nuvio-bdix-4khd/main/manifest.json
```

## Included

DhakaFlix, CircleFTP, CinePlex, FlixHub, CTGMovies, Ghuri, BAS PLAY and Discovery Flix, plus 4KHDHub, HDHub4u, MovieLinkBD and UHDMovies. All of them list 1080p and above only; files without a stated quality stay.

## Left out

- RoyalFlix, DFLIX.live and RoarZone use private addresses that only their own networks can reach.
- FTPBD did not answer.

## Changes to the original plugins

- **All BDIX plugins:** results arrive in about 0.5 to 2 seconds. Six of the eight took 6 to 16 seconds before. Nuvio waits for every timer to run out, cancelled ones included, so the request limit now runs in short steps.
- **Discovery Flix 1.1.2:** uses the site's live search, because the old search pages ignore the title for shows and miss some films. File names with an apostrophe are found too.
- **BAS PLAY 1.1.1:** opens the requested episode instead of the first one listed. Titles with an apostrophe match.

Run `npm i --no-save cheerio-without-node-native`, then `node --test tests/plugins.test.cjs` to check the changes.

## Credit

The BDIX plugins were written by mushiii and come from [Nuvio BDIX](https://nuvio-bdix.pages.dev/) 1.8.1. No licence was found there, so all rights stay with the author.

4KHDHub, HDHub4u and MovieLinkBD are the builds from [Nuvio-Scrapper](https://github.com/RISHAD-HASAN/Nuvio-Scrapper). The first two derive from [All-in-One-Nuvio](https://github.com/NuvioPlugin/All-in-One-Nuvio). Its [NOTICE](https://github.com/RISHAD-HASAN/Nuvio-Scrapper/blob/main/NOTICE.md) has the details. Edit them there, not here.

UHDMovies is ported from [All-in-One-Nuvio](https://github.com/NuvioPlugin/All-in-One-Nuvio) and edited here.
