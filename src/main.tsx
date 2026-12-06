import { createRoot } from 'react-dom/client';
import Home from './home';
import Library from './library';
import './styles.css';

const page = new URLSearchParams(location.search).get('page');

createRoot(document.getElementById('root')!).render(
  page === 'library' ? <Library /> : <Home />,
);
