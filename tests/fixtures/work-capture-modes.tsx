// Production components and owned HTTP transport, with no business interception.
import {Link, Routes, Route, useNavigate} from 'react-router-dom';
import {renderRoutedFixture} from './renderRoutedFixture';
import {MyTimesheet} from '../../src/pages/MyTimesheet';
import {WorkCaptureModesEditor} from '../../src/pages/WorkCaptureModesEditor';
import '../../src/index.css';

const Journey = () => {
  const navigate = useNavigate();
  return <main className="mx-auto max-w-7xl p-5">
    <nav aria-label="Synthetic capture mode navigation" className="flex flex-wrap gap-3">
      <button onClick={() => navigate('/tests/fixtures/work-capture-modes.html')}>Enter work</button>
      <button onClick={() => navigate('/capture-settings')}>Configure capture modes</button>
      <Link to="#entry">Entry section</Link>
    </nav>
    <Routes>
      <Route path="/capture-settings" element={<WorkCaptureModesEditor/>}/>
      <Route path="*" element={<MyTimesheet initialLayout="detailed"/>}/>
    </Routes>
  </main>;
};
renderRoutedFixture(<Journey/>);
