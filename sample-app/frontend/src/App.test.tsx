import { render, screen } from '@testing-library/react';
import { App } from './App';

// The only test in the project on purpose: agent #1 (test writer) adds the rest.
test('renders the shop heading', () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Sample Shop' })).toBeInTheDocument();
  vi.unstubAllGlobals();
});
