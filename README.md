# Santa's AR Hunt

A kids' Christmas treasure hunt PWA. Kids scan QR cards or NFC tags, Santa pops out in AR, and each clue leaves three stars to collect.

Works in Google Chrome on Android phones with NFC, and on Android tablets that can scan QR cards.

## Run locally

Camera, NFC, and install-as-app need HTTPS or localhost.

```bash
python -m http.server 8765
```

Then open [http://127.0.0.1:8765/](http://127.0.0.1:8765/).

## Host on GitHub Pages

1. Push this repository to GitHub.
2. Open **Settings → Pages**.
3. Set **Source** to **Deploy from a branch**.
4. Choose branch `main` and folder `/ (root)`.
5. Open `https://berndtjohannsen.github.io/TiddeliSkattJakt/`.

The hunt uses relative paths, so it works from that project URL.

## How to play

1. Tap **Start the Hunt!** so the browser can unlock camera, NFC, and Santa's voice.
2. Open the discreet gear icon for parent tools: print QR cards, edit the introduction and clues, choose Santa's language and voice, simulate, and reset.
3. Hide the cards and scan them in order.

Parent tools live behind the admin gear. The current version is shown there and on the start screen.

## Version

Edit `version.txt` when you want to change the version number. The hunt reads that file and shows it on the start screen and in Admin.

## Voice language

Parents can change Santa's language and voice in Admin. The defaults live in `js/config.js`:

```js
window.SANTA_HUNT_CONFIG = {
  lang: "en-US",
  voice: "recorded"
};
```

Use a BCP 47 code such as `en-US` or `sv-SE`. Admin lists only languages that the phone actually has a voice for. English stays available because of the recorded Santa clips.

`recorded` keeps the English Santa clips, which are more reliable on some Android phones. Other languages, and any specifically chosen phone voice, use text-to-speech.

## Prompts

Edit `prompts.json`. That is the one place for every spoken line, whether Santa uses a recording or text-to-speech.

```json
"start": {
  "text": "Ho ho ho! Let the hunt begin!",
  "clip": "audio/start.mp3"
}
```

Put the MP3 in `audio/` and point `clip` at it. Leave `clip` out, or set it to `""`, to speak that line with text-to-speech. Admin can still overwrite the spoken text in the browser; recordings stay in `prompts.json`.
