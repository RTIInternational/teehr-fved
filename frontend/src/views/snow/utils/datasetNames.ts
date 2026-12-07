// Display names for datasets whose IDs don't follow a naming rule below, by ID
// without any `_extended` suffix
const DATASET_NAMES: Record<string, string> = {
  ua_swann_4km: 'UA SWANN (4km)',
  cu_swe: 'CU SWE',
  isnobal_gunnison_east_taylor: 'iSnobal - Gunnison',
};

const titleCase = (words: string) =>
  words
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

const baseLabel = (id: string) => {
  if (DATASET_NAMES[id]) return DATASET_NAMES[id];
  const isnobalDomain = /^isnobal_(.+)$/.exec(id)?.[1];
  return isnobalDomain ? `iSnobal - ${titleCase(isnobalDomain)}` : null;
};

/**
 * A gridded dataset's display name, e.g. "UA SWANN (4km)" for ua_swann_4km or
 * "iSnobal - North Fork Clearwater" for isnobal_north_fork_clearwater. An
 * `_extended` suffix becomes " (Extended)". Unknown IDs are shown as they are.
 */
export const datasetLabel = (datasetId: string) => {
  const extended = datasetId.endsWith('_extended');
  const label = baseLabel(extended ? datasetId.slice(0, -'_extended'.length) : datasetId);
  if (!label) return datasetId;
  return extended ? `${label} (Extended)` : label;
};
