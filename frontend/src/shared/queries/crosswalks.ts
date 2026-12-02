import { queryOptions } from '@tanstack/react-query';

import { getLocationIdAliases } from '@/shared/api/crosswalks';

/** The ID aliases of `locationIds`. */
export const locationIdAliasesQueryOptions = (locationIds: string[]) =>
  queryOptions({
    queryKey: ['locationIdAliases', locationIds],
    queryFn: () => getLocationIdAliases({ locationIds }),
  });
