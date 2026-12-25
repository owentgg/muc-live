# Abfahrt

A travel organizer as a static page: live connections anywhere, flights, trains, hotels and a day-by-day plan. No build step.

- `app.js` map and connections, `itinerary.js` bookings, `imagery.js` aerial photos, `geo.js` and `trips.js` pure logic.
- Bookings are stored only in the visitor's browser, never in this repository.
- Vehicle positions are estimated from the timetable and live delays, not GPS.
- Open `#to=Pasing` or `#to=48.149,11.461` after the address to go straight to connections from your location.
- Test: `node test.mjs`

Data and map credits: see the footer of the page.
Questions or problems: open an issue in this repository.
