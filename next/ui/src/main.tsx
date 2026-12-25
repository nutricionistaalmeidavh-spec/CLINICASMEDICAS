import '@fontsource-variable/inter';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import './styles.css';
import { MantineProvider, createTheme } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { createRoot } from 'react-dom/client';
import { App } from './App';
const theme = createTheme({ primaryColor: 'sage', primaryShade: 7, defaultRadius: 'md', fontFamily: '"Inter Variable", system-ui, sans-serif', headings: { fontWeight: '700' },
  colors: { sage: ['#f1f6f2', '#e2ebe4', '#c5d6c9', '#a4bfac', '#87ab92', '#6c9a7f', '#54806a', '#3d5f4d', '#2f4a3c', '#22362b'] } });
createRoot(document.getElementById('root')!).render(<MantineProvider theme={theme} forceColorScheme="light"><Notifications position="bottom-right" /><App /></MantineProvider>);
