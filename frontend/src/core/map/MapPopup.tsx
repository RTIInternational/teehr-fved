import { Text } from '@mantine/core';
import maplibregl, { type LngLatLike } from 'maplibre-gl';
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';

import { useMap } from './MapContext';

import styles from './MapPopup.module.css';

export type MapPopupHandle = {
  /** Moves the popup without a render, e.g. to follow the cursor on mousemove. */
  setLngLat: (lngLat: LngLatLike) => void;
};

type MapPopupProps = {
  /** Where the popup points. Applied on mount and whenever the value changes identity. */
  lngLat: LngLatLike;
  children: ReactNode;
  /** Shows a close button in the corner; `onClose` runs when it is used. */
  closeButton?: boolean;
  onClose?: () => void;
  maxWidth?: string;
  ref?: Ref<MapPopupHandle>;
};

const evenCeil = (value: number) => Math.ceil(value / 2) * 2;

/**
 * Keeps `element` at a whole, even number of pixels each way. MapLibre rounds
 * the popup's position, then shifts it by -50% or -100% of its size to put the
 * tip on the point; a fractional size (Mantine's line heights are) leaves the
 * popup on a half pixel, which blurs its text.
 *
 * Re-snapped when `element` resizes (content grows, fonts load) and when the
 * content under `contentRoot` changes: the min sizes hold `element` at its old
 * size when content shrinks, so a resize alone would never be seen. Applied a
 * frame later: resizing an observed element inside its own ResizeObserver
 * callback reports a loop error.
 */
const snapSizeToPixels = (element: HTMLElement, contentRoot: HTMLElement) => {
  let frame = 0;
  const snap = () => {
    // Measure the natural size, so the content can shrink as well as grow.
    element.style.minWidth = '';
    element.style.minHeight = '';
    const { width, height } = element.getBoundingClientRect();
    element.style.minWidth = `${evenCeil(width)}px`;
    element.style.minHeight = `${evenCeil(height)}px`;
  };
  // The min sizes are of the whole box, padding included, as measured.
  element.style.boxSizing = 'border-box';
  const scheduleSnap = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(snap);
  };
  const resizeObserver = new ResizeObserver(scheduleSnap);
  resizeObserver.observe(element);
  // contentRoot, not element: snap's own style writes on element would retrigger it.
  const mutationObserver = new MutationObserver(scheduleSnap);
  mutationObserver.observe(contentRoot, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
  return () => {
    resizeObserver.disconnect();
    mutationObserver.disconnect();
    cancelAnimationFrame(frame);
  };
};

/**
 * A MapLibre popup on the shared map whose content is React, rendered through a
 * portal so it keeps this tree's context (theme, queries, dashboard state). It is
 * shown while mounted: render it conditionally to open and close it.
 */
export const MapPopup = ({
  lngLat,
  children,
  closeButton = false,
  onClose,
  maxWidth = '300px',
  ref,
}: MapPopupProps) => {
  const map = useMap();
  const [container] = useState(() => document.createElement('div'));
  const popupRef = useRef<maplibregl.Popup>(null);
  // Read as an event so a new lngLat value doesn't recreate the popup.
  const currentLngLat = useEffectEvent(() => lngLat);
  const handleClose = useEffectEvent(() => onClose?.());

  useImperativeHandle(ref, () => ({ setLngLat: (next) => popupRef.current?.setLngLat(next) }), []);

  useEffect(() => {
    if (!map) return;
    const popup = new maplibregl.Popup({
      closeButton,
      closeOnClick: false,
      maxWidth,
      className: styles.popup,
    })
      .setDOMContent(container)
      .setLngLat(currentLngLat())
      .addTo(map);
    const onPopupClose = () => handleClose();
    popup.on('close', onPopupClose);
    popupRef.current = popup;
    const content = popup.getElement().querySelector<HTMLElement>('.maplibregl-popup-content');
    const stopSnapping = content ? snapSizeToPixels(content, container) : undefined;

    return () => {
      stopSnapping?.();
      // remove() fires 'close' too; only the close button should report it.
      popup.off('close', onPopupClose);
      popup.remove();
      popupRef.current = null;
    };
  }, [map, container, closeButton, maxWidth]);

  useEffect(() => {
    popupRef.current?.setLngLat(lngLat);
  }, [lngLat]);

  return createPortal(children, container);
};

/** The popup's heading. */
export const MapPopupTitle = ({ children }: { children: ReactNode }) => (
  <Text size="sm" fw={600} lh={1.3} mb={4}>
    {children}
  </Text>
);

/** A labelled value, e.g. "Lat: 39.7392". */
export const MapPopupField = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <Text size="xs">
    <Text span inherit fw={600}>
      {label}:
    </Text>{' '}
    {children}
  </Text>
);

/** Secondary text below the values, such as what a click will do. */
export const MapPopupNote = ({ children }: { children: ReactNode }) => (
  <Text size="xs" c="dimmed" mt={6}>
    {children}
  </Text>
);
