// A fake photo source: a straight street heading north, one "photo" every
// 6 metres. Plugs into MapillaryJS in place of the real Mapillary servers.
import { DataProviderBase, S2GeometryProvider } from 'mapillary-js';
import { renderPano } from './demo-pano.js';

export const DEMO_START_ID = 'demo-2';
const COUNT = 105; // ~624 m so users can test approaching the 500 m exploration boundary
const SPACING = 6; // metres
const METRES_PER_DEGREE = 111320;
const PANO = { w: 1536, h: 768 };

const idOf = (i) => `demo-${i}`;
const indexOf = (id) => Number(id.split('-')[1]);
const lngLatOf = (i) => ({ lng: 0, lat: (i * SPACING) / METRES_PER_DEGREE });
const ids = Array.from({ length: COUNT }, (_, i) => idOf(i));

export const DEMO_VIEWPOINTS = ids
  .filter((_, i) => i % 5 === 2 || i === 0)
  .map((id) => {
    const i = indexOf(id);
    const pt = lngLatOf(i);
    return {
      id,
      lat: pt.lat,
      lng: pt.lng,
      isPano: true,
      sequence: 'demo-seq',
      compassAngle: 0,
    };
  });

function jpegOf(index) {
  const canvas = document.createElement('canvas');
  canvas.width = PANO.w;
  canvas.height = PANO.h;
  const pixels = renderPano(PANO.w, PANO.h, index * SPACING);
  canvas.getContext('2d').putImageData(new ImageData(pixels, PANO.w, PANO.h), 0, 0);
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob.arrayBuffer()), 'image/jpeg', 0.85);
  });
}

export class DemoProvider extends DataProviderBase {
  constructor() {
    super(new S2GeometryProvider(18));
    this.cache = new Map();
  }

  core(i) {
    const g = lngLatOf(i);
    return { id: idOf(i), geometry: g, computed_geometry: g, sequence: { id: 'demo-seq' } };
  }

  spatial(id) {
    const i = indexOf(id);
    return {
      id,
      altitude: 2,
      computed_altitude: 2,
      camera_parameters: [],
      camera_type: 'spherical',
      captured_at: 0,
      compass_angle: 0,
      computed_compass_angle: 0,
      computed_rotation: [Math.PI / 2, 0, 0],
      creator: { id: 'demo', username: 'demo street' },
      owner: { id: null },
      exif_orientation: 1,
      height: PANO.h,
      width: PANO.w,
      mesh: { id, url: 'demo-mesh' },
      cluster: { id: 'demo-cluster', url: 'demo-cluster' },
      thumb: { id, url: `demo-pano:${i}` },
      merge_id: '1',
      atomic_scale: 1,
      quality_score: 1,
    };
  }

  getCoreImages(cellId) {
    const images = ids.map((_, i) => this.core(i))
      .filter((im) => this.geometry.lngLatToCellId(im.geometry) === cellId);
    return Promise.resolve({ cell_id: cellId, images });
  }

  getSpatialImages(imageIds) {
    return Promise.resolve(imageIds.map((id) => ({ node_id: id, node: this.spatial(id) })));
  }

  getImages(imageIds) {
    return Promise.resolve(imageIds.map((id) => ({
      node_id: id,
      node: { ...this.spatial(id), ...this.core(indexOf(id)) },
    })));
  }

  getImageBuffer(url) {
    const i = Number(url.split(':')[1]);
    if (!this.cache.has(i)) this.cache.set(i, jpegOf(i));
    return this.cache.get(i).then((buffer) => buffer.slice(0));
  }

  getMesh() { return Promise.resolve({ faces: [], vertices: [] }); }

  getCluster() {
    return Promise.resolve({ id: 'demo-cluster', points: {}, reference: { lng: 0, lat: 0, alt: 0 } });
  }

  getSequence() { return Promise.resolve({ id: 'demo-seq', image_ids: ids }); }

  // High-detail tiles are not needed for the demo; never answer.
  getImageTiles() { return new Promise(() => {}); }
}
