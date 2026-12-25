import '@fontsource-variable/work-sans';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import './styles.css';
import { Button, MantineProvider, SegmentedControl, createTheme, type CSSVariablesResolver } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Booking } from './screens/Booking';
const theme = createTheme({ primaryColor: 'brand', primaryShade: 7, defaultRadius: 'md', fontFamily: '"Work Sans Variable", system-ui, sans-serif', headings: { fontWeight: '600' }, black: '#14201e',
  colors: { brand: ['#eaf6f2', '#cfeedf', '#a5ddd0', '#72c7bd', '#3fb3aa', '#17a199', '#0a8a84', '#04716c', '#035a56', '#024542'] },
  components: { Button: Button.extend({ defaultProps: { radius: 'xl' } }), SegmentedControl: SegmentedControl.extend({ defaultProps: { radius: 'xl' } }) } });
// O cinza padrão do Mantine para texto secundário fica claro demais para ler no balcão.
const vars: CSSVariablesResolver = () => ({ variables: {}, light: { '--mantine-color-dimmed': '#4a5754' }, dark: {} });
createRoot(document.getElementById('root')!).render(<MantineProvider theme={theme} cssVariablesResolver={vars} forceColorScheme="light"><Notifications position="bottom-right" />{location.pathname === '/agendar' ? <Booking /> : <App />}</MantineProvider>);
