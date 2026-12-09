import {
  Center,
  SegmentedControl,
  VisuallyHidden,
  useMantineColorScheme,
  type MantineColorScheme,
} from '@mantine/core';
import { IconDeviceDesktop, IconMoon, IconSun, type Icon } from '@tabler/icons-react';

const OPTIONS: { value: MantineColorScheme; label: string; icon: Icon }[] = [
  { value: 'light', label: 'Light', icon: IconSun },
  { value: 'auto', label: 'System', icon: IconDeviceDesktop },
  { value: 'dark', label: 'Dark', icon: IconMoon },
];

/** Light, system or dark color scheme; Mantine saves the choice in localStorage. */
export const ColorSchemeToggle = () => {
  const { colorScheme, setColorScheme } = useMantineColorScheme();

  return (
    <Center py="sm">
      <SegmentedControl
        size="xs"
        value={colorScheme}
        onChange={(value) => setColorScheme(value as MantineColorScheme)}
        aria-label="Color scheme"
        data={OPTIONS.map(({ value, label, icon: OptionIcon }) => ({
          value,
          label: (
            <Center title={label}>
              <OptionIcon size={16} stroke={1.5} />
              <VisuallyHidden>{label}</VisuallyHidden>
            </Center>
          ),
        }))}
      />
    </Center>
  );
};
