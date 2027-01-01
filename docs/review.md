# Interface review

## src/ui/style.css

- [src/ui/style.css:481](../src/ui/style.css#L481) · A long forecast crossed bright roofs at dusk. Revised the shading and line length. The lowest measured contrast for the forecast text increased from 2.14 to 5.05.
- [src/ui/style.css:578](../src/ui/style.css#L578) · Increased the foreground contrast of the apparent temperature.

## src/ui/responsive.css

- [src/ui/responsive.css:12](../src/ui/responsive.css#L12) · A nonzero global transition duration caused intermediate layouts when resizing with reduced motion. Disabled these transitions.
- [src/ui/responsive.css:542](../src/ui/responsive.css#L542) · The apparent temperature crossed the bright skyline on small screens. Added shading behind this text. Minimum contrast increased from 2.47 to 5.48.

- [src/ui/responsive.css:1033](../src/ui/responsive.css#L1033) · On a 320 px Finnish display, the warning triangle beside “Tänään” extended into the next date. It now sits beside the date on the smallest displays.

## Station names and comparisons

- Long names could leave too little room for the favourite star, especially with the Finnish time label. On phones the [long-name layout](../src/ui/responsive.css) now places the update action beside the local date. I checked the seven instrument names in English and Finnish at 15 widths from 320 to 1,120 pixels. The controls stayed separate in all 210 layouts.
- The [station estimate](../src/ui/StationOutlook.tsx) keeps both the unadjusted temperature and the main report visible. It identifies fallback and missing hours, and its CSV includes the measuring site and valid UTC time. Search by station name, FMI number or “FMI”. Choosing a city drops the extra estimate.
- [Comparison charts](../src/ui/Compare.tsx) now centre the first hour label and leave more space between times on small phones. The screen-reader value includes the time and every plotted estimate. The instrument menu and chart are covered by the [keyboard and accessibility tests](../test/interface.mjs).

## Five-day weather and suggested periods

- [src/ui/Overview.tsx:409](../src/ui/Overview.tsx#L409) · A daily icon showing mainly snow could hide short periods of freezing rain. The forecast lists each period, with links to the affected days. The [print view](../src/ui/PrintReport.tsx#L133) flags intermittent events even if the main icon shows snow.
- [src/core/outdoor.ts](../src/core/outdoor.ts) · In a synthetic day with heavy snow in every hour, ranking the least wet period still suggested going outside. The planner and print view now remove heavy snow and heavy rain before ranking the remaining periods. Tests cover gaps, warnings and winter darkness. These are forecast summaries. They cannot establish safe conditions.

## src/ui/Map.tsx

- [src/ui/Map.tsx:430](../src/ui/Map.tsx#L430) and [src/ui/Map.tsx:498](../src/ui/Map.tsx#L498) · Converted both radar navigation controls to links.
- [src/ui/Map.tsx:597](../src/ui/Map.tsx#L597) · Named the time input and retained the localized time announcement.

## Time controls

- [src/ui/Atmosphere.tsx:110](../src/ui/Atmosphere.tsx#L110) · Named the air quality time input.
- [src/ui/Compare.tsx:226](../src/ui/Compare.tsx#L226) · Named the comparison time input.
- [src/ui/History.tsx:124](../src/ui/History.tsx#L124) · Named the observation time input.
- [src/ui/Planning.tsx:154](../src/ui/Planning.tsx#L154) · Named the short-range forecast time input.

## Checks and limits

- [test/interface.mjs](../test/interface.mjs) · Both languages, keyboard controls, zoom and pan alternatives, modal focus, saved places, offline behaviour, missing data and 88 combinations of page, language and viewport.
- [test/contrast.mjs](../test/contrast.mjs) · Run `npm run test:contrast -- --wide` after building to exercise 14 widths at three light levels. The test samples the backdrop at rendered letter positions under a long, synthetic forecast. It ignores text shadows. The numbers cover those sampled combinations in Chromium.
- [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/main/command.md) · Automated checks supplement a visual review. They cannot establish full accessibility, all combinations of Finnish place names, text size and weather, or usability with every assistive technology.

## Choosing the right comparison

- The opening score depends on the selected coordinates. In central Helsinki it is the historical comparison at Kaisaniemi. At one of the seven tested instruments it is that station’s score. Other locations open on the general blend measured across the seven fixed sites. [See the decision in the interface](../src/ui/Provider.tsx).
- The [station table](../src/ui/StationStudy.tsx) can show the general forecast separately, including when a reference was closer. It reserves formal conclusions for the preselected group comparisons. Changing the displayed instrument keeps a single selected row marked with its name and station ID.
- The [interface regression](../test/interface.mjs) opens Tampere Siilinkari, returns to Tampere and checks the new default, the two unadjusted scores and the absence of a local superiority claim. Both screens were inspected at 320 pixels. The full run passed 101 unit tests, 88 responsive combinations and 32 accessibility scans.
