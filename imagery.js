// Aerial photos for the whole world: official national photos where they are free to use, otherwise satellite images.
// [west, south, east, north], sharpest zoom level, address
const SOURCES = [
  [[8.9, 47.2, 13.9, 50.6], 19, 'https://wmtsod1.bayernwolke.de/wmts/by_dop/smerc/{z}/{x}/{y}'],
  [[9.5, 46.3, 17.2, 49.1], 19, 'https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg'],
  [[3.3, 50.7, 7.3, 53.6], 19, 'https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/{z}/{x}/{y}.jpeg'],
  [[-5.2, 41.3, 9.6, 51.1], 19, 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'],
  [[5.9, 45.8, 10.5, 47.9], 19, 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg'],
  [[-9.4, 35.9, 4.4, 43.9], 19, 'https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'],
  [[-125, 24.4, -66.9, 49.4], 16, 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'],
  [[122.9, 24, 146, 45.6], 18, 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg'],
];
const EMPTY = 2600; // bytes: outside their country these services answer with a blank tile, always smaller than this

export const satelliteKey = () => { try { return localStorage.maptiler || ''; } catch { return ''; } };

async function tile([, max, address], z, x, y, signal) {
  const d = Math.max(0, z - max);
  const r = await fetch(address.replace('{z}', z - d).replace('{x}', x >> d).replace('{y}', y >> d), { signal });
  if (!r.ok) return null;
  const blob = await r.blob();
  if (blob.size < EMPTY) return null;
  if (!d) return blob.arrayBuffer();
  const s = 256 >> d, part = 2 ** d; // deeper than the source goes: enlarge a part of its last level
  return createImageBitmap(blob, (x % part) * s, (y % part) * s, s, s);
}

maplibregl.addProtocol('aerial', async ({ url }, { signal }) => {
  const [z, x, y] = url.split('/').slice(-3).map(Number), n = 2 ** z;
  const lon = (x + .5) / n * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / n))) * 180 / Math.PI;
  const all = SOURCES.filter(([[w, s, e, t]]) => lon > w && lon < e && lat > s && lat < t);
  if (satelliteKey()) all.unshift([null, 20, `https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=${encodeURIComponent(satelliteKey())}`]);
  for (const source of all) {
    try {
      const data = await tile(source, z, x, y, signal);
      if (data) return { data };
    } catch (e) { if (signal.aborted) throw e; }
  }
  return { data: new ArrayBuffer(0) }; // see-through: the satellite layer below shows
});

const paint = { 'raster-brightness-max': .8, 'raster-saturation': -.15 };
export const style = {
  version: 8,
  sources: {
    satellite: { type: 'raster', tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg'], tileSize: 256, maxzoom: 14 },
    aerial: { type: 'raster', tiles: ['aerial://{z}/{x}/{y}'], tileSize: 256, minzoom: 12, maxzoom: 20 },
  },
  layers: [
    { id: 'ground', type: 'background', paint: { 'background-color': '#1b2127' } },
    { id: 'satellite', type: 'raster', source: 'satellite', paint },
    { id: 'aerial', type: 'raster', source: 'aerial', minzoom: 12, paint },
  ],
};
