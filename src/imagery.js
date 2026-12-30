// The only file that calls the Mapillary web API.
import { pickImage } from './geo.js';

export async function findImageNear(token, { lat, lng }) {
  const d = 0.001; // about 100 m
  const url = new URL('https://graph.mapillary.com/images');
  url.search = new URLSearchParams({
    access_token: token,
    fields: 'id,is_pano,computed_geometry',
    bbox: [lng - d, lat - d, lng + d, lat + d].join(','),
    limit: '200',
  });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Mapillary said ${res.status}. Check your token.`);
  const image = pickImage((await res.json()).data ?? [], { lat, lng });
  if (!image) throw new Error('No photos within about 100 m. Try another spot.');
  return image.id;
}
