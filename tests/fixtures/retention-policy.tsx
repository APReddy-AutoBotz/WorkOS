import {createRoot} from 'react-dom/client';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {RetentionPolicy} from '../../src/pages/RetentionPolicy';
import '../../src/index.css';

createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={['/admin/retention']}>
  <Routes>
    <Route path="/admin/retention" element={<RetentionPolicy/>}/>
    <Route path="/no-access" element={<p>Retention policy access is unavailable.</p>}/>
  </Routes>
</MemoryRouter>);
