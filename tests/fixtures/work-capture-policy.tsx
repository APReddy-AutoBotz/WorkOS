// Actual production components and HTTP services. No business interception.
import React, {useState} from 'react';
import {renderRoutedFixture} from './renderRoutedFixture';
import {WorkCapturePolicyEditor} from '../../src/pages/WorkCapturePolicyEditor';
import {MyTimesheet} from '../../src/pages/MyTimesheet';
import '../../src/index.css';
const Journey = () => {
  const [view, setView] = useState('work');
  return <><main className="mx-auto max-w-7xl p-5">
    <nav aria-label="Synthetic capture acceptance navigation" className="flex gap-4">
      <button onClick={() => setView('work')}>Enter work</button>
      <button onClick={() => setView('policy')}>Configure capture policy</button>
    </nav>
    {view === 'work' ? <MyTimesheet initialLayout="detailed"/> : <WorkCapturePolicyEditor />}
  </main></>;
};
renderRoutedFixture(<Journey />);
