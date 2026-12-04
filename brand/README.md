# Diagrammar brand

The logo, app icons and imagery of Diagrammar, and the spec they come from: [BRAND-SPEC.md](BRAND-SPEC.md)
(fonts, colours, the logo's construction, the landing page, the editor and the diagram theme).

## Logo

The mark, "Elbow", is the smallest diagram Diagrammar draws: a rounded-square node, an orthogonal connector with
the renderer's own 8 px corner radius, and a circle node. The wordmark is "diagrammar" in Geist Regular, outlined to
paths, so no file here needs a font.

| | On light | On dark |
|---|---|---|
| Horizontal lockup | [lockup-horizontal.svg](lockup-horizontal.svg) | [lockup-horizontal-dark.svg](lockup-horizontal-dark.svg) |
| Stacked lockup | [lockup-stacked.svg](lockup-stacked.svg) | [lockup-stacked-dark.svg](lockup-stacked-dark.svg) |
| Mark | [mark.svg](mark.svg) | [mark-dark.svg](mark-dark.svg) |
| App icon (1024, radius 228) | [app-icon.svg](app-icon.svg) | [app-icon-dark.svg](app-icon-dark.svg) |

Also: [lockup-horizontal-on-sky.svg](lockup-horizontal-on-sky.svg) and [mark-on-sky.svg](mark-on-sky.svg) for the
sky gradient, [mark-mono.svg](mark-mono.svg) in one colour, [wordmark.svg](wordmark.svg) alone, and favicons
redrawn for their size: [favicon-32.svg](favicon-32.svg) (the mark at ½) and [favicon-16.svg](favicon-16.svg) (on a
16 px grid; use it below 24 px).

<p>
  <img src="lockup-horizontal.svg" alt="The Diagrammar lockup on light" height="48">
  &nbsp;&nbsp;
  <img src="app-icon.svg" alt="The Diagrammar app icon" height="64">
  <img src="app-icon-dark.svg" alt="The Diagrammar app icon, dark" height="64">
</p>

- **Colours.** Ink `#1A1718`, circle sky `#46A5D8` on light; `#FAFAFA` and `#85C9EE` on dark; `#1A84AE` for the
  circle on the sky gradient.
- **Clear space** on every side: 24/64 of the mark's height. **Minimum size:** the mark 16 px, the lockup 20 px tall.
- Don't recolour the parts, add effects, re-set the wordmark in another font, or put the light lockup on a dark
  background.

PNG exports of every SVG, 512 and 1024 px on the long side, are in [png/](png) (rendered with resvg).

## Imagery and logos

- [img/](img): glossy voxel renders for the landing page (generated; 1536×1024 on `#F8F8F8`).
- [logos/](logos): product and format logos from Iconify's `logos`, `simple-icons`, `devicon` and `lucide` sets, under their
  own licences (the root [NOTICE](../NOTICE) lists each logo's set and license).

## Regenerating

`pnpm --filter @diagrammar/site assets` renders the PNG exports, the site's favicons, app icons, AVIF and WebP images,
icons and Open Graph image from these files (see [apps/site/scripts/make-assets.mjs](../apps/site/scripts/make-assets.mjs)).
A test fails when a source here changed without it.

Fonts are [Geist, Geist Mono and Geist Pixel](https://github.com/vercel/geist-font), SIL Open Font License 1.1.
