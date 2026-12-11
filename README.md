# claude-mods

Three Claude Code mods.

| Mod | What it does |
| --- | --- |
| **cache-countdown** | A band above the prompt (and a status line entry) counting down until the prompt cache expires. Yellow under 2 minutes, red under 1, with a toast at 1 minute and when it goes cold. |
| **pending-work-orders** | A queue of work orders. `/wo <text>` adds one, `/wo` lists them, `/wo next` sends the next to Claude, `/wo done <n>`, `/wo up <n>`, `/wo clear`, `/wo auto on` sends the next order whenever a turn ends. Kept per project, across sessions. |
| **image-shrink** | When Claude reads a png/jpg/webp/bmp/tiff larger than 1280 px, it reads a shrunk JPEG copy instead (the original is untouched). `/image-shrink [on\|off\|<max px>\|q <quality>]`. Needs Pillow (`pip install pillow`), ImageMagick or macOS `sips`. |

## Install

Type these at the prompt of a Claude Code terminal session, answer `y` to add the marketplace, then choose the **user** scope so the mods work in every project:

```
/plugin install cache-countdown --marketplace maxxlifemall-netizen/claude-mods
```

```
/plugin install pending-work-orders --marketplace maxxlifemall-netizen/claude-mods
```

```
/plugin install image-shrink --marketplace maxxlifemall-netizen/claude-mods
```
