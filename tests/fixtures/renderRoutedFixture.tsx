import type {ReactElement} from 'react';
import {createRoot} from 'react-dom/client';
import {createBrowserRouter, RouterProvider} from 'react-router-dom';

// Match the application's single browser history owner, including useBlocker.
export function renderRoutedFixture(element: ReactElement) {
  const router = createBrowserRouter([{path: '*', element}]);
  createRoot(document.getElementById('root')!).render(<RouterProvider router={router}/>);
}
