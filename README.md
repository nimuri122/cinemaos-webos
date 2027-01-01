# CinemaOS for LG webOS TV

Community port of [CinemaOS Desktop](https://github.com/cinema-os/CinemaOS-Desktop) for webOS TV 6 and later. GPL v3.

## Install

Build an IPK using the commands below. Open webOS Dev Manager, choose your TV, then **Apps → Install** and pick the IPK in `build/`. It uses the same app ID as 0.3.0 and 0.1.1 to preserve your library and history.

## Playback sources

Use **Settings → Stream sources** to turn each service on or off. With default settings, Play sends a title or episode ID to [WebStreamr Masoko](https://mc.masoko.net/configure) and DesiFlix. 4Movies is experimental and off by default. Some of its links expire or fail. A previous choice to disable all built-in services is respected. Each contacted provider can see your IP address. Use sources you have permission to access.

Choose **Quality → Check 111477** during playback or **Sources → Check 111477** before playback. Turn off **Settings → Autoplay** to pick a source first. The built-in 111477 search uses the [service's own proxy links](https://st.111477.xyz/configure). Custom 111477 manifests from older versions use the same two-link setting. Other Stremio-compatible HTTP add-ons can be connected in **Settings → Stream add-on**. **Settings → Open video URL** accepts direct HTTP video and HLS links.

The app asks for up to two 111477 links in one manual search. It caches matches in memory for five minutes and spaces new searches and playback starts by a minute each. It estimates the link budget locally and saves wait times across restarts. A readable HTTP 429 or a provider quota warning triggers a countdown. A search without a readable retry time after a quota warning waits five minutes. Choose another source or select **Try again** once the wait ends. There is no automatic retry for this service. TV media requests and use from other devices on your network can still cause throttling.

Quality badges describe what the source advertises in its metadata, filename or HLS playlist. A format can be present without a badge if the source omits those details. TV, receiver and audio output compatibility vary. If a link has a black screen or no sound, try an H.264 MP4 or HLS source.

## PenguPlay

Sign in on [pengu.uk](https://pengu.uk/), choose providers, audio and quality filters, save, then select **Copy Addon URL**. On the TV open **Settings → Stream sources → PenguPlay**, paste the personal URL and select **Connect PenguPlay**. Do not share that URL. It includes your credentials. The app masks it in the editor and stores it in the TV's local settings. **Turn off** pauses lookups and **Disconnect** deletes the link.

One PenguPlay lookup uses the providers selected in your account. The source list displays a provider name when the result identifies it. The player accepts browser-compatible HTTP media and HLS. It filters out recognized P2P, torrent and debrid entries, external players and links requiring custom headers. Disable Autoplay to choose a stream before playback.

## Seeking on 111477

Focus the timeline. Tap Left or Right for ten seconds or hold to move farther. The preview moves immediately. Nearby taps trigger one jump when you stop. If the video returns to the previous time, the player can correct it once on the same stream when the TV reports that position is seekable. It won't fetch another 111477 link. If the source cannot seek there, choose a different link under **Quality**.

## Automatic updates

Versions 0.3.0 and later check the [signed feed](https://raw.githubusercontent.com/nimuri122/cinemaos-webos/main/update.json) four seconds after startup. Leave the app open until the download finishes. The update takes effect at the next full launch. To apply it immediately, open **Settings → App updates**, wait for **Restart to update**, then press OK. Returning from standby can resume the same app session.

## Testing

This build is a sideload test candidate. Test on a real LG TV before distribution, including an upgrade over 0.3.0, resume after a cold restart, remote focus, source selection, captions, audio output, seeking, slow connections and update rollback. Confirm distribution rights and review the LG CLI dependency audit. Automated browser tests mock all provider and update responses.

## Publishing signed updates

Only run this from a clean, configured release checkout when you intend to publish. Commit your changes on main first. The release script tests the local checkout and pushes a signed release to the configured public feed. A plain source commit does not change installed apps.

```sh
npm run release
```

This runs the tests, raises the version, signs `update.json` and pushes it to GitHub. TVs download it a few seconds after the app starts and switch to it on the next start, or straight away from **Settings → App updates**. An update that fails to start is undone.

Signing runs locally. Keep the private key backed up outside Git. Only the matching public key belongs in this project. Losing the signing key requires a new package install.

A new package (`npm run package`) is only needed when the updater, `index.html`, app info, fonts or hls.js change. The release script checks the oldest supported installer in `scripts/ota-base.json`. Keep that baseline until you intentionally move to a new shell number.

## Build

```sh
npm ci
npm test
npm run package
```

Tests need Google Chrome and ffmpeg. `src/main.js` holds the screens, `src/taste.js` the recommendations, `src/catalog.js` the catalogs, `src/providers.js` the service configuration and request limits, `src/formats.js` the badges, `src/player.js` the player, `src/subtitles.js` subtitle matching and `src/boot.js` the updater.
