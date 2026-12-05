import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CategoryPage } from '../../components/CategoryPage';
import { listCategories, listProducts } from '../../api/client';

vi.mock('../../api/client', () => ({ listCategories: vi.fn(), listProducts: vi.fn(), createCategory: vi.fn() }));

describe('CategoryPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('tells the user when loading fails', async () => {
    vi.mocked(listCategories).mockRejectedValue(new Error('Server is down'));
    vi.mocked(listProducts).mockResolvedValue([]);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<CategoryPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Server is down');
  });
});
