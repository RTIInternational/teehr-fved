import { Group, Image, Text } from '@mantine/core';

import classes from './FvedLogo.module.css';

type FvedLogoProps = {
  /** Width of the USBR seal, in px. The wordmark scales with it. */
  size?: number;
};

/** USBR seal beside the "FVED" wordmark, in white for dark backgrounds. */
export const FvedLogo = ({ size = 54 }: FvedLogoProps) => (
  <Group align="center" justify="center" gap={size * 0.185} wrap="nowrap">
    <Image src="/usbr-seal-white.png" alt="USBR Logo" w={size} />
    <Text fz={size * 1.1} fw={800} lh={1} className={classes.wordmark}>
      FVED
    </Text>
  </Group>
);
