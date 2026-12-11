import type { FlyToOptions, LngLatBoundsLike, Map as MapLibreMap } from 'maplibre-gl';
import { useEffect } from 'react';

import { useMap } from './MapContext';

/** MapLibre types every side as optional; the map always reports all four. */
type Padding = { top: number; right: number; bottom: number; left: number };

const NO_PADDING: Padding = { top: 0, right: 0, bottom: 0, left: 0 };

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
 * Fits bounds to the whole map, ignoring its padding, for bounds that came from
 * getBounds() (which also covers the whole map). Fitting them within the padding
 * would zoom out a little on every round trip.
 */
export const fitBoundsIgnoringPadding = (map: MapLibreMap, bounds: LngLatBoundsLike) => {
  const { top, right, bottom, left } = map.getPadding();
  setPaddingInPlace(map, NO_PADDING);
  map.fitBounds(bounds, { duration: 0 });
  setPaddingInPlace(map, { top, right, bottom, left });
};

/** Where each map is flying with flyToInView, until it gets there or stops. */
const flights = new WeakMap<MapLibreMap, FlyToOptions>();

/**
 * flyTo that stays on course when the map's padding changes on the way, as it
 * does when the move also opens or resizes the dock: useMapBottomInset turns
 * the flight toward the same target, framed within the new padding.
 */
export const flyToInView = (map: MapLibreMap, options: FlyToOptions) => {
  map.flyTo(options);
  // Reduced motion makes flyTo a jump, which is already over.
  if (!map.isEasing()) return;

  flights.set(map, options);
  const subscription = map.on('moveend', () => {
    subscription.unsubscribe();
    if (flights.get(map) === options) flights.delete(map);
  });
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
    const bottom = Math.min(inset, Math.round(map.getContainer().clientHeight * 0.75));
    if (!map.isEasing()) {
      setPaddingInPlace(map, { bottom });
      return;
    }
    if (map.getPadding().bottom === bottom) return;

    // A camera animation is under way, and any camera change stops it. Turn a
    // flyToInView flight toward its target with the new padding; it started a
    // frame or two ago, so this reads as one flight.
    const flight = flights.get(map);
    if (flight) {
      flyToInView(map, { ...flight, padding: { ...map.getPadding(), bottom } });
      return;
    }

    // Any other animation (a fit, a drag's glide) can't be turned, so let it
    // finish, then ease in the padding, which moves what it centered to the new
    // middle.
    const subscription = map.on('moveend', () => {
      subscription.unsubscribe();
      map.easeTo({ padding: { ...map.getPadding(), bottom }, duration: 300 });
    });
    return () => subscription.unsubscribe();
  }, [map, inset]);

  useEffect(() => {
    if (!map) return;
    return () => {
      // MapStage may have removed the map first; it detaches its canvas when it does.
      if (map.getCanvasContainer().isConnected) setPaddingInPlace(map, { bottom: 0 });
    };
  }, [map]);
};
