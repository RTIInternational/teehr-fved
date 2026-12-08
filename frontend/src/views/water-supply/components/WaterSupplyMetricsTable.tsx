import { Table, Text } from '@mantine/core';

import { usePlotScheme } from '@/shared/hooks/usePlotScheme';

import { getSourceColor } from '../sources';
import { FEW_WATER_YEARS, ISSUE_MONTHS, issueLabel, type MetricDefinition } from '../utils/metrics';
import type { MetricsChartSeries } from './WaterSupplyMetricsChart';

import styles from './WaterSupplyMetricsTable.module.css';

type WaterSupplyMetricsTableProps = {
  series: MetricsChartSeries[];
  metric: MetricDefinition;
};

/**
 * One metric, a row per source and a column per issue month in water year
 * order, like the chart's axis. Each value sits beside the water years it
 * pools. More sources add rows; the columns stay at most twelve.
 */
export const WaterSupplyMetricsTable = ({ series, metric }: WaterSupplyMetricsTableProps) => {
  // Swatches match the chart's source colors.
  const scheme = usePlotScheme();
  const issueMonths = ISSUE_MONTHS.filter((month) =>
    series.some(({ byIssueMonth }) => byIssueMonth.has(month))
  );

  return (
    <div className={styles.scroll}>
      <Table
        stickyHeader
        highlightOnHover
        withColumnBorders
        fz="xs"
        verticalSpacing={4}
        horizontalSpacing="xs"
        className={styles.table}
      >
        <Table.Thead>
          <Table.Tr>
            <Table.Th className={styles.source}>Source</Table.Th>
            {issueMonths.map((month) => (
              <Table.Th key={month} className={styles.number}>
                {issueLabel(month)}
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {series.map(({ source, byIssueMonth }) => (
            <Table.Tr key={source.prefix}>
              <Table.Th scope="row" className={styles.source}>
                <span
                  className={styles.swatch}
                  style={{ background: getSourceColor(source, scheme) }}
                />
                {source.label}
              </Table.Th>
              {issueMonths.map((month) => {
                const metrics = byIssueMonth.get(month);
                const value = metrics?.[metric.key] ?? null;
                return (
                  <Table.Td
                    key={month}
                    className={styles.number}
                    data-few={(metrics && metrics.count < FEW_WATER_YEARS) || undefined}
                  >
                    {metrics && (
                      <>
                        {value === null ? (
                          <Text span inherit c="dimmed">
                            n/a
                          </Text>
                        ) : (
                          metric.format(value)
                        )}
                        <Text
                          span
                          size="xs"
                          c="dimmed"
                          className={styles.count}
                          title={`${metrics.count} water years`}
                        >
                          {metrics.count}
                        </Text>
                      </>
                    )}
                  </Table.Td>
                );
              })}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </div>
  );
};
