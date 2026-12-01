# Asset rules (`assets/`)

`assets/` is the source of truth for art. The full art rules are in `assets/STYLE-GUIDE.md`; sizes, ground points and the palette are in `documentation/canon.md` section 8.

## Adding or changing an asset

1. The file name is the canon id in kebab-case (`assets/fauna/harpy-eagle.svg`). A new species or item is added to canon first.
2. Use the exact `viewBox` and ground point for its kind from canon. The renderer positions sprites from those numbers.
3. Use only palette colors (`assets/brand/palette.json`). Get lighter and darker tones by layering with opacity.
4. Light comes from the top-left. Outlines are a darker tone of the same hue, never black. Creatures and items sit on the standard ground shadow.
5. Keep files self-contained: no scripts, external references, embedded images or `<foreignObject>`. Prefix every `id` with the file name.
6. Add the file to the list in `assets/preview.html`, open the page, and check the asset on the demo scene and on both swatches.

## Checking

Every SVG must parse as XML. From the repo root:

```
powershell -NoProfile -Command "Get-ChildItem -Recurse assets -Filter *.svg | ForEach-Object { try { [xml](Get-Content -Raw $_.FullName) | Out-Null } catch { Write-Output ('BAD ' + $_.FullName) } }"
```

No output means every file parsed.

## Not here

Do not put art under `web-app/apps/web/public` by hand; the sync script copies it from `assets/`. Raster exports and texture atlases are build outputs and are not committed.
