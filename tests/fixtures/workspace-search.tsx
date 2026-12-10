import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import {Header} from '../../src/components/Layout/Header';
import '../../src/index.css';

createRoot(document.getElementById('root')!).render(<BrowserRouter><Header /></BrowserRouter>);
