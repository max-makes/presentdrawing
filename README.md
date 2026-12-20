# Presentdrawing

PWA-Prototyp für gezeichnete Präsentationen mit KI-Unterstützung auf dem iPad (Apple Pencil).

- Live: https://max-makes.github.io/presentdrawing/
- Anforderungen: [docs/anforderungen.md](docs/anforderungen.md)

## Entwicklung

```bash
npm install
npm run dev       # Entwicklungsserver, im WLAN erreichbar unter http://<PC-IP>:5173
npm run build     # Produktionsbuild nach dist/
npm run preview   # Build lokal ansehen
npm run icons     # App-Icons aus public/icon.svg neu erzeugen
```

Jeder Push auf `main` wird per GitHub Action gebaut und auf GitHub Pages veröffentlicht.

## Sicherheit

Kein API-Schlüssel im Code oder Repository. Der Anthropic-Schlüssel wird nur in den App-Einstellungen eingegeben und lokal auf dem Gerät gespeichert.
