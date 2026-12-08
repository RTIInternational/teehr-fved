import {
  AppShell,
  Center,
  Divider,
  Image,
  NavLink,
  ScrollArea,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconExternalLink } from '@tabler/icons-react';
import { NavLink as RouterLink } from 'react-router-dom';

import { useAuth } from '@/shared/auth';
import { FvedLogo } from '@/shared/components/FvedLogo';
import { newViews } from '@/views/registry';

import { ColorSchemeToggle } from './ColorSchemeToggle';
import { UserLogin } from './UserLogin';

import classes from './NavBar.module.css';

const JUPYTERHUB_URL =
  import.meta.env.VITE_JUPYTERHUB_URL || 'https://hub.teehr.local.app.garden/hub/spawn';

export const NavBar = () => {
  const { authenticated, roles } = useAuth();
  const canViewHubDeployment = authenticated && roles.includes('jupyter-user');

  return (
    <>
      <AppShell.Section>
        <RouterLink to="/" className={classes.logoLink}>
          <Center p="lg">
            <FvedLogo />
          </Center>
        </RouterLink>
        <Divider />
      </AppShell.Section>
      <AppShell.Section>
        <UserLogin />
        <Divider />
      </AppShell.Section>
      <AppShell.Section>
        <ColorSchemeToggle />
        <Divider />
      </AppShell.Section>
      <AppShell.Section grow component={ScrollArea}>
        <div>
          <Text
            component="h2"
            fz="xs"
            fw={700}
            c="dimmed"
            tt="uppercase"
            className={classes.sectionLabel}
          >
            Views
          </Text>
          {newViews.map((view) => {
            const ViewIcon = view.icon;
            return (
              <Tooltip
                key={view.id}
                label={view.summary}
                position="right"
                withArrow
                openDelay={300}
              >
                <NavLink
                  renderRoot={(props) => <RouterLink to={view.path} {...props} />}
                  label={view.label}
                  disabled={view.disabled}
                  leftSection={<ViewIcon size={20} />}
                />
              </Tooltip>
            );
          })}
        </div>
      </AppShell.Section>
      {canViewHubDeployment && (
        <AppShell.Section>
          <Divider />
          <NavLink
            href={JUPYTERHUB_URL}
            label="JupyterHub"
            rightSection={<IconExternalLink size={20} stroke={1.5} />}
            target="_blank"
          />
        </AppShell.Section>
      )}
      <AppShell.Section>
        <Divider />
        <NavLink renderRoot={(props) => <RouterLink to="/about" {...props} />} label="About" />
      </AppShell.Section>
      <AppShell.Section>
        <Divider />
        {/* <Text c="dimmed" fs="italic">
          Developed by
        </Text> */}
        <Center>
          <a
            href="https://www.rti.org/focus-area/rti-center-water-resources"
            target="_blank"
            rel="noopener noreferrer"
          >
            {/* A version for each color scheme; the other is hidden. */}
            <Image src="/RTI_logo_rgb_sm.png" alt="RTI International" w={150} darkHidden />
            <Image src="/RTI_logo_w_sm.png" alt="RTI International" w={150} lightHidden />
          </a>
        </Center>
      </AppShell.Section>
    </>
  );
};
