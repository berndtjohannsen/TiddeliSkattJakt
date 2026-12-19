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

1. Tap **Start the Hunt!** so the browser can unlock camera, NFC, and speech.
2. Print QR cards from the printer button, or write NFC tags with `1`, `2`, `3`, `finale`, or a URL such as `?clue=1`.
3. Hide the cards and scan them in order.
4. Use **Simulate** to try clues without printed cards.

Parent tools: clue editor, **Reset Hunt**, and printable QR cards.
