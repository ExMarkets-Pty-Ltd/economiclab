# EconomicLab Design System

This document defines the EconomicLab public site's visual language. Shared legacy components remain in `assets/css/style.css`; the financial-market layout, navigation and responsive terminal components are in `assets/css/terminal.css`.

## 1. Color Palette

The fixed light palette is sampled from Forex Factory's public interface and uses compact blue navigation, pale grey-blue page backgrounds, white table surfaces, and restrained market-movement colors.

- Page background: `#CCD3D8`
- Main surface: `#F4F6F9`
- Header shell: `#E6E8ED`
- Navigation: `#37548A`
- Navigation gradient end: `#304978`
- Logo section gradient end: `#283E66`
- Navigation text: `#DDE4EC`
- Navigation tabs: `#5170AA`
- Secondary navigation: `#314366`
- Footer: `#4E5262`
- Footer text: `#B2B4B8`
- Primary text: `#000000`
- Muted text: `#697C91`
- Border and table grid: `#D5D9E2`
- Links: `#0E5094`
- Link hover: `#9A430F`
- Selected navigation: `#39AD39`
- Header trim and logo angle: `#39AD39`
- Buttons: `#314366` (hover: `#425A88`)
- Positive movement: `#009900`
- Negative movement: `#CC0000`
- High-impact events: `#FB0000`
- Medium-impact events: `#F99837`
- Low-impact events: `#F8E22D`
- Font stack: `Verdana, Helvetica, sans-serif`

The public website is fixed to a light theme. Do not add theme toggles, dark-mode selectors, or system-preference color switching.

## 2. Typography

### Font stacks
- Sans-serif: `var(--font-sans)`
- Mono: `var(--font-mono)`

### Text sizes
- Use compact 0.75–0.9rem text for navigation, table values and market metadata.
- Use 1–1.5rem for section headings and page titles.
- Reserve larger display text for occasional editorial features, not market data.

### Typography principles
- Use strong, clean headings for market sections.
- Use muted text for metadata, labels, and secondary information.
- Keep line length optimized with the container width.

## 3. Spacing Scale

- `--space-0`: 0
- `--space-1`: 0.25rem
- `--space-2`: 0.5rem
- `--space-3`: 0.75rem
- `--space-4`: 1rem
- `--space-5`: 1.5rem
- `--space-6`: 2rem
- `--space-7`: 2.5rem
- `--space-8`: 3rem
- `--space-9`: 4rem

Use the spacing scale consistently. Keep market tables and information panels compact, with enough separation to scan without creating large empty areas.

## 4. Grid System

### Public-site classes
- `.terminal-container` — centers content and limits its width.
- `.terminal-home-grid` — desktop multi-column homepage layout.
- `.terminal-columns` — responsive columns for section pages.
- `.terminal-panel` and `.terminal-card` — compact information surfaces.

### Layout patterns
- Prioritize readable information density over oversized hero sections.
- Stack columns in a clear reading order on mobile.
- Keep wide tables in horizontally scrollable wrappers on small screens.

## 5. Border Radius

- `--radius-sm`: 0.15rem
- `--radius-md`: 0.2rem
- `--radius-lg`: 0.3rem
- `--radius-pill`: 999px

Use restrained, small-radius corners only where existing shared components require them. The terminal layout favors square edges, subtle borders and minimal shadow.

## 6. Shadows

- `--shadow-xs`: 0 1px 2px rgba(0, 0, 0, 0.08)
- `--shadow-sm`: 0 4px 12px rgba(0, 0, 0, 0.10)
- `--shadow-md`: 0 12px 30px rgba(0, 0, 0, 0.14)
- `--shadow-lg`: 0 24px 48px rgba(0, 0, 0, 0.18)

Use subtle shadows for depth. Reserve heavier shadows for floating panels and callouts.

## 7. Buttons

### Classes
- `.btn` — base button style
- `.btn--primary` — main action
- `.btn--secondary` — secondary action
- `.btn--ghost` — low-emphasis action
- `.btn--success` — positive state
- `.btn--danger` — destructive state
- `.btn--small` — compact variant

### Example markup

```html
<button class="btn btn--primary">Primary action</button>
<button class="btn btn--secondary">Secondary action</button>
<button class="btn btn--ghost">Ghost action</button>
```

## 8. Cards

### Public-site surfaces
- `.terminal-panel` — bordered market-data or information panel.
- `.terminal-card` — compact source, editorial or education item.
- `.table-responsive` and `.table-shell` — scrollable table containers.

### Example markup

```html
<article class="terminal-panel">
  <h2>Market insight</h2>
  <p>Use attributed editorial content and show its publication date.</p>
</article>
```

## 9. Icons

Icons are treated as compact interface indicators.

### Icon classes
- `.icon` — base icon container
- `.icon--muted` — lower emphasis icon

### Example markup

```html
<span class="icon" data-icon="🔍"></span>
<span class="icon icon--muted" data-icon="📈"></span>
```

## 10. Navigation styles

### Navigation structure
- `.site-nav` — sticky two-row masthead and navigation.
- `.site-nav__brand` — EconomicLab wordmark.
- `.site-nav__links` — primary public-site sections.
- `.site-nav__actions` — search and account links.
- `.site-nav__toggle` — compact-screen menu control.

### Example markup

```html
<nav class="site-nav">
  <div class="site-nav__brand">EconomicLab</div>
  <ul class="site-nav__links">
    <li><a href="/news" class="site-nav__link">News</a></li>
    <li><a href="/market-data" class="site-nav__link">Market Data</a></li>
    <li><a href="/analysis" class="site-nav__link">Analysis</a></li>
  </ul>
  <div class="site-nav__actions">
    <button class="btn" type="button">Search</button>
  </div>
</nav>
```

## 11. Tables

Use semantic tables with compact rows and clear numeric alignment. `.terminal-table-wrap` keeps wide tables usable on mobile; do not imply bid/ask or other fields that the active data source does not provide.

### Example markup

```html
<table class="table table--zebra">
  <thead>
    <tr>
      <th>Market</th>
      <th>Price</th>
      <th>Change</th>
      <th>Status</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>Equities</td>
      <td>$1,279</td>
      <td>+1.4%</td>
      <td><span class="table__status">Bullish</span></td>
    </tr>
  </tbody>
</table>
```

## 12. Charts and embeds

Use configured provider embeds for charts and market events; retain clear provider attribution and disclosure.

### Chart classes
- `.chart-card` — placeholder container
- `.chart-card__title` — title text
- `.chart-card__note` — supporting note

### Example markup

```html
<section class="chart-card">
  <div>
    <h3 class="chart-card__title">Chart placeholder</h3>
    <p class="chart-card__note">Visualizations appear here in the next phase.</p>
  </div>
</section>
```

## 13. Utility classes

- `.text-brand` — brand-colored text
- `.text-muted` — muted text
- `.text-uppercase` — uppercase with letter spacing
- `.shadow--sm`, `.shadow--md`, `.shadow--lg` — shadow utilities
- `.radius--small`, `.radius--medium`, `.radius--large`, `.radius--pill` — radius utilities

## 14. Implementation notes

- The design language is a light-first financial-market terminal with high contrast, compact typography and restrained surfaces.
- Use consistent spacing, color roles, and component classes across pages.
- Keep interaction states visible through hover, focus, and active styles.
- Keep EconomicLab branding distinct from the reference; do not copy its assets or imply missing data sources are connected.
