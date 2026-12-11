import { ActionIcon, Box, CloseButton, Group, Paper, Tabs, Text, Tooltip } from '@mantine/core';
import { useUncontrolled } from '@mantine/hooks';
import {
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconChevronDown,
  IconChevronUp,
} from '@tabler/icons-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { useMap, useMapBottomInset } from '@/core/map';

import styles from './MapDataDock.module.css';

export type MapDataDockSection = {
  value: string;
  label: string;
  /** Shown before the label in the section's tab. */
  icon?: ReactNode;
  content: ReactNode;
};

type MapDataDockProps = {
  sections: MapDataDockSection[];
  /** Controlled active section; omit to let the dock manage it. */
  section?: string;
  onSectionChange?: (section: string) => void;
  icon?: ReactNode;
  title?: ReactNode;
  /** Text is shown dimmed and truncated; any other node is rendered as is. */
  subtitle?: ReactNode;
  /** Shows a close button that calls this, e.g. to clear the selection. */
  onClose?: () => void;
  closeLabel?: string;
  /** When set, the dock shows only this message instead of its sections. */
  placeholder?: ReactNode;
};

/**
 * Bottom panel for a map view's results. Every section stays mounted, so their
 * state survives switching, collapsing and expanding.
 */
export const MapDataDock = ({
  sections,
  section,
  onSectionChange,
  icon,
  title,
  subtitle,
  onClose,
  closeLabel = 'Close',
  placeholder,
}: MapDataDockProps) => {
  const [requestedSection, setActiveSection] = useUncontrolled({
    value: section,
    defaultValue: sections[0]?.value,
    onChange: onSectionChange,
  });
  // Sections can come and go (e.g. none until something is selected); fall back
  // to the first one when the requested section isn't offered.
  const activeSection = sections.some(({ value }) => value === requestedSection)
    ? requestedSection
    : sections[0]?.value;
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // A section change, including one made by the parent, brings the dock back.
  const [shownSection, setShownSection] = useState(activeSection);
  if (activeSection !== shownSection) {
    setShownSection(activeSection);
    setCollapsed(false);
  }

  // How much of the map's bottom edge the dock covers, so the map centers on
  // what is still in view. Normal and minimized docks are measured; an expanded
  // one keeps the normal size's inset.
  const map = useMap();
  const dockRef = useRef<HTMLDivElement>(null);
  const [insets, setInsets] = useState({ normal: 0, collapsed: 0 });
  const isPlaceholder = Boolean(placeholder);
  const size = isPlaceholder
    ? 'normal'
    : collapsed
      ? 'collapsed'
      : expanded
        ? 'expanded'
        : 'normal';
  useEffect(() => {
    const dock = dockRef.current;
    if (!map || !dock || size === 'expanded') return;
    const measure = () => {
      const mapBottom = map.getContainer().getBoundingClientRect().bottom;
      const inset = Math.max(0, Math.round(mapBottom - dock.getBoundingClientRect().top));
      setInsets((previous) =>
        previous[size] === inset ? previous : { ...previous, [size]: inset }
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [map, size, isPlaceholder]);
  useMapBottomInset(size === 'collapsed' ? insets.collapsed : insets.normal);

  if (placeholder) {
    return (
      <Paper
        ref={dockRef}
        shadow="md"
        radius="md"
        px="md"
        py="sm"
        withBorder
        className={styles.dock}
      >
        <Group gap="xs" wrap="nowrap">
          {icon}
          <Text size="sm" c="dimmed">
            {placeholder}
          </Text>
        </Group>
      </Paper>
    );
  }

  return (
    <Paper
      ref={dockRef}
      shadow="md"
      radius="md"
      withBorder
      className={styles.dock}
      data-expanded={(expanded && !collapsed) || undefined}
      data-collapsed={collapsed || undefined}
    >
      <Tabs
        value={activeSection}
        onChange={(value) => value && setActiveSection(value)}
        keepMounted
        className={styles.tabs}
      >
        <div className={styles.header}>
          <Group gap="xs" wrap="nowrap" className={styles.title}>
            {icon}
            {(title || subtitle) && (
              <Box miw={0}>
                {title && (
                  <Text size="sm" fw={600} truncate>
                    {title}
                  </Text>
                )}
                {!subtitle ? null : typeof subtitle === 'string' ? (
                  <Text size="xs" c="dimmed" truncate>
                    {subtitle}
                  </Text>
                ) : (
                  subtitle
                )}
              </Box>
            )}
          </Group>

          {sections.length > 1 && (
            <Tabs.List className={styles.tabList}>
              {sections.map(({ value, label, icon: tabIcon }) => (
                <Tabs.Tab key={value} value={value} leftSection={tabIcon}>
                  {label}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          )}

          <Group gap="xs" wrap="nowrap" className={styles.controls}>
            {!collapsed && (
              <Tooltip label={expanded ? 'Restore size' : 'Expand'}>
                <ActionIcon
                  variant="subtle"
                  aria-label={expanded ? 'Restore panel size' : 'Expand panel'}
                  aria-pressed={expanded}
                  onClick={() => setExpanded((value) => !value)}
                >
                  {expanded ? <IconArrowsMinimize size={18} /> : <IconArrowsMaximize size={18} />}
                </ActionIcon>
              </Tooltip>
            )}
            <Tooltip label={collapsed ? 'Show panel' : 'Hide panel'}>
              <ActionIcon
                variant="subtle"
                aria-label={collapsed ? 'Show panel' : 'Hide panel'}
                aria-expanded={!collapsed}
                onClick={() => setCollapsed((value) => !value)}
              >
                {collapsed ? <IconChevronUp size={18} /> : <IconChevronDown size={18} />}
              </ActionIcon>
            </Tooltip>
            {onClose && <CloseButton aria-label={closeLabel} onClick={onClose} />}
          </Group>
        </div>

        <div className={styles.body} hidden={collapsed}>
          {sections.map(({ value, content }) => (
            <Tabs.Panel key={value} value={value} className={styles.section}>
              {content}
            </Tabs.Panel>
          ))}
        </div>
      </Tabs>
    </Paper>
  );
};
