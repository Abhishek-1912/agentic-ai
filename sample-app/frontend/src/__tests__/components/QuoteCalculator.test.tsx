import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QuoteCalculator } from '../../components/QuoteCalculator';
import { getQuote } from '../../api/client';
import { formatPrice } from '../../utils/format';

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<any>('../../api/client');
  return { ...actual, getQuote: vi.fn() };
});

describe('QuoteCalculator', () => {
  const productId = 42;
  const mockGetQuote = getQuote as unknown as ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('displays a formatted quote on successful fetch', async () => {
    const quote = {
      productId,
      quantity: 3,
      unitPrice: 10,
      subtotal: 30,
      discountAmount: 5,
      total: 25,
    };
    mockGetQuote.mockResolvedValueOnce(quote);

    render(<QuoteCalculator productId={productId} />);
    const qtyInput = screen.getByLabelText(/quantity/i) as HTMLInputElement;
    await userEvent.clear(qtyInput);
    await userEvent.type(qtyInput, '3');
    await userEvent.click(screen.getByRole('button', { name: /get quote/i }));

    await waitFor(() => expect(mockGetQuote).toHaveBeenCalledWith(productId, 3));
    const result = screen.getByTestId('quote-result');
    expect(result).toHaveTextContent(`Total: ${formatPrice(quote.total)}`);
    expect(result).toHaveTextContent(`bulk discount ${formatPrice(quote.discountAmount)}`);
  });

  it('shows only total when there is no discount', async () => {
    const quote = {
      productId,
      quantity: 1,
      unitPrice: 10,
      subtotal: 10,
      discountAmount: 0,
      total: 10,
    };
    mockGetQuote.mockResolvedValueOnce(quote);
    render(<QuoteCalculator productId={productId} />);
    await userEvent.click(screen.getByRole('button', { name: /get quote/i }));
    await waitFor(() => screen.getByTestId('quote-result'));
    const result = screen.getByTestId('quote-result');
    expect(result).toHaveTextContent(`Total: ${formatPrice(quote.total)}`);
    expect(result).not.toHaveTextContent('bulk discount');
  });

  it('displays validation error for non‑integer quantity', async () => {
    render(<QuoteCalculator productId={productId} />);
    const qtyInput = screen.getByLabelText(/quantity/i) as HTMLInputElement;
    await userEvent.clear(qtyInput);
    await userEvent.type(qtyInput, '2.5');
    await userEvent.click(screen.getByRole('button', { name: /get quote/i }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Quantity must be a whole number of at least 1.');
    expect(mockGetQuote).not.toHaveBeenCalled();
  });

  it('displays validation error for quantity less than 1', async () => {
    render(<QuoteCalculator productId={productId} />);
    const qtyInput = screen.getByLabelText(/quantity/i) as HTMLInputElement;
    await userEvent.clear(qtyInput);
    await userEvent.type(qtyInput, '0');
    await userEvent.click(screen.getByRole('button', { name: /get quote/i }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Quantity must be a whole number of at least 1.');
    expect(mockGetQuote).not.toHaveBeenCalled();
  });

  it('shows error message when getQuote rejects with an Error', async () => {
    const errorMessage = 'Network failure';
    mockGetQuote.mockRejectedValueOnce(new Error(errorMessage));
    render(<QuoteCalculator productId={productId} />);
    await userEvent.click(screen.getByRole('button', { name: /get quote/i }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(errorMessage);
  });

  it('shows generic error when getQuote rejects with a non‑Error', async () => {
    mockGetQuote.mockRejectedValueOnce('string error');
    render(<QuoteCalculator productId={productId} />);
    await userEvent.click(screen.getByRole('button', { name: /get quote/i }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not get a quote.');
  });
});
