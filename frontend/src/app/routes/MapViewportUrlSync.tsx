import type { Map as MapLibreMap } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

import { fitBoundsIgnoringPadding, useMap } from '@/core/map';
import {
  bboxBoundsToString,
  formatBboxFromBounds,
  parseBboxFromSearch,
  type BboxBounds,
} from '@/core/map/mapBboxUrl';

const LAST_BBOX_STORAGE_KEY = 'teehr:map:last-bbox';

const readLastBbox = (): BboxBounds | null => {
  try {
    return parseBboxFromSearch(window.localStorage.getItem(LAST_BBOX_STORAGE_KEY));
  } catch {
    return null;
  }
};

const writeLastBbox = (bbox: string) => {
  try {
    window.localStorage.setItem(LAST_BBOX_STORAGE_KEY, bbox);
  } catch {
    // Ignore localStorage write failures in restricted browser contexts.
  }
};

type MapViewportUrlSyncProps = {
  enabled: boolean;
};

/**
 * Syncs map bounds to ?bbox=w,s,e,n and restores the last known bbox when the
 * map route is opened without a bbox query param.
 */
export const MapViewportUrlSync = ({ enabled }: MapViewportUrlSyncProps) => {
  const map = useMap();
  const [searchParams, setSearchParams] = useSearchParams();
  const enabledRef = useRef(enabled);
  // Set while applying a bbox, so the moves that causes aren't written back.
  const applyingBboxRef = useRef(false);
  const lastAppliedBboxRef = useRef<string | null>(null);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  // The camera moves without animation, so every moveend fires before this returns.
  const applyBbox = (map: MapLibreMap, bbox: BboxBounds) => {
    applyingBboxRef.current = true;
    try {
      fitBoundsIgnoringPadding(map, bbox);
    } finally {
      applyingBboxRef.current = false;
    }
  };

  useEffect(() => {
    if (!map) return;

    const subscription = map.on('moveend', () => {
      if (!enabledRef.current) return;
      if (applyingBboxRef.current) return;

      const bbox = formatBboxFromBounds(map.getBounds());
      writeLastBbox(bbox);
      lastAppliedBboxRef.current = bbox;
      setSearchParams(
        (previous) => {
          if (previous.get('bbox') === bbox) {
            return previous;
          }
          const next = new URLSearchParams(previous);
          next.set('bbox', bbox);
          return next;
        },
        { replace: true }
      );
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [map, setSearchParams]);

  useEffect(() => {
    if (!map || !enabled) return;

    const bboxInUrl = searchParams.get('bbox');
    const parsedFromUrl = parseBboxFromSearch(bboxInUrl);

    if (parsedFromUrl && bboxInUrl) {
      const currentBbox = formatBboxFromBounds(map.getBounds());
      if (bboxInUrl !== currentBbox && bboxInUrl !== lastAppliedBboxRef.current) {
        lastAppliedBboxRef.current = bboxInUrl;
        applyBbox(map, parsedFromUrl);
      }
      writeLastBbox(bboxInUrl);
      return;
    }

    if (bboxInUrl) {
      return;
    }

    const savedBbox = readLastBbox();
    if (!savedBbox) return;

    const bboxString = bboxBoundsToString(savedBbox);
    lastAppliedBboxRef.current = bboxString;
    applyBbox(map, savedBbox);
    setSearchParams(
      (previous) => {
        if (previous.get('bbox') === bboxString) {
          return previous;
        }
        const next = new URLSearchParams(previous);
        next.set('bbox', bboxString);
        return next;
      },
      { replace: true }
    );
  }, [enabled, map, searchParams, setSearchParams]);

  return null;
};
