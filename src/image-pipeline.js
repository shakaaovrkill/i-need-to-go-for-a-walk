// Source-Image Pipeline & Adaptive Preprocessing (browser + pure Node-testable helpers).
//
// Strictly separates image representations so OCR, VLM, object detection, and visual
// reasoning NEVER accidentally share a degraded, crushed, or mis-scaled viewport grab:
//   - original        : Highest-resolution Mapillary source photo (when CORS-readable)
//   - display         : Live WebGL viewport canvas (with explicit DPR tracking)
//   - selectionCrop   : Unmodified RGB crop matching the user's exact selection
//   - contextCrop     : Expanded RGB crop including surrounding signage/campaign context
//   - textCrop        : Resolution-optimized RGB crop for scene-text OCR (PaddleOCR / Tesseract)
//   - objectCrop      : Slightly padded RGB crop preserving full object silhouette/rear cues
//   - enhancedCrop    : Adaptively preprocessed variant (only applied as an EXTRA pass, never replaces color!)
//
// Handles both equirectangular 360° panoramas (including seam wraparound across x=0/1!)
// and perspective flat images, strictly accounting for devicePixelRatio and aspect ratio.
import { computePaletteSignature } from './context-graph.js';

/** Pure helper: choose the sharper source between native high-res Mapillary image and viewport canvas. */
export function selectBestImageSource({
  highResAvailable = false,
  highResWidth = 0,
  highResHeight = 0,
  viewportCanvasWidth = 0,
  viewportCanvasHeight = 0,
  selectionBasicBbox = null,
  selectionScreenBbox = null,
  isPano = false,
} = {}) {
  const vpW = Math.max(0, Number(viewportCanvasWidth) || 0);
  const vpH = Math.max(0, Number(viewportCanvasHeight) || 0);
  const hrW = Math.max(0, Number(highResWidth) || 0);
  const hrH = Math.max(0, Number(highResHeight) || 0);

  if (!highResAvailable || hrW < 100 || hrH < 100) {
    return {
      sourceKind: vpW > 0 && vpH > 0 ? 'display' : 'none',
      reason: highResAvailable ? 'High-res dimensions unavailable' : 'No high-res Mapillary source loaded',
      estimatedCropPixels: selectionScreenBbox
        ? Math.round(selectionScreenBbox.width * selectionScreenBbox.height)
        : 0,
      usedHighRes: false,
    };
  }

  // Estimate native pixel width/height inside the user's selection for both sources.
  let hrCropW = 0;
  let hrCropH = 0;
  if (selectionBasicBbox) {
    const spanX = selectionBasicBbox.wrapsSeam
      ? (1 - selectionBasicBbox.minX) + selectionBasicBbox.maxX
      : Math.max(0.005, selectionBasicBbox.maxX - selectionBasicBbox.minX);
    const spanY = Math.max(0.005, selectionBasicBbox.maxY - selectionBasicBbox.minY);
    hrCropW = spanX * hrW;
    hrCropH = spanY * hrH;
  } else if (selectionScreenBbox && vpW > 0 && vpH > 0) {
    hrCropW = (selectionScreenBbox.width / vpW) * hrW;
    hrCropH = (selectionScreenBbox.height / vpH) * hrH;
  }

  const vpCropW = selectionScreenBbox ? Math.max(1, selectionScreenBbox.width) : vpW;
  const vpCropH = selectionScreenBbox ? Math.max(1, selectionScreenBbox.height) : vpH;
  const hrPixels = hrCropW * hrCropH;
  const vpPixels = vpCropW * vpCropH;

  // For flat images, prefer original high-res whenever it matches or beats ~85% of viewport pixels.
  // For 360° panoramas, equirectangular crops carry native un-rendered detail when sufficiently dense;
  // prefer high-res if it gives >= 90% of viewport pixel density (and always if viewport canvas is unavailable).
  const hasViewport = vpW > 0 && vpH > 0;
  const threshold = isPano ? 0.85 : 0.8;
  const preferHighRes = !hasViewport || (hrPixels >= vpPixels * threshold && hrCropW >= 48 && hrCropH >= 24);

  return {
    sourceKind: preferHighRes ? 'original' : 'display',
    usedHighRes: preferHighRes,
    reason: preferHighRes
      ? `Native Mapillary photo (${hrW}×${hrH}) provides ~${Math.round(hrCropW)}×${Math.round(hrCropH)}px inside selection.`
      : `Live viewport (${vpW}×${vpH}) provides sharper local projection (~${Math.round(vpCropW)}×${Math.round(vpCropH)}px vs ~${Math.round(hrCropW)}×${Math.round(hrCropH)}px in pano strip).`,
    highResCropEst: { width: Math.round(hrCropW), height: Math.round(hrCropH) },
    viewportCropEst: { width: Math.round(vpCropW), height: Math.round(vpCropH) },
  };
}

/**
 * Pure helper: compute exact source pixel rectangle on a DPR-scaled viewport canvas.
 * Fixes subtle clipping bugs when `devicePixelRatio > 1` or CSS dimensions differ from backing store.
 */
export function computeViewportCropRect(screenBbox, {
  cssWidth = 1280,
  cssHeight = 720,
  backingWidth = 1280,
  backingHeight = 720,
  padPx = 0,
} = {}) {
  if (!screenBbox) return null;
  const cw = Math.max(1, Number(cssWidth) || 1);
  const ch = Math.max(1, Number(cssHeight) || 1);
  const bw = Math.max(1, Number(backingWidth) || 1);
  const bh = Math.max(1, Number(backingHeight) || 1);
  const sxScale = bw / cw;
  const syScale = bh / ch;

  const minX = Math.max(0, screenBbox.minX - padPx);
  const minY = Math.max(0, screenBbox.minY - padPx);
  const maxX = Math.min(cw, screenBbox.maxX + padPx);
  const maxY = Math.min(ch, screenBbox.maxY + padPx);

  const sx = Math.max(0, Math.floor(minX * sxScale));
  const sy = Math.max(0, Math.floor(minY * syScale));
  const sw = Math.max(1, Math.min(bw - sx, Math.ceil((maxX - minX) * sxScale)));
  const sh = Math.max(1, Math.min(bh - sy, Math.ceil((maxY - minY) * syScale)));
  return { sx, sy, sw, sh, dprX: sxScale, dprY: syScale };
}

/**
 * Pure helper: compute equirectangular or basic normalized crop segments.
 * Properly handles horizontal 0/1 seam wraparound by returning 2 stitched horizontal segments!
 */
export function computeEquirectangularCropSegments(basicBbox, imgWidth, imgHeight, { padNormX = 0, padNormY = 0 } = {}) {
  if (!basicBbox || !imgWidth || !imgHeight) return null;
  const w = Math.max(1, Math.round(imgWidth));
  const h = Math.max(1, Math.round(imgHeight));

  const y1 = Math.max(0, Math.min(1, basicBbox.minY - padNormY));
  const y2 = Math.max(y1 + 0.004, Math.min(1, basicBbox.maxY + padNormY));
  const sy = Math.max(0, Math.floor(y1 * h));
  const sh = Math.max(4, Math.min(h - sy, Math.ceil((y2 - y1) * h)));

  if (!basicBbox.wrapsSeam) {
    const x1 = Math.max(0, Math.min(1, basicBbox.minX - padNormX));
    const x2 = Math.max(x1 + 0.004, Math.min(1, basicBbox.maxX + padNormX));
    const sx = Math.max(0, Math.floor(x1 * w));
    const sw = Math.max(4, Math.min(w - sx, Math.ceil((x2 - x1) * w)));
    return { totalWidth: sw, totalHeight: sh, wrapsSeam: false, segments: [{ sx, sy, sw, sh, dx: 0 }] };
  }

  // Seam wrap case: [minX - pad .. 1.0] followed seamlessly by [0 .. maxX + pad].
  const leftStart = Math.max(0, Math.min(0.999, basicBbox.minX - padNormX));
  const rightEnd = Math.max(0.001, Math.min(1, basicBbox.maxX + padNormX));
  const sx1 = Math.floor(leftStart * w);
  const sw1 = Math.max(2, w - sx1);
  const sw2 = Math.max(2, Math.min(w, Math.ceil(rightEnd * w)));
  return {
    totalWidth: sw1 + sw2,
    totalHeight: sh,
    wrapsSeam: true,
    segments: [
      { sx: sx1, sy, sw: sw1, sh, dx: 0 },
      { sx: 0, sy, sw: sw2, sh, dx: sw1 },
    ],
  };
}

/**
 * Pure helper: inspect RGBA image statistics and recommend adaptive OCR preprocessing modes.
 * Detects dark glowing LED billboards (e.g., Times Square digital ads), low-contrast faded signs,
 * and bright chromatic banners so we NEVER crush readable colored letters with blind grayscale stretching!
 */
export function recommendPreprocessingProfile(rgbaBytes, width = 0, height = 0) {
  if (!rgbaBytes || rgbaBytes.length < 16 || width < 4 || height < 4) {
    return {
      isDarkBackground: false,
      isHighChroma: false,
      isLowContrast: false,
      meanLum: 128,
      contrastSpread: 0,
      recommendedModes: ['original-color', 'contrast-stretch'],
    };
  }

  const totalPixels = Math.floor(rgbaBytes.length / 4);
  const stride = Math.max(1, Math.floor(totalPixels / 1500));
  let sumLum = 0;
  let darkCount = 0;
  let brightCount = 0;
  let chromaCount = 0;
  let samples = 0;
  let minLum = 255;
  let maxLum = 0;

  for (let p = 0; p < totalPixels; p += stride) {
    const i = p * 4;
    const r = rgbaBytes[i];
    const g = rgbaBytes[i + 1];
    const b = rgbaBytes[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    sumLum += lum;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
    if (lum < 85) darkCount += 1;
    if (lum > 185) brightCount += 1;
    if (Math.max(r, g, b) - Math.min(r, g, b) > 42) chromaCount += 1;
    samples += 1;
  }

  const meanLum = sumLum / Math.max(1, samples);
  const darkRatio = darkCount / Math.max(1, samples);
  const brightRatio = brightCount / Math.max(1, samples);
  const chromaRatio = chromaCount / Math.max(1, samples);
  const contrastSpread = Math.round(maxLum - minLum);

  const isDarkBackground = darkRatio >= 0.52 || (meanLum < 92 && brightRatio >= 0.08);
  const isHighChroma = chromaRatio >= 0.25;
  const isLowContrast = contrastSpread < 95;

  // ALWAYS try unmodified color first! Add targeted enhancement modes based on scene characteristics.
  const recommendedModes = ['original-color'];
  if (isDarkBackground) recommendedModes.push('invert-grayscale');
  if (isLowContrast || !isHighChroma) recommendedModes.push('contrast-stretch');
  recommendedModes.push('sharpen-upscale');
  if (isLowContrast || isDarkBackground) recommendedModes.push('adaptive-threshold');
  recommendedModes.push('inner-trim');

  return {
    isDarkBackground,
    isHighChroma,
    isLowContrast,
    meanLum: Math.round(meanLum),
    darkRatio: Math.round(darkRatio * 100) / 100,
    chromaRatio: Math.round(chromaRatio * 100) / 100,
    contrastSpread,
    recommendedModes,
  };
}

/** Pure helper: derive restrained colour/logo cues from palette (never claims unverified brand match). */
export function analyzeColorLogoHints(palette) {
  if (!palette?.sampleCount) return { dominantColor: null, tone: 'neutral', isHighChroma: false, visualCue: null };
  const isHighChroma = palette.chromaRatio >= 0.22;
  const darkRatio = palette.lumBins?.[0] ?? 0;
  const brightRatio = palette.lumBins?.[2] ?? 0;
  const tone = darkRatio > 0.55 ? 'dark' : (brightRatio > 0.55 ? 'light' : 'balanced');
  const hueBins = palette.hueBins ?? [];
  const maxHueIdx = hueBins.indexOf(Math.max(...hueBins));
  const HUE_NAMES = ['red', 'red-orange', 'amber', 'yellow', 'yellow-green', 'green', 'teal', 'cyan', 'blue', 'indigo', 'violet', 'magenta'];
  const dominantHueName = isHighChroma && maxHueIdx >= 0 ? HUE_NAMES[maxHueIdx] : null;
  return {
    dominantColor: palette.dominantColor || null,
    dominantHueName,
    tone,
    isHighChroma,
    visualCue: dominantHueName ? `Prominent ${dominantHueName} ${tone}-tone palette` : null,
  };
}

/** Slice a clean unmodified RGB crop from an HTMLImageElement using equirectangular basic coordinates (handles seam wrap). */
export function sliceEquirectangularRegion(img, basicBbox, {
  padNormX = 0,
  padNormY = 0,
  scale = 1,
  maxDim = 1600,
} = {}) {
  if (!img || !basicBbox || typeof document === 'undefined') return null;
  try {
    const srcW = img.naturalWidth || img.width || 0;
    const srcH = img.naturalHeight || img.height || 0;
    const plan = computeEquirectangularCropSegments(basicBbox, srcW, srcH, { padNormX, padNormY });
    if (!plan) return null;

    const rawW = plan.totalWidth * scale;
    const rawH = plan.totalHeight * scale;
    const clamp = Math.max(rawW, rawH) > maxDim ? maxDim / Math.max(rawW, rawH) : 1;
    const outW = Math.max(16, Math.round(rawW * clamp));
    const outH = Math.max(16, Math.round(rawH * clamp));
    const outScaleX = outW / Math.max(1, plan.totalWidth);

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    for (const seg of plan.segments) {
      const dx = Math.floor(seg.dx * outScaleX);
      const dw = Math.max(1, Math.ceil(seg.sw * outScaleX));
      ctx.drawImage(img, seg.sx, seg.sy, seg.sw, seg.sh, dx, 0, dw, outH);
    }
    // Probe readability early.
    ctx.getImageData(0, 0, 1, 1);
    return out;
  } catch {
    return null;
  }
}

/** Slice a DPR-aware unmodified RGB crop from a live display canvas or flat high-res image. */
export function sliceDisplayRegion(source, screenBbox, {
  padPx = 0,
  scale = 1,
  maxDim = 1600,
  logicalWidth = null,
  logicalHeight = null,
} = {}) {
  if (!source || !screenBbox || typeof document === 'undefined') return null;
  try {
    const bw = source.naturalWidth || source.width || 1;
    const bh = source.naturalHeight || source.height || 1;
    const rect = source.getBoundingClientRect?.() ?? { width: 0, height: 0 };
    const cw = logicalWidth || rect.width || bw;
    const ch = logicalHeight || rect.height || bh;
    const r = computeViewportCropRect(screenBbox, {
      cssWidth: cw,
      cssHeight: ch,
      backingWidth: bw,
      backingHeight: bh,
      padPx,
    });
    if (!r) return null;

    const rawW = r.sw * scale;
    const rawH = r.sh * scale;
    const clamp = Math.max(rawW, rawH) > maxDim ? maxDim / Math.max(rawW, rawH) : 1;
    const outW = Math.max(16, Math.round(rawW * clamp));
    const outH = Math.max(16, Math.round(rawH * clamp));

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, r.sx, r.sy, r.sw, r.sh, 0, 0, outW, outH);
    ctx.getImageData(0, 0, 1, 1);
    return out;
  } catch {
    return null;
  }
}

/** Invert grayscale luminance (helps white/neon text on black Times Square billboards). */
export function invertLuminanceForOcr(imageData) {
  const d = imageData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    const inv = 255 - lum;
    d[i] = inv;
    d[i + 1] = inv;
    d[i + 2] = inv;
  }
  return imageData;
}

/** Check if a canvas crop is blank or uniform (e.g., WebGL canvas with preserveDrawingBuffer: false). */
export function isCanvasBlankOrUniform(canvas) {
  if (!canvas || !canvas.width || !canvas.height) return true;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const w = canvas.width;
    const h = canvas.height;
    const data = ctx.getImageData(0, 0, w, h).data;
    const total = Math.floor(data.length / 4);
    const stride = Math.max(1, Math.floor(total / 96));
    let anyOpaque = false;
    let minLum = 255;
    let maxLum = 0;
    for (let p = 0; p < total; p += stride) {
      const i = p * 4;
      if (data[i + 3] > 8) anyOpaque = true;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
      if (anyOpaque && maxLum - minLum >= 4) return false;
    }
    return true;
  } catch {
    return true;
  }
}

/** Build the separated image-crop bundle for a selection without altering the original photograph. */
export function buildImageRepresentationBundle({
  selection = null,
  sourceCanvas = null,
  highResImg = null,
  regions = null,
  viewportWidth = 1280,
  viewportHeight = 720,
} = {}) {
  let choice = selectBestImageSource({
    highResAvailable: Boolean(highResImg),
    highResWidth: highResImg?.naturalWidth || highResImg?.width || 0,
    highResHeight: highResImg?.naturalHeight || highResImg?.height || 0,
    viewportCanvasWidth: sourceCanvas?.width || 0,
    viewportCanvasHeight: sourceCanvas?.height || 0,
    selectionBasicBbox: selection?.basicBbox ?? null,
    selectionScreenBbox: selection?.screenBbox ?? null,
    isPano: Boolean(selection?.isPano),
  });

  const disposables = [];
  const register = (c) => { if (c) disposables.push(c); return c; };
  const releaseAll = () => {
    for (const c of disposables) {
      c.width = 0;
      c.height = 0;
    }
    disposables.length = 0;
  };

  let selectionCrop = null;
  let contextCrop = null;
  let textCrop = null;
  let objectCrop = null;
  let usedHighRes = false;

  const trySliceHighRes = (basicBbox, padX, padY, opts) => {
    if (!highResImg || !basicBbox) return null;
    if (selection?.isPano) {
      return sliceEquirectangularRegion(highResImg, basicBbox, { padNormX: padX, padNormY: padY, ...opts });
    }
    const padBox = {
      minX: Math.max(0, basicBbox.minX - padX),
      minY: Math.max(0, basicBbox.minY - padY),
      maxX: Math.min(1, basicBbox.maxX + padX),
      maxY: Math.min(1, basicBbox.maxY + padY),
    };
    const pxBox = {
      minX: padBox.minX * (highResImg.naturalWidth || 1),
      minY: padBox.minY * (highResImg.naturalHeight || 1),
      maxX: padBox.maxX * (highResImg.naturalWidth || 1),
      maxY: padBox.maxY * (highResImg.naturalHeight || 1),
    };
    pxBox.width = Math.max(8, pxBox.maxX - pxBox.minX);
    pxBox.height = Math.max(8, pxBox.maxY - pxBox.minY);
    return sliceDisplayRegion(highResImg, pxBox, {
      logicalWidth: highResImg.naturalWidth,
      logicalHeight: highResImg.naturalHeight,
      ...opts,
    });
  };

  const populateHighResCrops = () => {
    if (!selection?.basicBbox || !highResImg) return false;
    const sel = register(trySliceHighRes(selection.basicBbox, 0, 0, { scale: 1.5, maxDim: 1600 }));
    if (!sel || isCanvasBlankOrUniform(sel)) return false;
    selectionCrop = sel;
    usedHighRes = true;
    textCrop = register(trySliceHighRes(selection.basicBbox, 0.004, 0.006, { scale: 2.25, maxDim: 1800 })) || selectionCrop;
    objectCrop = register(trySliceHighRes(selection.basicBbox, 0.015, 0.02, { scale: 1.25, maxDim: 1400 })) || selectionCrop;
    contextCrop = register(trySliceHighRes(selection.basicBbox, 0.045, 0.06, { scale: 1.0, maxDim: 1600 }));
    return true;
  };

  const populateDisplayCrops = () => {
    if (!sourceCanvas || !regions?.core) return false;
    const coreW = regions.core.width;
    const sel = register(sliceDisplayRegion(sourceCanvas, regions.core, {
      logicalWidth: viewportWidth,
      logicalHeight: viewportHeight,
      scale: coreW < 280 ? 2.0 : 1.25,
      maxDim: 1600,
    }));
    if (!sel || isCanvasBlankOrUniform(sel)) return false;
    selectionCrop = sel;
    textCrop = register(sliceDisplayRegion(sourceCanvas, regions.core, {
      logicalWidth: viewportWidth,
      logicalHeight: viewportHeight,
      padPx: 6,
      scale: coreW < 360 ? 2.25 : 1.5,
      maxDim: 1800,
    })) || selectionCrop;
    objectCrop = register(sliceDisplayRegion(sourceCanvas, regions.core, {
      logicalWidth: viewportWidth,
      logicalHeight: viewportHeight,
      padPx: Math.round(Math.max(12, Math.min(48, coreW * 0.08))),
      scale: 1.15,
      maxDim: 1400,
    })) || selectionCrop;
    if (regions.expanded) {
      contextCrop = register(sliceDisplayRegion(sourceCanvas, regions.expanded, {
        logicalWidth: viewportWidth,
        logicalHeight: viewportHeight,
        scale: 1.0,
        maxDim: 1500,
      }));
    }
    return true;
  };

  if (choice.usedHighRes) {
    if (!populateHighResCrops()) {
      populateDisplayCrops();
    }
  } else {
    const okDisplay = populateDisplayCrops();
    if (!okDisplay && highResImg && selection?.basicBbox) {
      releaseAll();
      selectionCrop = null;
      textCrop = null;
      objectCrop = null;
      contextCrop = null;
      if (populateHighResCrops()) {
        choice = {
          ...choice,
          sourceKind: 'original',
          usedHighRes: true,
          reason: `Display WebGL buffer was cleared; using native Mapillary photo (${highResImg.naturalWidth}×${highResImg.naturalHeight}).`,
        };
      }
    }
  }

  let palette = null;
  let preprocProfile = null;
  let colorHints = null;
  if (selectionCrop) {
    try {
      const ctx = selectionCrop.getContext('2d', { willReadFrequently: true });
      const imgData = ctx.getImageData(0, 0, selectionCrop.width, selectionCrop.height);
      palette = computePaletteSignature(imgData.data, selectionCrop.width, selectionCrop.height);
      preprocProfile = recommendPreprocessingProfile(imgData.data, selectionCrop.width, selectionCrop.height);
      colorHints = analyzeColorLogoHints(palette);
    } catch {
      palette = null;
    }
  }

  return {
    sourceChoice: { ...choice, usedHighRes },
    usedHighRes,
    selectionCrop,
    textCrop,
    objectCrop,
    contextCrop,
    palette,
    preprocProfile,
    colorHints,
    dispose: releaseAll,
  };
}
