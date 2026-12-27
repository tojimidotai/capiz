# Vendored third-party libraries

These files are committed copies of npm packages used by the web page at
runtime. There is no bundler and nothing is fetched at build time, so they are kept here.

| File | Package | Version | License |
|------|---------|---------|---------|
| `purify.es.mjs` | [DOMPurify](https://github.com/cure53/DOMPurify) | 3.5.2 | Apache-2.0 OR MPL-2.0 |
| `highlight-core.mjs`, `highlight-*.mjs` | [highlight.js](https://github.com/highlightjs/highlight.js) | 11.12.0 | BSD-3-Clause |
| `blobatar-2.0.0.js` | blobatar | 2.0.0 | see `blobatar-2.0.0.LICENSE` |

The highlight.js license text is included as `highlight.js.LICENSE`. The
vendored language set is intentionally limited to common chat/code-review
formats; the extension's `scripts/vendor-security-libs.mjs` sets it.

## Updating

`purify.es.mjs` is `dist/purify.es.mjs` of the npm package `dompurify`, unchanged. The other files are copied unchanged from the
Hermes Browser Extension, whose `scripts/vendor-security-libs.mjs` builds them from npm. After replacing one, update
`Capiz/Resources/vendor.sha256` and the versions above, and for DOMPurify also the first line of `purify-APACHE-2.0.LICENSE` and the
row in `LICENSES.md`.

## Capiz (security round, 2026-12-22)

- DOMPurify is newer than the extension's: 3.5.2 since 2026-12-26, because 3.4.17 has security advisories (GHSA-hrxw-jjj6-2g2j,
  GHSA-qm7q-q8h9-jg8q; both in an option that Capiz does not use). The package was checked against the sha512 integrity of the npm registry.
- The other files are byte-identical to the ones in the extension, whose lockfile pins highlight.js 11.12.0 with sha512 integrity.
- `Capiz/Resources/vendor.sha256` holds the SHA-256 of every file here except this one; `build.sh` refuses to build when one
  differs or when there is a file that is not in the list. Update that list together with any vendored file.
- Markdown is sanitised with Capiz's own strict DOMPurify profile (`lib/sanitizer.mjs` `sanitizeMarkdownHtml`: no
  style/id/name, no forms/media/frames/SVG outside Vivid charts, data-* by name, href only http(s)/mailto, img src only
  data:image or blob:), not with DOMPurify's defaults. App-built markup still uses `sanitizeHtml` (defaults + target).
