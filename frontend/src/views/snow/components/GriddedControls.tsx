import {
  Accordion,
  ActionIcon,
  Alert,
  Button,
  Group,
  Input,
  Loader,
  NumberInput,
  Radio,
  Select,
  SimpleGrid,
  Stack,
  Text,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { teehrMapping } from '@/shared/api/gridded/variableAttrs';
import { useDatasets } from '@/shared/queries/gridded/datasets';
import { usePolygonLayers } from '@/shared/queries/gridded/tiles';
import { useVariableAttrs } from '@/shared/queries/gridded/variableAttrs';
import { useVariables } from '@/shared/queries/gridded/variables';
import { parseFullDate, parseUtcTime, shortestStep } from '@/shared/utils/dates';

import { useDashboard, ActionTypes } from '../DashboardContext';
import { useMapTimestep } from '../hooks/useCurrentTimestep';
import { datasetLabel } from '../utils/datasetNames';
import { OVERLAY_LAYERS } from '../utils/overlayLayers';
import { describeDayGap } from '../utils/timesteps';

import styles from './GriddedControls.module.css';

const COLOR_RAMPS = [
  { label: 'Plasma', value: 'raster/plasma' },
  { label: 'Turbo', value: 'raster/turbo' },
  { label: 'Viridis', value: 'raster/viridis' },
  { label: 'Inferno', value: 'raster/inferno' },
  { label: 'Blues', value: 'raster/Blues' },
  { label: 'RdBu', value: 'raster/RdBu' },
];

// Radio value for "no layer"; real ids come from the tiles API and OVERLAY_LAYERS.
const NO_LAYER = '__none__';

type ColorRangeInputsProps = {
  min: number;
  max: number;
  units?: string;
  onCommit: (range: { colorRampMin: number; colorRampMax: number }) => void;
};

/**
 * Min/max inputs that keep a local draft while typing, so a field can be cleared
 * or pass through an invalid range, and apply it on blur or Enter once valid.
 */
const ColorRangeInputs = ({ min, max, units, onCommit }: ColorRangeInputsProps) => {
  const [draft, setDraft] = useState<{ min: number | string; max: number | string }>({ min, max });

  // Reset the draft when the range changes elsewhere (e.g. a new variable's defaults)
  const [synced, setSynced] = useState({ min, max });
  if (synced.min !== min || synced.max !== max) {
    setSynced({ min, max });
    setDraft({ min, max });
  }

  const draftMin = typeof draft.min === 'number' ? draft.min : NaN;
  const draftMax = typeof draft.max === 'number' ? draft.max : NaN;
  const minError = Number.isFinite(draftMin) ? null : 'Enter a number';
  const maxError = !Number.isFinite(draftMax)
    ? 'Enter a number'
    : Number.isFinite(draftMin) && draftMin >= draftMax
      ? 'Max must be greater than Min'
      : null;

  const commit = () => {
    if (minError || maxError || (draftMin === min && draftMax === max)) return;
    onCommit({ colorRampMin: draftMin, colorRampMax: draftMax });
  };
  const commitOnEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') commit();
  };
  const suffix = units ? ` (${units})` : '';

  return (
    <SimpleGrid cols={2} spacing="sm">
      <NumberInput
        label={`Min${suffix}`}
        value={draft.min}
        onChange={(value) => setDraft((d) => ({ ...d, min: value }))}
        onBlur={commit}
        onKeyDown={commitOnEnter}
        error={minError}
      />
      <NumberInput
        label={`Max${suffix}`}
        value={draft.max}
        onChange={(value) => setDraft((d) => ({ ...d, max: value }))}
        onBlur={commit}
        onKeyDown={commitOnEnter}
        error={maxError}
      />
    </SimpleGrid>
  );
};

const GriddedControls = () => {
  const timestepInputId = useId();
  const { state, dispatch } = useDashboard();
  const { mapFilters, activeOverlays, activePolygonLayer } = state;
  const { dataset, variable, selectedTime, colorRamp, colorRampMin, colorRampMax } = mapFilters;

  const datasets = useDatasets();
  const variables = useVariables(dataset);
  const variableAttrs = useVariableAttrs(dataset);

  // Shown the teehr way; the color range is stored in the variable's own units, as the tiles need
  const mapping = variable ? teehrMapping(variable, variableAttrs.data?.[variable]) : null;
  const units = mapping?.units ?? undefined;
  const shown = (value: number) => (mapping ? mapping.toDisplay(value) : value);
  const stored = (value: number) => (mapping ? mapping.fromDisplay(value) : value);

  const { timesteps, index: timestepIndex, timestep } = useMapTimestep();
  const currentTimestep = timestep ?? '';
  const canStepBack = timestepIndex > 0;
  const canStepForward = timestepIndex >= 0 && timestepIndex < timesteps.data.length - 1;

  const polygonLayers = usePolygonLayers();

  // Auto-select variable when dataset is selected: the dataset's variable with the selected one's
  // teehr name (the default swe_daily_inst, or e.g. UA SWANN's SWE when switching to iSnobal's
  // specific_mass), else its first. Waits for the attributes, which carry the teehr names.
  const selectedTeehrNameRef = useRef<string | null>(null);
  useEffect(() => {
    if (!dataset || variables.data.length === 0 || !variableAttrs.data) return;
    const teehrName = (v: string) => teehrMapping(v, variableAttrs.data?.[v]).variable;

    if (variable && variables.data.includes(variable)) {
      selectedTeehrNameRef.current = teehrName(variable);
      return;
    }
    const wanted = selectedTeehrNameRef.current ?? variable;
    const match = variables.data.find((v) => teehrName(v) === wanted);
    dispatch({
      type: ActionTypes.UPDATE_MAP_FILTERS,
      payload: { variable: match ?? variables.data[0] },
    });
  }, [dataset, variable, variables.data, variableAttrs.data, dispatch]);

  // Daily or coarser data picks a date only; sub-daily data picks a time on that date too
  const isDaily = shortestStep(timesteps.data.map(parseUtcTime)) >= 24 * 60 * 60 * 1000;

  // Timestep indices by UTC day ("YYYY-MM-DD"), so the calendar only offers days with data
  const indicesByDay = useMemo(() => {
    const byDay = new Map<string, number[]>();
    timesteps.data.forEach((ts, i) => {
      const day = ts.slice(0, 10);
      const indices = byDay.get(day);
      if (indices) indices.push(i);
      else byDay.set(day, [i]);
    });
    return byDay;
  }, [timesteps.data]);

  const currentDay = currentTimestep.slice(0, 10);
  // The chosen day when this dataset has no data on it and the map shows another
  const missingDay =
    selectedTime && currentDay && selectedTime.slice(0, 10) !== currentDay
      ? selectedTime.slice(0, 10)
      : null;
  const timeOptions = (indicesByDay.get(currentDay) ?? []).map((i) => ({
    value: String(i),
    label: timesteps.data[i].slice(11, 16),
  }));

  const updateMapFilters = (payload: Partial<typeof mapFilters>) =>
    dispatch({ type: ActionTypes.UPDATE_MAP_FILTERS, payload });

  // The chosen time carries over to other datasets and variables, each showing its closest
  const selectTime = (time: string | undefined) => {
    if (time) updateMapFilters({ selectedTime: time });
  };

  // A picked day keeps the time of day the map shows. A typed day without data (the
  // calendar can't pick one) shows the closest timestep.
  const selectDay = (day: string | null) => {
    if (day) selectTime(day + (currentTimestep.slice(10) || 'T00:00:00'));
  };

  return (
    <Stack gap="sm" p={4}>
      <Select
        label="Dataset"
        placeholder="Select dataset…"
        data={datasets.data.map((id) => ({ value: id, label: datasetLabel(id) }))}
        value={dataset}
        // Keeps the date on screen, chosen or not, so the new dataset shows the same date
        // or says it has none
        onChange={(selected) =>
          updateMapFilters({ dataset: selected, selectedTime: selectedTime ?? timestep })
        }
        allowDeselect={false}
        disabled={datasets.data.length === 0}
      />

      <Select
        label="Variable"
        placeholder="Select variable…"
        data={variables.data.map((v) => ({
          value: v,
          label: teehrMapping(v, variableAttrs.data?.[v]).variable,
        }))}
        value={variable}
        onChange={(selected) => updateMapFilters({ variable: selected })}
        allowDeselect={false}
        disabled={!dataset || variables.data.length === 0}
      />

      <Input.Wrapper label="Date (UTC)" labelProps={{ htmlFor: timestepInputId }}>
        <Group gap={4} wrap="nowrap">
          <ActionIcon
            variant="default"
            size="input-sm"
            onClick={() => selectTime(timesteps.data[timestepIndex - 1])}
            disabled={!canStepBack}
            aria-label="Previous time step"
          >
            <IconChevronLeft size={16} />
          </ActionIcon>
          <DateInput
            id={timestepInputId}
            valueFormat="YYYY-MM-DD"
            dateParser={parseFullDate}
            placeholder="YYYY-MM-DD"
            value={currentDay || null}
            onChange={selectDay}
            minDate={timesteps.data[0]?.slice(0, 10)}
            maxDate={timesteps.data[timesteps.data.length - 1]?.slice(0, 10)}
            excludeDate={(day) => !indicesByDay.has(day)}
            disabled={timesteps.data.length === 0}
            title="Type or pick a date, or use the arrows to step"
            className={styles.timestepInput}
            classNames={{ input: styles.timestepInputField }}
          />
          {!isDaily && (
            <Select
              aria-label="Time of day (UTC)"
              data={timeOptions}
              value={String(timestepIndex)}
              onChange={(value) => value && selectTime(timesteps.data[Number(value)])}
              allowDeselect={false}
              disabled={timeOptions.length === 0}
              className={styles.timeSelect}
            />
          )}
          <ActionIcon
            variant="default"
            size="input-sm"
            onClick={() => selectTime(timesteps.data[timestepIndex + 1])}
            disabled={!canStepForward}
            aria-label="Next time step"
          >
            <IconChevronRight size={16} />
          </ActionIcon>
        </Group>
        {timesteps.data.length > 0 && (
          <Group justify="space-between" mt={2}>
            <Text size="xs" c="dimmed">
              {timestepIndex + 1} / {timesteps.data.length}
            </Text>
            {/* Clears the chosen date: the map shows this dataset's most recent */}
            <Button
              variant="subtle"
              size="compact-xs"
              onClick={() => updateMapFilters({ selectedTime: null })}
              disabled={!canStepForward}
            >
              Latest
            </Button>
          </Group>
        )}
        {missingDay && (
          <Text size="xs" c="dimmed">
            {`No data on ${missingDay}; showing ${currentDay} (${describeDayGap(missingDay, currentDay)}).`}
          </Text>
        )}
      </Input.Wrapper>

      <Accordion
        multiple
        chevronPosition="left"
        classNames={{ control: styles.sectionControl, item: styles.sectionItem }}
      >
        <Accordion.Item value="polygon-layers">
          <Accordion.Control>Polygon Layers</Accordion.Control>
          <Accordion.Panel>
            {polygonLayers.isLoading && (
              <Group gap="xs">
                <Loader size="xs" />
                <Text size="xs">Loading layers…</Text>
              </Group>
            )}
            {polygonLayers.isError && (
              <Alert color="yellow" p="xs" fz="xs">
                {polygonLayers.error.message}
              </Alert>
            )}
            {!polygonLayers.isLoading &&
              polygonLayers.data?.length === 0 &&
              !polygonLayers.isError && (
                <Text size="xs" c="dimmed">
                  No polygon layers available
                </Text>
              )}
            {!polygonLayers.isLoading && !!polygonLayers.data?.length && (
              <Radio.Group
                aria-label="Polygon layer"
                value={activePolygonLayer ?? NO_LAYER}
                onChange={(value) =>
                  dispatch({
                    type: ActionTypes.SET_ACTIVE_POLYGON_LAYER,
                    payload: value === NO_LAYER ? null : value,
                  })
                }
              >
                <Stack gap="xs">
                  <Radio size="xs" value={NO_LAYER} label="None" />
                  {polygonLayers.data.map((layer) => (
                    <Radio key={layer.id} size="xs" value={layer.id} label={layer.id} />
                  ))}
                </Stack>
              </Radio.Group>
            )}
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="overlay-layers">
          <Accordion.Control>Overlay Layers</Accordion.Control>
          <Accordion.Panel>
            {/* One overlay at a time: TOGGLE_OVERLAY replaces the active overlay */}
            <Radio.Group
              aria-label="Overlay layer"
              value={activeOverlays[0] ?? NO_LAYER}
              onChange={(value) => {
                const toggled = value === NO_LAYER ? activeOverlays[0] : value;
                if (toggled) dispatch({ type: ActionTypes.TOGGLE_OVERLAY, payload: toggled });
              }}
            >
              <Stack gap="xs">
                <Radio size="xs" value={NO_LAYER} label="None" />
                {OVERLAY_LAYERS.map((overlay) => (
                  <Radio key={overlay.id} size="xs" value={overlay.id} label={overlay.label} />
                ))}
              </Stack>
            </Radio.Group>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="display-controls">
          <Accordion.Control>Display Controls</Accordion.Control>
          <Accordion.Panel>
            <Stack gap="sm">
              <Select
                label="Color Scale"
                data={COLOR_RAMPS}
                value={colorRamp}
                onChange={(value) => value && updateMapFilters({ colorRamp: value })}
                allowDeselect={false}
              />
              <ColorRangeInputs
                min={shown(colorRampMin)}
                max={shown(colorRampMax)}
                units={units}
                onCommit={(range) =>
                  updateMapFilters({
                    colorRampMin: stored(range.colorRampMin),
                    colorRampMax: stored(range.colorRampMax),
                  })
                }
              />
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </Stack>
  );
};

export default GriddedControls;
