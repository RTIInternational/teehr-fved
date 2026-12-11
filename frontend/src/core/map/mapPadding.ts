import type { Map as MapLibreMap } from 'maplibre-gl';
import { useEffect } from 'react';

import { useMap } from './MapContext';

/** MapLibre types every side as optional; the map always reports all four. */
type Padding = { top: number; right: number; bottom: number; left: number };

/**
 * Changes the map's padding without moving what is on screen. Later camera
 * moves (fitBounds, flyTo, easeTo) then frame their target within the padded
 * area.
 */
export const setPaddingInPlace = (map: MapLibreMap, padding: Partial<Padding>) => {
  const current = map.getPadding();
  const next: Padding = {
    top: padding.top ?? current.top ?? 0,
    right: padding.right ?? current.right ?? 0,
    bottom: padding.bottom ?? current.bottom ?? 0,
    left: padding.left ?? current.left ?? 0,
  };
  if (
    next.top === current.top &&
    next.right === current.right &&
    next.bottom === current.bottom &&
    next.left === current.left
  ) {
    return;
  }

  // The center is the middle of the padded area, so keep whatever is already
  // shown at the new middle there.
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const center = map.unproject([
    next.left + (width - next.left - next.right) / 2,
    next.top + (height - next.top - next.bottom) / 2,
  ]);
  map.jumpTo({ center, padding: next });
};

/**
 * Tells the shared map how much of its bottom edge a panel covers, so camera
 * moves center on the part still in view. Pass 0 when the panel covers nothing;
 * the inset is also cleared on unmount.
 */
export const useMapBottomInset = (inset: number) => {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    // Always leave some of the map to frame things in.
    const maxInset = Math.round(map.getContainer().clientHeight * 0.75);
    setPaddingInPlace(map, { bottom: Math.min(inset, maxInset) });
  }, [map, inset]);

  useEffect(() => {
    if (!map) return;
    return () => {
      // MapStage may have removed the map first; it detaches its canvas when it does.
      if (map.getCanvasContainer().isConnected) setPaddingInPlace(map, { bottom: 0 });
    };
  }, [map]);
};
