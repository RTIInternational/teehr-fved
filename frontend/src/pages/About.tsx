import {
  Anchor,
  Badge,
  Box,
  Button,
  Container,
  Group,
  List,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import {
  IconArrowRight,
  IconBook,
  IconBrandGithub,
  IconChartBar,
  IconChartLine,
  IconDroplet,
  IconMap2,
  IconSnowflake,
  IconUpload,
} from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import teehrCloudVennDiagram from '@/assets/teehr-cloud-venn-diagram.png';
import { FvedLogo } from '@/shared/components/FvedLogo';
import { newViews } from '@/views/registry';

import styles from './About.module.css';

/** What a user can do in FVED, shown as an icon list in the About section. */
const CAPABILITIES = [
  {
    icon: IconMap2,
    text: 'Browse forecast sites on an interactive map, colored by forecast performance.',
  },
  {
    icon: IconChartLine,
    text: 'Plot operational and experimental forecasts against observed values.',
  },
  {
    icon: IconChartBar,
    text: 'Compare forecast performance with metrics plots and tables, filtered and grouped by source, site, and metric.',
  },
  {
    icon: IconUpload,
    text: 'Upload experimental or historical forecasts to have them evaluated alongside operational forecasts.',
  },
  {
    icon: IconDroplet,
    text: 'See projected Colorado River reservoir data under official and experimental forecasts.',
  },
  {
    icon: IconSnowflake,
    text: 'View and compare snow data from multiple snow products.',
  },
];

/** Public repositories behind FVED and the TEEHR platform. */
const REPOS = [
  { name: 'teehr-fved', description: 'The FVED application, data workflows, and deployment' },
  { name: 'teehr', description: 'TEEHR-Python: data loading, validation, and analytics' },
  { name: 'teehr-cloud-core', description: 'Core TEEHR-Cloud services shared across deployments' },
];

/** External link that opens in a new tab. */
const ExternalLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Anchor href={href} target="_blank" rel="noreferrer">
    {children}
  </Anchor>
);

/** Section heading with the accent rule used across the page. */
const SectionTitle = ({ children }: { children: ReactNode }) => (
  <Title order={2} className={styles.sectionTitle}>
    {children}
  </Title>
);

/** One card per registered view, so this list stays in step with the navbar. */
const ViewCards = () => (
  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg">
    {newViews.map((view) => {
      const ViewIcon = view.icon;
      return (
        <Paper key={view.id} radius="md" p="lg" className={`${styles.card} ${styles.viewCard}`}>
          <Group justify="space-between" align="flex-start" wrap="nowrap" mb="sm">
            <Group gap="sm" wrap="nowrap">
              <ThemeIcon size={44} radius="md" variant="light">
                <ViewIcon size={26} />
              </ThemeIcon>
              <Title order={3} fz="h4" className={styles.brandText}>
                {view.label}
              </Title>
            </Group>
            {view.statusLabel && (
              <Badge color="accent.7" variant="light">
                {view.statusLabel}
              </Badge>
            )}
          </Group>
          <Text mb="sm">{view.description}</Text>
          {view.features && (
            <List size="sm" spacing={4} c="dimmed" mb="md">
              {view.features.map((feature) => (
                <List.Item key={feature}>{feature}</List.Item>
              ))}
            </List>
          )}
          {!view.disabled && (
            <Button
              component={RouterLink}
              to={view.path}
              variant="light"
              rightSection={<IconArrowRight size={16} />}
              className={styles.viewButton}
            >
              Open {view.label}
            </Button>
          )}
        </Paper>
      );
    })}
  </SimpleGrid>
);

const About = () => {
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <Container size="md">
          <Stack align="center" gap="lg">
            <FvedLogo size={110} />
            <Text className={styles.heroLead}>Forecast Visualization and Evaluation Dashboard</Text>
          </Stack>
        </Container>
      </header>

      <Container size="md" py={{ base: 'lg', md: 'xl' }}>
        <Stack gap={48}>
          <section>
            <SectionTitle>About FVED</SectionTitle>
            <Paper radius="md" p={{ base: 'lg', md: 'xl' }} className={styles.card}>
              <Text mb="lg">
                The Forecast Visualization and Evaluation Dashboard (FVED) allows users to view
                hydrologic forecasts and analyze their performance. It brings together streamflow
                forecasts, seasonal water supply forecasts, snow data, and Colorado River reservoir
                projections for locations across the western United States.
              </Text>
              <Text fw={600} mb="sm" className={styles.brandText}>
                With FVED you can:
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                {CAPABILITIES.map(({ icon: CapabilityIcon, text }) => (
                  <Group key={text} wrap="nowrap" gap="sm" align="flex-start">
                    <ThemeIcon size={36} radius="md" variant="light">
                      <CapabilityIcon size={20} />
                    </ThemeIcon>
                    <Text>{text}</Text>
                  </Group>
                ))}
              </SimpleGrid>
            </Paper>
          </section>

          <section>
            <SectionTitle>Views</SectionTitle>
            <Text c="dimmed" mb="lg">
              FVED has four views, one for each type of forecast or data product it evaluates. Open
              a view from the navigation bar.
            </Text>
            <ViewCards />
          </section>

          <section>
            <SectionTitle>How it works</SectionTitle>
            <Paper radius="md" p={{ base: 'lg', md: 'xl' }} className={styles.card}>
              <Group wrap="nowrap" gap="xl" align="center" className={styles.teehrIntro}>
                <Stack gap="md">
                  <Text>
                    FVED loads operational and experimental forecasts and observations from multiple
                    sources on a regular schedule. As observations come in, it calculates a standard
                    set of performance metrics for each forecast source and site, which is what the
                    maps, tables, and plots in each view display.
                  </Text>
                  <Text>
                    FVED is built on TEEHR (Tools for Exploratory Evaluation in Hydrologic
                    Research), an open-source framework developed by RTI International for
                    evaluating hydrologic forecasts and simulations. TEEHR stores data from every
                    source in a common format, so forecasts from different providers can be compared
                    directly and scored with the same metrics.
                  </Text>
                </Stack>
                <img
                  src={teehrCloudVennDiagram}
                  alt="TEEHR combines a Python package, a data warehouse, and cloud-based services"
                  className={`${styles.vennDiagram} ${styles.imagePlate}`}
                />
              </Group>

              <Text fw={600} mt="xl" mb="sm" className={styles.brandText}>
                Source code
              </Text>
              <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="sm">
                {REPOS.map(({ name, description }) => (
                  <Anchor
                    key={name}
                    href={`https://github.com/RTIInternational/${name}`}
                    target="_blank"
                    rel="noreferrer"
                    underline="never"
                    className={styles.repoLink}
                  >
                    <IconBrandGithub size={22} className={styles.repoIcon} />
                    <span>
                      <Text component="span" fw={600} display="block">
                        RTIInternational/{name}
                      </Text>
                      <Text component="span" size="sm" c="dimmed" display="block">
                        {description}
                      </Text>
                    </span>
                  </Anchor>
                ))}
              </SimpleGrid>
              <Anchor
                href="https://rtiinternational.github.io/teehr"
                target="_blank"
                rel="noreferrer"
                size="sm"
                mt="md"
                display="inline-flex"
                className={styles.docsLink}
              >
                <IconBook size={16} />
                TEEHR documentation
              </Anchor>
            </Paper>
          </section>

          <Paper radius="md" p={{ base: 'lg', md: 'xl' }} className={styles.card}>
            <Group wrap="nowrap" gap="xl" className={styles.partners}>
              <Group wrap="nowrap" gap="lg" className={styles.partnerLogos}>
                {/* Each logo has a version for each color scheme; the other is hidden. */}
                <a href="https://www.usbr.gov/" target="_blank" rel="noreferrer">
                  <Box
                    component="img"
                    src="/usbr_logo.webp"
                    alt="U.S. Bureau of Reclamation"
                    className={styles.usbrLogo}
                    darkHidden
                  />
                  <Box
                    component="img"
                    src="/usbr_logo_white.png"
                    alt="U.S. Bureau of Reclamation"
                    className={styles.usbrLogo}
                    lightHidden
                  />
                </a>
                <a
                  href="https://www.rti.org/focus-area/rti-center-water-resources"
                  target="_blank"
                  rel="noreferrer"
                >
                  <Box
                    component="img"
                    src="/RTI_logo_rgb_sm.png"
                    alt="RTI International"
                    className={styles.rtiLogo}
                    darkHidden
                  />
                  <Box
                    component="img"
                    src="/RTI_logo_w_sm.png"
                    alt="RTI International"
                    className={styles.rtiLogo}
                    lightHidden
                  />
                </a>
              </Group>
              <Text>
                FVED is developed by{' '}
                <ExternalLink href="https://www.rti.org/focus-area/rti-center-water-resources">
                  RTI International
                </ExternalLink>{' '}
                for the{' '}
                <ExternalLink href="https://www.usbr.gov/">U.S. Bureau of Reclamation</ExternalLink>
                . Forecast locations, data sources, and evaluation metrics are selected in
                collaboration with Reclamation and partner agencies.
              </Text>
            </Group>
          </Paper>
        </Stack>
      </Container>
    </div>
  );
};

export default About;
