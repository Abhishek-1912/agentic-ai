import { useState } from 'react';
import { getQuote } from '../api/client';
import type { PriceQuote } from '../types';
import { formatPrice } from '../utils/format';

interface Props {
  productId: number;
}

export function QuoteCalculator({ productId }: Props) {
  const [quantity, setQuantity] = useState(1);
  const [quote, setQuote] = useState<PriceQuote | null>(null);
  const [error, setError] = useState('');

  async function calculate() {
    setError('');
    setQuote(null);
    if (!Number.isInteger(quantity) || quantity < 1) {
      setError('Quantity must be a whole number of at least 1.');
      return;
    }
    try {
      setQuote(await getQuote(productId, quantity));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not get a quote.');
    }
  }

  return (
    <section className="quote">
      <label>
        Quantity
        <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} />
      </label>
      <button type="button" onClick={calculate}>
        Get quote
      </button>
      {error && <p role="alert">{error}</p>}
      {quote && (
        <p data-testid="quote-result">
          Total: <strong>{formatPrice(quote.total)}</strong>
          {quote.discountAmount > 0 && ` (bulk discount ${formatPrice(quote.discountAmount)})`}
        </p>
      )}
    </section>
  );
}
